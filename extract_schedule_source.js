// 从源工作簿「排班表」提取权威排班：日期 / 人员 / 当班营业厅 / 班次
// 输出：_archive/schedule_source.json
const { loadSheet, loadSharedStrings, sheetMap } = require('./_check/xlsxread.js');
const fs = require('fs');
const path = require('path');

const DIR = process.argv[2] || '/tmp/xlsxdump';
const OUT = path.join(__dirname, '_archive', 'schedule_source.json');

function serialToISO(n) {
  // Excel 1900 日期系统：1899-12-30 + n 天
  const ms = Date.UTC(1899, 11, 30) + Math.round(n) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

const shared = loadSharedStrings(DIR);
const map = sheetMap(DIR);
const rows = loadSheet(DIR, map['排班表'], shared);

const hallSet = new Map();
const out = [];
for (let i = 1; i < rows.length; i++) {
  const r = rows[i] || [];
  const d = r[0], person = r[1], hall = r[3];
  if (typeof d !== 'number' || !person) continue;
  const iso = serialToISO(d);
  const hallRaw = typeof hall === 'string' ? hall.trim() : '';
  hallSet.set(hallRaw, (hallSet.get(hallRaw) || 0) + 1);
  const rest = !hallRaw || hallRaw === '/' || hallRaw === '-';
  out.push({
    d: iso,
    name: String(person).trim(),
    hall_raw: hallRaw,
    rest,
    week: r[4] || '',
    month: r[5] || '',
  });
}

const dates = [...new Set(out.map(x => x.d))].sort();
const people = [...new Set(out.map(x => x.name))].sort();
const perPerson = {};
out.forEach(x => {
  perPerson[x.name] = perPerson[x.name] || { total: 0, duty: 0, rest: 0, halls: {} };
  const p = perPerson[x.name];
  p.total++;
  if (x.rest) p.rest++; else { p.duty++; p.halls[x.hall_raw] = (p.halls[x.hall_raw] || 0) + 1; }
});

console.log('ROWS:', out.length);
console.log('DATE RANGE:', dates[0], '->', dates[dates.length - 1], 'days=', dates.length);
console.log('PEOPLE(', people.length, '):', people.join(', '));
console.log('HALL VALUES:', [...hallSet.entries()].map(([k, v]) => JSON.stringify(k) + ':' + v).join(' '));
console.log('--- per person ---');
Object.entries(perPerson).forEach(([k, v]) =>
  console.log('  ', k, 'total=' + v.total, 'duty=' + v.duty, 'rest=' + v.rest, JSON.stringify(v.halls)));

const recent = out.filter(x => x.d >= '2026-10-16');
console.log('--- since 2026-10-16 (62天窗口): rows=', recent.length,
  'days=', [...new Set(recent.map(x => x.d))].length);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({
  source: 'kdocs_latest_export.xlsx :: 排班表',
  generated_at: new Date().toISOString(),
  date_range: [dates[0], dates[dates.length - 1]],
  people,
  rows: out,
}, null, 0), 'utf8');
console.log('WROTE', OUT, fs.statSync(OUT).size);
