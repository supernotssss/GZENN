/* ============================================================
 * tools/build_excel_annual.js
 * ------------------------------------------------------------
 * 从源工作簿「营业厅个人完成」生成**年度口径**权威数据。
 *
 * 口径（2026-12-17 管理员确认）：
 *   - 指标  = 「营业厅个人完成」D33 分解块合计（表内小计标注「合计（2185）」）→ 2185 万
 *   - 完成情况 = 每人 12 个月「X月合计」列之和（= 表内 GF18 小计）
 *   - 名册  = 表内 14 人 + 「保险完成情况」中的范方秋 = 15 人
 *   - 端归属 = 导购端：卢好意 / 温静欣；其余为营业员端
 *
 * 输出：assets/excel_annual.json
 *   { meta, people:[{name,side,annualTarget,quarterTarget[4],monthlyTarget[12],
 *                    monthlyActual[12],monthlySum,yearActual}], boards:{all,clerk,guide} }
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { loadSheet, loadSharedStrings, sheetMap } = require('../_check/xlsxread.js');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'excel_annual.json');

const XLSX = process.argv[2] || process.env.DASHBOARD_SOURCE_XLSX
  || 'C:/Users/gzxa/WorkBuddy/2026-11-09-16-31-22/kdocs_latest_export.xlsx';

const GUIDES = ['卢好意', '温静欣'];          // 导购端
const PC = '营业厅个人完成';                   // 指标与完成情况
const INS = '保险完成情况';                   // 第 15 人（范方秋）的月度业绩

/* ---- 解包 xlsx ---- */
const { execFileSync } = require('child_process');
const os = require('os');
const TMP = path.join(os.tmpdir(), 'wb_xlsx_dump');
if (!fs.existsSync(TMP)) {
  fs.mkdirSync(TMP, { recursive: true });
  execFileSync('python', ['-c', [
    'import zipfile,sys',
    'z=zipfile.ZipFile(sys.argv[1]); z.extractall(sys.argv[2])',
    XLSX, TMP,
  ].join('\n')], { stdio: 'inherit' });
}
const shared = loadSharedStrings(TMP);
const map = sheetMap(TMP);
const num = v => (typeof v === 'number' && isFinite(v)) ? v : 0;

/* ---------- 1) 营业厅个人完成 ---------- */
const rows = loadSheet(TMP, map[PC], shared);
// 人员行：A 列为姓名，且 C 列有「2026年指标」
const people = [];
for (let i = 3; i < rows.length; i++) {
  const r = rows[i] || [];
  const nm = String(r[0] || '').trim();
  if (!nm || /^(合计|小计|备注|姓名)/.test(nm)) continue;
  if (typeof r[2] !== 'number') continue;          // C 列必须是数字
  const monthlyTarget = [], monthlyActual = [];
  for (let m = 1; m <= 12; m++) {
    const base = 7 + (m - 1) * 15;                // H 列起每月 15 列
    monthlyTarget.push(num(r[base]));             // X月目标
    monthlyActual.push(num(r[base + 13]));        // X月合计
  }
  people.push({
    name: nm,
    side: GUIDES.indexOf(nm) >= 0 ? '导购端' : '营业员端',
    annualTarget: num(r[2]),                      // C 2026年指标
    quarterTarget: [num(r[3]), num(r[4]), num(r[5]), num(r[6])],
    monthlyTarget,
    monthlyActual,
    monthlySum: Math.round(monthlyActual.reduce((a, b) => a + b, 0) * 100) / 100,
    yearActual: num(r[1]),                        // B 年度完成额
  });
}

/* ---------- 2) D33 分解块：全厅年度指标 + 分端 ---------- */
// 分解块：每行 D=年度指标(万元) E..H=季度(万元) I=占比；末行 D33=合计
let hallIndicator = 0;                            // 元（D33 合计）
const decomp = [];
for (let i = 18; i < 40; i++) {
  const r = rows[i] || [];
  const d = r[3];
  if (typeof d !== 'number') continue;
  if (d >= 1000) {                               // 合计行（如 D33=2185 万）
    if (d * 10000 > hallIndicator) hallIndicator = d * 10000;
    continue;
  }
  if (d >= 10) {                                // 分解行：某人年度指标（万元）
    decomp.push({ annual: d * 10000, q: [num(r[4]), num(r[5]), num(r[6]), num(r[7])].map(x => x * 10000), share: num(r[8]) });
  }
}
// 分端拆分：按各人 C 列年度指标匹配分解块中的金额（万元 → 人）
const byAmt = {};
decomp.forEach(d => { byAmt[Math.round(d.annual / 10000)] = (byAmt[Math.round(d.annual / 10000)] || 0) + 1; });
const boardTarget = { all: hallIndicator, clerk: 0, guide: 0 };
people.forEach(p => {
  const wan = Math.round(p.annualTarget / 10000);
  const inDecomp = (byAmt[wan] || 0) > 0;
  if (inDecomp) {
    boardTarget[p.side === '导购端' ? 'guide' : 'clerk'] += p.annualTarget;
    byAmt[wan] -= 1;
  }
});
boardTarget.all = boardTarget.clerk + boardTarget.guide;

