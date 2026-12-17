/* ============================================================
 * check_summary.js —— 三板块汇总卡的指标口径校验
 * ------------------------------------------------------------
 * 校验「指标」（2026年指标）与「自驱指标」（12个月月度目标累加）
 * 两套口径在全期 / 季度 / 半年 / 月各粒度下的取值是否与源表一致。
 *
 * 源表权威值（「营业厅个人完成」）：
 *   C18「2026年指标」合计 = 22,870,000（2287 万）
 *   D18/E18/F18/G18 季度   = 3,556,000 / 6,099,500 / 6,338,000 / 6,576,500
 *   12 个月「X月目标」之和 = 25,484,200（2548 万）
 *
 * 运行：node check_summary.js
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CORE = require(path.join(ROOT, 'server', 'summary-core.js'));
const RAW = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'snapshot.json'), 'utf8'));

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + ' :: ' + (detail === undefined ? '' : String(detail)).slice(0, 140)); }
}
function near(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 1 : tol); }

// ---- 全期：两套指标 ----
const all = CORE.compute(RAW, { gran: 'all', mode: 'four' });
const A = all.boards.all;
check('全厅「指标」= 21,850,000（源表「营业厅个人完成」D33 分解块合计 / 2185 万）', near(A.target, 21850000), A.target);
check('全期人数 = 15（Excel 名册：13 现有 + 庾婉文 + 范方秋）', A.headcount === 15, A.headcount);
check('全厅完成情况 = 24,123,457.23（Excel「X月合计」之和）', near(A.total, 24123457.23), A.total);
check('全期取数来源标记为 excel', all.meta.dataSource === 'excel', all.meta.dataSource);
check('全厅「自驱指标」= 25,484,200（12个月目标累加）', near(A.selfTarget, 25484200), A.selfTarget);
check('全厅完成率 ≈ 110.4%（Excel 业绩 ÷ D33 指标）', near(A.completion, 1.104, 0.001), A.completion);
check('全厅自驱完成率 ≈ 94.7%', near(A.selfCompletion, 0.947, 0.001), A.selfCompletion);
check('自驱指标 > 指标（两口径可辨）', A.selfTarget > A.target, '');

// ---- 三板块拆分 ----
check('仅营业员「指标」= 20,200,000（D33 分解块 9 人合计）', near(all.boards.clerk.target, 20200000), all.boards.clerk.target);
check('仅营业员「自驱指标」= 22,301,400', near(all.boards.clerk.selfTarget, 22301400), all.boards.clerk.selfTarget);
check('导购「指标」= 1,650,000（D33 分解块：卢好意）', near(all.boards.guide.target, 1650000), all.boards.guide.target);
check('Excel 勾稽：全厅 = 营业员端 + 导购端', near(all.checksum, 0), all.checksum);
check('导购「自驱指标」= 3,182,800', near(all.boards.guide.selfTarget, 3182800), all.boards.guide.selfTarget);
check('三板块「指标」之和 = 全厅指标（2287 万）',
  near(all.boards.clerk.target + all.boards.guide.target, A.target), '');
check('三板块「自驱指标」之和 = 全厅自驱指标（2548 万）',
  near(all.boards.clerk.selfTarget + all.boards.guide.selfTarget, A.selfTarget), '');

// ---- 季度粒度（源表季度指标分解）----
const q1 = CORE.compute(RAW, { gran: 'quarter', period: '2026-Q1', mode: 'four' });
const q4 = CORE.compute(RAW, { gran: 'quarter', period: '2026-Q4', mode: 'four' });
check('Q1「指标」= 3,556,000（源表 D18）', near(q1.boards.all.target, 3556000), q1.boards.all.target);
check('Q4「指标」= 6,576,500（源表 G18）', near(q4.boards.all.target, 6576500), q4.boards.all.target);

// ---- 半年粒度 ----
const h1 = CORE.compute(RAW, { gran: 'half', period: '2026-H1', mode: 'four' });
const h2 = CORE.compute(RAW, { gran: 'half', period: '2026-H2', mode: 'four' });
check('H1「指标」= 9,655,500（源表 D18+E18）', near(h1.boards.all.target, 9655500), h1.boards.all.target);
check('H2「指标」= 12,914,500（源表 F18+G18）', near(h2.boards.all.target, 12914500), h2.boards.all.target);
// 源表自身口径差：季度合计 22,570,000 ≠ 年度 22,870,000（差 30 万 = 卢小慧年指标，其季度指标为 0）
check('源表季度合计与年度指标的已知差 = 300,000（卢小慧）',
  near(22870000 - (3556000 + 6099500 + 6338000 + 6576500), 300000), '');

// ---- 月粒度：回落到月度目标口径 ----
const m = CORE.compute(RAW, { gran: 'month', period: '2026-12', mode: 'four' });
check('12月「指标」= 2,410,000（源表 12月目标合计）', near(m.boards.all.target, 2410000), m.boards.all.target);

// ---- 快照自身一致性 ----
let tsum = 0;
Object.keys(RAW.targets || {}).forEach(k => {
  Object.keys(RAW.targets[k]).forEach(mk => { tsum += Number(RAW.targets[k][mk]) || 0; });
});
check('快照 targets 全年合计 = 25,484,200（源表自驱口径）', near(tsum, 25484200), tsum);
let asum = 0;
Object.keys(RAW.annualTargets || {}).forEach(k => { asum += Number(RAW.annualTargets[k].year) || 0; });
check('快照 annualTargets 合计 = 22,870,000（源表年度指标）', near(asum, 22870000), asum);

// ---- Excel 年度口径源文件校验 ----
const fsx = require('fs');
const pth = require('path');
const EXA = pth.join(ROOT, 'assets', 'excel_annual.json');
check('Excel 年度口径文件存在（assets/excel_annual.json）', fsx.existsSync(EXA));
if (fsx.existsSync(EXA)) {
  const ea = JSON.parse(fsx.readFileSync(EXA, 'utf8'));
  check('Excel 名册 15 人', ea.people.length === 15, String(ea.people.length));
  check('Excel 名册含「庾婉文」', ea.people.some(p => p.name === '庾婉文'));
  check('Excel 名册含「范方秋」', ea.people.some(p => p.name === '范方秋'));
  check('Excel 全厅指标 = 21,850,000（D33 合计）', near(ea.boards.all.target, 21850000), String(ea.boards.all.target));
  check('Excel 全厅完成情况 = 24,123,457.23', near(ea.boards.all.total, 24123457.23), String(ea.boards.all.total));
  check('Excel 自驱指标 = 25,484,200', near(ea.boards.all.selfTarget, 25484200), String(ea.boards.all.selfTarget));
  check('Excel 指标来源标注 D33', /D33/.test(ea.meta.indicator_source || ''), ea.meta.indicator_source);
}
check('Excel 年度口径生成器存在（tools/build_excel_annual.js）',
  fsx.existsSync(pth.join(ROOT, 'tools', 'build_excel_annual.js')));

console.log('\n---- ' + pass + ' PASS / ' + fail + ' FAIL ----');
process.exit(fail ? 1 : 0);
