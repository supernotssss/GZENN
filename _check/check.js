// headless 全页面校验：自动拉起静态服务 -> 加载每个页面 -> 收集 JS 错误 -> 断言关键渲染容器非空
// 用法：
//   node check.js                 若 BASE 服务未就绪则自动拉起，校验后自动关闭
//   PORT=9000 node check.js       自定义端口
//   NO_AUTOSTART=1 node check.js  不自动拉起（外部已启动服务时使用）
const { JSDOM, VirtualConsole } = require('jsdom');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 8799);
const BASE = 'http://127.0.0.1:' + PORT + '/';
const ROOT = path.resolve(__dirname, '..');
const AUTOSTART = process.env.NO_AUTOSTART !== '1';

// 关键词为“渲染健壮性”断言：容器非空即可；带 KEYWORD 的项额外要求出现该文本。
// 原脚本硬编码“陈嘉文”，数据快照更新后会误报；这里改为对人名类断言取“任意非空数据行”，
// 仅结构性文本（表头、单位等）保留关键词，保证既不放空也不因人名变化误报。
const CHECKS = [
  ['index.html',    { '#kpis': 'kpi', '#dayBoard': null, '#schedBoard': null, '#fBoard': null }],
  ['schedule.html', { '#schKpis': 'kpi', '#schBoard': null, '#schSrc': null }],
  ['fscore.html',   { '#fscore-board': null, '#fscore-month': null, '#fscore-compare': null, '#fscore-explain': null }],
  ['scope.html',    { '#scopeSummary': null, '#scopeMonthly': null, '#scopePeople': null }],
  ['weights.html',  { '#w4': '%', '#w11': '%' }],
  ['bizrank.html',  { '#bizRank': null, '#kpis': 'kpi' }],
  ['totalrank.html',{ '#totRank': null }],
  ['big4.html',     { '#big4': null }],
  ['daily.html',    { '#dayRank': null, '#dCmp': null }],
  ['compare.html',  { '#donut': 'path', '#cmp': null, '#legend': 'li' }],
  ['table.html',    { '#tbl': 'tr' }],
  ['notes.html',    { '.notes': null }],
];

function get(url, timeoutMs = 8000) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let d = '';
      r.on('data', c => d += c);
      r.on('end', () => res({ status: r.statusCode, body: d }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('请求超时')));
    req.on('error', rej);
  });
}

async function ping() {
  try { const r = await get(BASE + 'index.html', 1500); return r.status === 200; }
  catch (e) { return false; }
}

function startServer() {
  const py = process.env.PYTHON || 'python';
  const child = spawn(py, ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', () => {});
  return child;
}

async function waitUp(timeoutMs = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ping()) return true;
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

// 离线依赖自检：用 vm 按浏览器 <script> 语义加载本地 sdk.js，确认 createWorkBuddyCloud 导出存在。
// 这验证了文档承诺的“CDN 不可达时本地 SDK fallback 可用”。
function checkLocalSdk() {
  try {
    const fs = require('fs'), vm = require('vm');
    const p = path.join(ROOT, 'sdk.js');
    if (!fs.existsSync(p)) return { ok: false, msg: 'sdk.js 缺失' };
    const ctx = {
      console, URL, URLSearchParams, TextEncoder, TextDecoder, AbortController,
      setTimeout, clearTimeout, crypto: require('crypto').webcrypto,
      btoa: s => Buffer.from(String(s)).toString('base64'),
      atob: s => Buffer.from(String(s), 'base64').toString(),
      location: { origin: BASE.replace(/\/$/, '') }, fetch: () => {}
    };
    ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { timeout: 5000 });
    const ok = ctx.WorkBuddyCloud && typeof ctx.WorkBuddyCloud.createWorkBuddyCloud === 'function';
    return { ok, msg: ok ? 'createWorkBuddyCloud 就绪' : '未导出 createWorkBuddyCloud' };
  } catch (e) { return { ok: false, msg: e.message }; }
}

(async () => {
  let server = null;
  // 1) SDK 离线依赖自检
  const sdk = checkLocalSdk();
  if (!sdk.ok) console.log('FAIL 本地 SDK →', sdk.msg);
  else console.log('PASS 本地 SDK →', sdk.msg);

  // 2) 服务就绪
  let up = await ping();
  if (!up && AUTOSTART) {
    server = startServer();
    up = await waitUp();
  }
  if (!up) {
    console.log('FAIL 静态服务未就绪：' + BASE + '（可用 PORT=xxxx 或先启动服务；设置 NO_AUTOSTART=1 表示外部托管）');
    if (server) server.kill();
    process.exit(1);
  }

  let pass = sdk.ok ? 1 : 0, fail = sdk.ok ? 0 : 1;
  for (const [page, checks] of CHECKS) {
    let r;
    try { r = await get(BASE + page); }
    catch (e) { fail++; console.log('FAIL', page, '→ 请求失败:', e.message); continue; }
    if (r.status !== 200) { fail++; console.log('FAIL', page, '→ HTTP', r.status); continue; }

    const errs = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', e => errs.push(String(e.message || e)));
    const dom = new JSDOM(r.body, {
      url: BASE + page, runScripts: 'dangerously',
      resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        w.addEventListener('error', e => errs.push(String(e.message) + ' @' + (e.filename || '') + ':' + (e.lineno || 0)));
        w.scrollTo = () => {};
        w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {} }));
      }
    });
    await new Promise(r2 => setTimeout(r2, 2200));
    const doc = dom.window.document;
    const problems = [];
    for (const [sel, keyword] of Object.entries(checks)) {
      const el = doc.querySelector(sel);
      if (!el) { problems.push(sel + ' 缺失'); continue; }
      const txt = (el.textContent || '') + (el.innerHTML || '');
      if (!txt.trim()) { problems.push(sel + ' 空'); continue; }
      if (keyword && !txt.includes(keyword)) problems.push(sel + ' 不含“' + keyword + '”');
    }
    if (errs.length) problems.push('JS错误: ' + errs.slice(0, 2).join(' | '));
    // 忽略 CDN 分析脚本 / 云端 SDK 的网络类错误（离线环境预期），仅计本地脚本错误
    const fatal = problems.filter(p => !/jsdomError.*(Could not load|net::ERR|ECONN)/i.test(p));
    if (fatal.length) { fail++; console.log('FAIL', page, '→', fatal.join(' ; ')); }
    else { pass++; console.log('PASS', page); }
    try { dom.window.close(); } catch (e) {}
  }
  console.log('----', pass + ' PASS /', fail + ' FAIL');
  if (server) server.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('校验器异常:', e); process.exit(1); });
