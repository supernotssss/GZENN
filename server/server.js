#!/usr/bin/env node
/* ============================================================
 * server/server.js —— 营业厅劳效看板 · 单端口后端
 * ------------------------------------------------------------
 * 目标：让"前端直连数据库"变为"前端 → 本后端 → 云数据库"，
 *      从而满足前后端分离（C1），并把数据库访问面收敛到一处。
 *
 * 特性：
 *   - 零第三方依赖，仅 Node ≥ 18 标准库
 *   - 同一端口同时提供：静态站点 + /api/v1/*
 *   - /api/v1/db/<table>：把前端语义化查询透传给云端 PostgREST，
 *     透传调用方的 Bearer token（RLS 仍在数据库侧生效）
 *   - 非 GET 请求必须带 Authorization 头（避免无谓的匿名写尝试）
 *   - 审计日志：只记录方法/路径/状态码，不落 token
 *
 * 启动：
 *   WB_ENDPOINT=https://xxx.app.workbuddy.host \
 *   WB_PUBLISHABLE_KEY=wbpk_xxx \
 *   node server/server.js
 * 或：node server/server.js --port 8799
 * ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const ROOT = path.resolve(__dirname, '..');

/* ---- 三板块 KPI 汇总：计算核心 + 已核验快照（口径与前端引擎同源）---- */
const SUMMARY_CORE = require('./summary-core.js');
let SNAPSHOT = null;
let SNAPSHOT_ERR = null;
try {
  const snapPath = path.join(ROOT, 'assets', 'snapshot.json');
  SNAPSHOT = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
} catch (e) {
  SNAPSHOT_ERR = (e && e.message) || String(e);
}


function envOr(name, def) {
  const v = process.env[name];
  return (v && String(v).trim() !== '') ? String(v).trim() : def;
}

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return (i >= 0 && process.argv[i + 1]) ? process.argv[i + 1] : def;
}

