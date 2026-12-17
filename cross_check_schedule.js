// 交叉校验：后端 hall_schedule_2026 vs 源工作簿「排班表」提取
// 比较维度：日期 / 人员 / 当班营业厅；并统计后端班次取值分布
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

const be = JSON.parse(fs.readFileSync(path.join(ROOT, '_archive', 'backend_schedule_2026.json'), 'utf8'));
const xl = JSON.parse(fs.readFileSync(path.join(ROOT, '_archive', 'schedule_source.json'), 'utf8'));

const norm = s => String(s == null ? '' : s).replace(/\s+/g, '').trim();
const hallOfShift = s => {
  const x = String(s || '').trim();
  if (!x || x === '休') return '';
  if (/曙光/.test(x)) return '曙光路';
  if (/狮岭/.test(x)) return '狮岭';
  if (/凤凰/.test(x)) return '凤凰南';
  return '';                       // A/B/C/D 等无厅前缀，另有白云/值班/外拓点
};
const XL_HALL = { '曙光路营业厅': '曙光路', '狮岭营业厅': '狮岭', '凤凰营业厅': '凤凰南', '凤凰南路营业厅': '凤凰南' };

// 后端索引
const beMap = new Map();
const shiftStat = new Map();
be.forEach(r => {
  const d = String(r.work_date).slice(0, 10);
  const n = norm(r.person_name);
  beMap.set(d + '|' + n, { shift: r.shift, position: r.position, hall: hallOfShift(r.shift) });
  const k = r.shift;
  shiftStat.set(k, (shiftStat.get(k) || 0) + 1);
});

// 源表索引
const xlMap = new Map();
xl.rows.forEach(r => {
  const n = norm(r.name);
  xlMap.set(r.d + '|' + n, { hall: r.rest ? '' : (XL_HALL[r.hall_raw] || r.hall_raw) });
});

let both = 0, hallEq = 0, hallDiff = 0, onlyBe = 0, onlyXl = 0;
const diffs = [];
for (const [k, b] of beMap) {
  const x = xlMap.get(k);
  if (!x) { onlyBe++; continue; }
  both++;
  if (b.hall === x.hall) hallEq++;
  else { hallDiff++; if (diffs.length < 12) diffs.push({ k, 后端班次: b.shift, 后端厅: b.hall || '—', 源表厅: x.hall || '—' }); }
}
for (const k of xlMap.keys()) if (!beMap.has(k)) onlyXl++;

console.log('=== 覆盖对比 ===');
console.log('后端行数', beMap.size, '| 源表行数', xlMap.size);
console.log('日期重叠内同键', both, '| 后端独有', onlyBe, '| 源表独有', onlyXl);
console.log('当班厅一致', hallEq, '| 不一致', hallDiff, '→ 一致率', both ? (hallEq / both * 100).toFixed(2) + '%' : '—');
console.log('样例不一致:'); diffs.forEach(d => console.log('  ', JSON.stringify(d)));
console.log('\n=== 后端班次取值分布（全表） ===');
[...shiftStat.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log('  ', JSON.stringify(k).padEnd(12), v));
console.log('\n=== 后端日期范围 ===');
const bds = [...new Set(be.map(r => String(r.work_date).slice(0, 10)))].sort();
console.log(bds[0], '->', bds[bds.length - 1], '共', bds.length, '天');
const xds = [...new Set(xl.rows.map(r => r.d))].sort();
console.log('源表:', xds[0], '->', xds[xds.length - 1], '共', xds.length, '天');
