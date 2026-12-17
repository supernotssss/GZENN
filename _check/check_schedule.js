// 排班要素深度校验：注入 fetch（读取本地内置快照）→ 加载页面 → 断言日期/人员/班次/当班厅
const { JSDOM, VirtualConsole } = require('jsdom');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 8811);
const BASE = 'http://127.0.0.1:' + PORT + '/';
const ROOT = path.resolve(__dirname, '..');

function get(url, timeoutMs = 8000) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => res({ status: r.statusCode, body: d }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('请求超时')));
    req.on('error', rej);
  });
}
function startServer() {
  const child = spawn(process.env.PYTHON || 'python', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', () => {});
  return child;
}
async function waitUp(ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await get(BASE + 'index.html', 1200); if (r.status === 200) return true; } catch (e) {}
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

let fails = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  PASS ' + name); }
  else { fails++; console.log('  FAIL ' + name + (detail ? (' → ' + detail) : '')); }
}

(async () => {
  let server = null;
  if (!await waitUp(1500)) { server = startServer(); if (!await waitUp()) { console.log('静态服务未就绪'); process.exit(1); } }

  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'schedule_seed.json'), 'utf8'));
  const names = seed.people.map(p => p[0]);
  const lastDay = seed.days[seed.days.length - 1][0];
  const lastRows = seed.rows.filter(r => r[0] === lastDay);
  console.log('内置快照：窗口', seed.meta.window.join(' ~ '), '| 人', names.length, '| 天', seed.days.length, '| 明细', seed.rows.length);
  console.log('最新日', lastDay, '人数', lastRows.length);

  for (const page of ['schedule.html', 'index.html']) {
    console.log('\n=== ' + page + ' ===');
    const r = await get(BASE + page);
    const errs = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', e => errs.push(String(e.message || e)));
    const dom = new JSDOM(r.body, {
      url: BASE + page, runScripts: 'dangerously', resources: 'usable',
      pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        w.addEventListener('error', e => errs.push(String(e.message)));
        w.scrollTo = () => {};
        w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
        // 为 schedule.js 的 fetch('assets/schedule_seed.json') 提供本地文件读取
        w.fetch = (url) => {
          const rel = String(url).replace(/^.*\/assets\//, 'assets/');
          const p = path.join(ROOT, rel);
          try {
            const buf = fs.readFileSync(p);
            return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(buf.toString('utf8'))) });
          } catch (e) { return Promise.resolve({ ok: false, json: () => Promise.resolve(null) }); }
        };
      }
    });
    await new Promise(x => setTimeout(x, 2500));
    const doc = dom.window.document;
    const txt = doc.body.textContent;

    check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '));

    if (page === 'schedule.html') {
      const src = doc.querySelector('#schSrc');
      check('数据来源标识存在', !!src && src.textContent.trim().length > 0);
      check('来源=内置源表排班快照', txt.includes('内置源表排班快照'), src ? src.textContent.slice(0, 80) : '');
      const kpis = doc.querySelector('#schKpis');
      check('KPI 行渲染', !!kpis && kpis.querySelectorAll('.kpi').length >= 6,
        kpis ? String(kpis.querySelectorAll('.kpi').length) : 'null');
      const tbl = doc.querySelector('#schBoard table');
      check('排班明细表渲染', !!tbl);
      const rows = tbl ? [...tbl.querySelectorAll('tbody tr')] : [];
      check('明细行数 = 最新日人数', rows.length === lastRows.length, rows.length + ' vs ' + lastRows.length);
      const bodyTxt = tbl ? tbl.textContent : '';
      check('日期要素 ' + lastDay, bodyTxt.includes(lastDay));
      // 人员要素
      const missName = names.filter(n => !bodyTxt.includes(n));
      check('人员要素齐全（13 人）', missName.length === 0, missName.join(','));
      // 班次要素
      const shifts = [...new Set(lastRows.map(x => x[4]))];
      check('班次要素齐全 ' + shifts.join('/'), shifts.every(s => bodyTxt.includes(s)));
      // 当班厅要素
      const halls = [...new Set(lastRows.map(x => x[3]).filter(Boolean))];
      check('当班厅要素齐全 ' + halls.join('/'), halls.every(h => bodyTxt.includes(h)));
      // 表头
      const head = tbl ? tbl.querySelector('thead').textContent : '';
      check('表头含 日期/姓名/班次/当班营业厅',
        head.includes('日期') && head.includes('姓名') && head.includes('班次') && head.includes('当班营业厅'), head);

      // 交互：切换到明天 —— 明日排班由系统预测生成（tools/predict_schedule.py），
      // 应显示预测行并带「预测」标识；若尚未预测则给空态提示（两种都算合法）。
      const nextBtn = doc.getElementById('schNext');
      nextBtn.dispatchEvent(new dom.window.Event('click'));
      await new Promise(x => setTimeout(x, 300));
      const nextTxt = doc.querySelector('#schBoard').textContent;
      const hasPredicted = nextTxt.includes('预测');
      const hasEmpty = nextTxt.includes('暂无排班');
      check('明日显示系统预测排班（或未预测时给空态）', hasPredicted || hasEmpty, nextTxt.slice(0, 80));
      if (hasPredicted) {
        const predRows = doc.querySelectorAll('#schBoard tbody tr').length;
        check('预测排班行数 = 13 人', predRows === 13, String(predRows));
      }

      // 交互：回到最近数据日
      const lastBtn = doc.getElementById('schLast');
      lastBtn.dispatchEvent(new dom.window.Event('click'));
      await new Promise(x => setTimeout(x, 300));
      check('「最近数据日」回到 ' + lastDay,
        doc.querySelector('#schBoard').textContent.includes(lastDay));

      // 交互：按姓名搜索
      const q = doc.getElementById('schQ');
      q.value = names[0];
      q.dispatchEvent(new dom.window.Event('input'));
      await new Promise(x => setTimeout(x, 300));
      const after = doc.querySelectorAll('#schBoard tbody tr').length;
      const expect = lastRows.filter(x => seed.people[x[1]][0] === names[0]).length;
      check('姓名搜索过滤正确', after === expect, after + ' vs ' + expect);
    } else {
      const box = doc.querySelector('#schedBoard');
      check('首页排班卡渲染', !!box && box.textContent.trim().length > 0);
      check('首页排班卡含来源标识', box && box.textContent.includes('内置源表排班快照'));
      check('首页排班卡含日期 ' + lastDay, box && box.textContent.includes(lastDay));
      const namesMissing = names.filter(n => !box.textContent.includes(n));
      check('首页排班卡人员齐全', namesMissing.length === 0, namesMissing.join(','));
      const hallsMissing = [...new Set(lastRows.map(x => x[3]).filter(Boolean))].filter(h => !box.textContent.includes(h));
      check('首页排班卡当班厅齐全', hallsMissing.length === 0, hallsMissing.join(','));
    }
    dom.window.close();
  }

  console.log('\n---- ' + passes + ' PASS / ' + fails + ' FAIL ----');
  if (server) server.kill();
  process.exit(fails ? 1 : 0);
})();