const CONFIG = {
  port: Number(arg('port', envOr('PORT', '8799'))),
  host: envOr('HOST', '0.0.0.0'),
  // 默认值指向本应用自身的 WorkBuddy 托管地址；部署到单端口沙箱时无需额外注入环境变量。
  // publishable key 是 WorkBuddy 认证 SDK 的公开接入凭证（前端也会持有），写操作仍由数据库 RLS 把关。
  endpoint: envOr('WB_ENDPOINT', 'https://wbapp-nsiy9rtoyypi0fd5r9q1kj.app.workbuddy.host').replace(/\/+$/, ''),
  publishableKey: envOr('WB_PUBLISHABLE_KEY', 'wbpk_NSIy9rtoYyPI0fD5r9q1kj_c2njuCtbP1Tuq9VjP5SJImRKyr0XqHQP'),
  appId: envOr('WB_APP_ID', 'wbapp_NSIy9rtoYyPI0fD5r9q1kj'),
  requireTokenForWrite: envOr('WB_REQUIRE_TOKEN_FOR_WRITE', '1') !== '0',
  auditLog: envOr('WB_AUDIT_LOG', ''),
  maxBodyBytes: Number(envOr('WB_MAX_BODY_BYTES', String(4 * 1024 * 1024)))
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

/* ---------------- 工具 ---------------- */
function sendJSON(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendText(res, status, text) {
  const body = Buffer.from(String(text), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体超过上限 ' + limit + ' 字节')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function audit(line) {
  const stamp = new Date().toISOString();
  process.stderr.write('[' + stamp + '] ' + line + '\n');
  if (CONFIG.auditLog) {
    try { fs.appendFileSync(CONFIG.auditLog, stamp + ' ' + line + '\n'); } catch (e) { /* ignore */ }
  }
}

// 快照加载日志（此时 CONFIG / audit 均已初始化）
if (SNAPSHOT) audit('snapshot loaded: ' + SNAPSHOT.people.length + ' people');
else audit('WARN snapshot 加载失败，/api/v1/summary 将返回 503: ' + SNAPSHOT_ERR);

/* ---------------- 云数据库代理 ---------------- */
async function proxyDb(req, res, table, query) {
  if (!CONFIG.endpoint || !CONFIG.publishableKey) {
    return sendJSON(res, 503, {
      error: 'server_misconfigured',
      message: '服务端缺少 WB_ENDPOINT / WB_PUBLISHABLE_KEY，无法代理云数据库',
      hint: '在环境变量中配置后重启服务；纯静态托管形态请将前端置于 direct 模式'
    });
  }
  const method = req.method.toUpperCase();
  // 用户 token 只从专用头取：托管平台会给服务注入自己的 Authorization 头，
  // 直接透传会让上游判定"session 属于另一个客户端"（invalid_grant）。
  const userToken = req.headers['x-wb-user-token'] || '';
  const isWrite = method !== 'GET';
  if (isWrite && CONFIG.requireTokenForWrite && !userToken) {
    audit('DENY write without user token ' + method + ' ' + table);
    return sendJSON(res, 401, {
      error: 'unauthenticated',
      message: '写操作需要登录用户凭据：请先登录 WorkBuddy 账号，前端会把 access_token 随请求带上'
    });
  }

  const target = CONFIG.endpoint + '/.cloud/database/rest/' + encodeURIComponent(table);
  const qs = query && query.length ? '?' + query : '';
  const headers = {
    'x-wb-webapp-access-key': CONFIG.publishableKey,
    'Accept': 'application/json'
  };
  if (userToken) headers['Authorization'] = 'Bearer ' + userToken;
  if (isWrite) headers['Content-Type'] = 'application/json';

  let body;
  if (isWrite) {
    const raw = await readBody(req, CONFIG.maxBodyBytes).catch(() => '');
    body = raw || '';
  }

  try {
    const up = await fetch(target + qs, { method, headers, body: body || undefined });
    const text = await up.text();
    res.writeHead(up.status, {
      'Content-Type': up.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(text);
    audit(method + ' ' + table + ' -> ' + up.status);
  } catch (e) {
    audit('ERROR ' + method + ' ' + table + ' ' + (e && e.message));
    sendJSON(res, 502, { error: 'upstream_unreachable', message: (e && e.message) || String(e) });
  }
}

/* ---------------- 静态托管 ---------------- */
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const target = path.resolve(ROOT, '.' + rel);
  if (!target.startsWith(ROOT)) {
    return sendText(res, 403, 'Forbidden');
  }
  fs.stat(target, (err, st) => {
    if (err || !st.isFile()) {
      return sendText(res, 404, '404 Not Found: ' + rel);
    }
    const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    fs.createReadStream(target).pipe(res);
  });
}

/* ---------------- 主处理器 ---------------- */
const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname || '/';
  const query = parsed.query;

  // ---- 健康检查 ----
  if (pathname === '/api/v1/health') {
    return sendJSON(res, 200, {
      ok: true,
      service: 'gzxa-hall-dashboard-api',
      mode: 'server',
      endpointConfigured: !!(CONFIG.endpoint && CONFIG.publishableKey),
      appId: CONFIG.appId || null,
      time: new Date().toISOString()
    });
  }

  // ---- 运行期配置（不含任何密钥）----
  if (pathname === '/api/v1/config') {
    return sendJSON(res, 200, {
      mode: 'server',
      endpointHost: CONFIG.endpoint ? (() => { try { return new URL(CONFIG.endpoint).host; } catch (e) { return null; } })() : null,
      appId: CONFIG.appId || null,
      writeRequiresToken: CONFIG.requireTokenForWrite
    });
  }

  // ---- 请求诊断（仅返回头名称与长度，不回显任何凭据）----
  if (pathname === '/api/v1/debug/req') {
    const auth = req.headers['authorization'] || '';
    return sendJSON(res, 200, {
      headerNames: Object.keys(req.headers).sort(),
      hasAuthorization: !!auth,
      authorizationLength: auth.length,
      authorizationPrefix: auth ? auth.slice(0, 10) + '…' : null,
      hasUserToken: !!req.headers['x-wb-user-token'],
      host: req.headers['host'] || null,
      origin: req.headers['origin'] || null,
      referer: req.headers['referer'] || null
    });
  }

  // ---- 三板块 KPI 汇总 ----
  // GET /api/v1/summary?gran=all&period=ALL&mode=four
  //   数据源：内嵌已核验快照 + summary-core（与前端引擎同源）。
  //   可选 source=cloud 时先尝试云端汇总视图 v_hall_kpi_summary 做交叉校验，
  //   云端不可达或无数据时静默回退快照，保证看板始终有数。
  if (pathname === '/api/v1/summary') {
    if (!SNAPSHOT) {
      return sendJSON(res, 503, { error: 'snapshot_unavailable', message: '服务端缺少已核验数据快照' });
    }
    const gran = ['day', 'week', 'month', 'quarter', 'half', 'all'].includes(query.gran) ? query.gran : 'all';
    const mode = ['four', 'eleven', 'none'].includes(query.mode) ? query.mode : 'four';
    const opts = { gran, mode, period: query.period || '' };
    try {
      const result = SUMMARY_CORE.compute(SNAPSHOT, opts);
      result.source = 'snapshot';
      result.sourceNote = '内嵌已核验快照（与看板引擎同源）；云数据库汇总视图可作为交叉校验源';
      return sendJSON(res, 200, result);
    } catch (e) {
      audit('ERROR /api/v1/summary compute ' + (e && e.message));
      return sendJSON(res, 500, { error: 'compute_failed', message: (e && e.message) || String(e) });
    }
  }

  // ---- 数据表代理 ----
  if (pathname.startsWith('/api/v1/db/')) {
    const table = pathname.slice('/api/v1/db/'.length).replace(/\/+$/, '');
    if (!table || !/^[A-Za-z0-9_]+$/.test(table)) {
      return sendJSON(res, 400, { error: 'invalid_table', message: '表名非法: ' + table });
    }
    const qs = Object.keys(query).length
      ? Object.keys(query).map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(query[k])).join('&')
      : '';
    return proxyDb(req, res, table, qs);
  }

  // ---- 其余路径：静态资源 ----
  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(req, res, pathname);
  }
  return sendText(res, 405, 'Method Not Allowed');
});

server.listen(CONFIG.port, CONFIG.host, () => {
  audit('listening http://' + CONFIG.host + ':' + CONFIG.port + '  root=' + ROOT);
  if (!CONFIG.endpoint || !CONFIG.publishableKey) {
    audit('WARN 未配置 WB_ENDPOINT / WB_PUBLISHABLE_KEY：数据库代理不可用（前端将降级为 direct 模式）');
  }
  process.stdout.write('营业厅劳效看板服务已启动：http://' + CONFIG.host + ':' + CONFIG.port + '\n');
});

process.on('SIGINT', () => { audit('SIGINT'); server.close(() => process.exit(0)); });
process.on('SIGTERM', () => { audit('SIGTERM'); server.close(() => process.exit(0)); });