/* ---------- 3) 第 15 人：保险完成情况里的范方秋 ---------- */
const insRows = loadSheet(TMP, map[INS], shared);
const hdrIdx = [];
insRows.forEach((r, i) => { if (r && String(r[0] || '').trim() === '姓名') hdrIdx.push(i); });
const extra = {};                                 // name -> [12 个月的业绩数字]
hdrIdx.forEach((hi, k) => {
  const hdr = insRows[hi] || [];
  const cols = []; for (let j = 0; j < hdr.length; j++) if (typeof hdr[j] === 'number') cols.push(j);
  const end = hdrIdx[k + 1] !== undefined ? hdrIdx[k + 1] : insRows.length;
  const monthIdx = hdrIdx.indexOf(hi);            // 区段序号 → 月份
  for (let i = hi + 1; i < end; i++) {
    const r = insRows[i] || [];
    const nm = String(r[0] || '').trim();
    if (!nm) continue;
    if (/^\d{1,2}月$/.test(nm)) continue;          // 月份区段标记
    if (/^(合计|姓名|指标|合计：|总计|小计)$/.test(nm)) continue;   // 标签行
    if (people.some(p => p.name === nm)) continue;   // 已在个人完成表内
    const arr = extra[nm] || (extra[nm] = new Array(12).fill(0));
    cols.forEach((j, ci) => {
      const v = r[j];
      if (typeof v === 'number') arr[monthIdx] += v;
    });
  }
});
Object.keys(extra).forEach(nm => {
  const arr = extra[nm];
  people.push({
    name: nm,
    side: '营业员端',
    annualTarget: 0,
    quarterTarget: [0, 0, 0, 0],
    monthlyTarget: new Array(12).fill(0),
    monthlyActual: arr,
    monthlySum: Math.round(arr.reduce((a, b) => a + b, 0) * 100) / 100,
    yearActual: Math.round(arr.reduce((a, b) => a + b, 0) * 100) / 100,
    note: '不在「营业厅个人完成」表内，完成额取自「保险完成情况」',
  });
});

/* ---------- 4) 三板块汇总 ---------- */
// key: 'all' | 'clerk' | 'guide'；sideFilter: null | '营业员端' | '导购端'
function boardOf(key, sideFilter) {
  const ps = people.filter(p => !sideFilter || p.side === sideFilter);
  const total = Math.round(ps.reduce((a, p) => a + p.monthlySum, 0) * 100) / 100;
  const tgt = boardTarget[key] || 0;
  const selfTarget = Math.round(ps.reduce((a, p) => a + (p.monthlyTarget || []).reduce((x, y) => x + y, 0), 0) * 100) / 100;
  return {
    headcount: ps.length,
    total,
    target: Math.round(tgt * 100) / 100,
    selfTarget,
    completion: tgt ? Math.round(total / tgt * 10000) / 10000 : 0,
    selfCompletion: selfTarget ? Math.round(total / selfTarget * 10000) / 10000 : 0,
  };
}
const boards = {
  all: boardOf('all', null),
  clerk: boardOf('clerk', '营业员端'),
  guide: boardOf('guide', '导购端'),
};

const out = {
  meta: {
    source: '源工作簿「营业厅个人完成」（指标与完成情况）+「保险完成情况」（第 15 人）',
    indicator_source: '「营业厅个人完成」D33 分解块合计（表内小计标注「合计（2185）」）',
    hall_indicator: hallIndicator,
    generated_at: new Date().toISOString(),
    people_count: people.length,
    note: '指标＝D33 年度下达口径（2185 万）；完成情况＝每人 12 个月「X月合计」之和（表内 GF18 小计）。'
          + '营业员端/导购端指标按 D33 分解块逐人金额拆分（温静欣 72 万、卢小慧 30 万未纳入该分解块）。',
  },
  people,
  boards,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');

console.log('WROTE', OUT, fs.statSync(OUT).size, 'bytes');
console.log('人员 %d 人：%s', people.length, people.map(p => p.name).join(' '));
console.log('全厅指标（D33） = %s 元（%s 万）', out.meta.hall_indicator.toLocaleString(), (out.meta.hall_indicator / 10000).toFixed(0));
['all', 'clerk', 'guide'].forEach(k => {
  const b = boards[k];
  console.log('  ' + k.padEnd(6) + ' 人数 ' + String(b.headcount).padEnd(3)
    + ' 完成情况 ' + b.total.toLocaleString().padStart(14)
    + ' 指标 ' + b.target.toLocaleString().padStart(13)
    + ' 自驱 ' + b.selfTarget.toLocaleString().padStart(13)
    + ' 完成率 ' + (b.completion * 100).toFixed(1) + '%'
    + ' 自驱完成率 ' + (b.selfCompletion * 100).toFixed(1) + '%');
});
console.log('勾稽：营业员端 + 导购端 = %s （全厅 %s）',
  (boards.clerk.total + boards.guide.total).toLocaleString(), boards.all.total.toLocaleString());
