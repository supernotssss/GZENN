// 管理端排班入口校验：打开用户端/管理端弹窗 → 管理员端「全员排班」页 → 校验导入/生成/新增控件
const { JSDOM, VirtualConsole } = require('jsdom');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 8821);
const BASE = 'http://127.0.0.1:' + PORT + '/';
const ROOT = path.resolve(__dirname, '..');

function get(url, t = 8000) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res({ status: r.statusCode, body: d })); });
    req.setTimeout(t, () => req.destroy(new Error('timeout'))); req.on('error', rej);
  });
}
function startServer() {
  const c = spawn(process.env.PYTHON || 'python', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  c.stderr.on('data', () => {}); return c;
}
async function waitUp(ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await get(BASE + 'index.html', 1200); if (r.status === 200) return true; } catch (e) {}
    await new Promise(r => setTimeout(r, 250));
  } return false;
}
let fails = 0, passes = 0;
function check(n, c, d) { if (c) { passes++; console.log('  PASS ' + n); } else { fails++; console.log('  FAIL ' + n + (d ? ' → ' + d : '')); } }

(async () => {
  let server = null;
  if (!await waitUp(1500)) { server = startServer(); if (!await waitUp()) { console.log('服务未就绪'); process.exit(1); } }
  const r = await get(BASE + 'index.html');
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errs.push(String(e.message || e)));
  const dom = new JSDOM(r.body, {
    url: BASE + 'index.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.addEventListener('error', e => errs.push(String(e.message)));
      w.scrollTo = () => {};
      w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
      w.fetch = (url) => {
        const p = path.join(ROOT, String(url).replace(/^.*\/assets\//, 'assets/'));
        try { const b = fs.readFileSync(p); return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(b.toString('utf8'))) }); }
        catch (e) { return Promise.resolve({ ok: false, json: () => Promise.resolve(null) }); }
      };
      // 以管理员「体验身份」进入（未登录云端时的本地角色）
      w.localStorage.setItem('gzxa_portal_state_v1', JSON.stringify({
        demoUser: { user_id: 'local-admin', person_name: '营业厅管理员', role: 2, cloud: false },
        employees: [], schedules: [], scheduleDays: [], submissions: [], targets: [], logs: [], profiles: {},
      }));
    }
  });
  await new Promise(x => setTimeout(x, 2500));
  const w = dom.window, doc = w.document;

  check('门户命名空间已加载', !!w.GZXA_PORTAL);
  check('排班数据层已加载', !!w.GZXA_SCHEDULE);
  check('门户暴露 isCloudReady', w.GZXA_PORTAL && typeof w.GZXA_PORTAL.isCloudReady === 'function');
  check('门户暴露 scheduleRows', w.GZXA_PORTAL && typeof w.GZXA_PORTAL.scheduleRows === 'function');

  // 打开弹窗 → 进入管理员端
  const fab = doc.getElementById('gxpFab');
  check('浮动入口按钮存在', !!fab);
  fab.dispatchEvent(new w.Event('click'));
  await new Promise(x => setTimeout(x, 200));
  const adminCard = doc.querySelector('[data-portal="admin"]');
  check('管理员端卡片存在', !!adminCard);
  adminCard.dispatchEvent(new w.Event('click'));
  await new Promise(x => setTimeout(x, 400));
  check('已进入管理员端', doc.getElementById('gxpShell').classList.contains('on'));

  // 切到「全员排班」页签
  const side = doc.getElementById('gxpSide');
  const schedTab = [...side.querySelectorAll('[data-tab]')].find(b => b.textContent.includes('全员排班'));
  check('侧栏「全员排班」页签存在', !!schedTab);
  schedTab.dispatchEvent(new w.Event('click'));
  await new Promise(x => setTimeout(x, 400));

  const content = doc.getElementById('gxpContent');
  const txt = content.textContent;
  check('排班页标题正确', txt.includes('全员排班'));
  check('生成明日排班按钮存在', !!doc.getElementById('gxpSGen'));
  check('导入源表排班到云端按钮存在', !!doc.getElementById('gxpSImport'), txt.slice(0, 120));
  check('新增排班表单存在', !!doc.getElementById('gxpSEmp') && !!doc.getElementById('gxpSShift') && !!doc.getElementById('gxpSHall'));
  check('排班表头含 日期/姓名/当班厅/班次', txt.includes('日期') && txt.includes('姓名') && txt.includes('当班营业厅') && txt.includes('班次'));
  check('排班页提示今天排明天规则', txt.includes('今天') && txt.includes('明天'));

  // 班次下拉应含四个班次
  const shiftOpts = [...doc.getElementById('gxpSShift').options].map(o => o.value);
  check('班次下拉含 全天/早班/晚班/休息', ['全天', '早班', '晚班', '休息'].every(s => shiftOpts.includes(s)), shiftOpts.join('/'));
  // 营业厅下拉
  const hallOpts = [...doc.getElementById('gxpSHall').options].map(o => o.textContent);
  check('当班厅下拉含三厅', ['曙光路', '狮岭', '凤凰南'].every(h => hallOpts.some(t => t.includes(h))), hallOpts.join('/'));

  // 「我的排班」（用户端）
  const userTab = [...side.querySelectorAll('[data-tab]')].find(b => b.textContent.includes('我的排班'));
  if (userTab) {
    userTab.dispatchEvent(new w.Event('click'));
    await new Promise(x => setTimeout(x, 300));
    check('用户端「我的排班」可打开', doc.getElementById('gxpContent').textContent.includes('我的排班'));
  }

  check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '));
  console.log('\n---- ' + passes + ' PASS / ' + fails + ' FAIL ----');
  if (server) server.kill();
  process.exit(fails ? 1 : 0);
})();
