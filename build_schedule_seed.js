// 生成站点内置排班快照（assets/schedule_seed.json）
// 数据源：源工作簿「排班表」（日期 / 人员 / 当班营业厅），与看板同源。
// 口径：当班营业厅为「/」→ 休息；其余 → 全天（与应用既有生成口径一致）。
// 窗口：最近 62 天（与应用「仅显示过往 62 天」留存规则一致）。
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

const src = JSON.parse(fs.readFileSync(path.join(ROOT, '_archive', 'schedule_source.json'), 'utf8'));
const OUT = path.join(ROOT, 'assets', 'schedule_seed.json');

const HALL_MAP = {
  '曙光路营业厅': { code: 'SGL', name: '曙光路', c65: '曙光路' },
  '狮岭营业厅': { code: 'SL', name: '狮岭', c65: '狮岭' },
  '凤凰营业厅': { code: 'FHN', name: '凤凰南', c65: '凤凰南' },
  '凤凰南路营业厅': { code: 'FHN', name: '凤凰南', c65: '凤凰南' },
};
const GUIDES = ['卢好意', '温静欣'];
const RETENTION = 62;

function p2(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
}

const today = todayISO();
const start = addDays(today, -(RETENTION - 1));

const names = [...new Set(src.rows.map(r => r.name))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
const pIdx = {}; names.forEach((n, i) => { pIdx[n] = i; });

// 默认厅
const cnt = {};
src.rows.forEach(r => {
  const h = HALL_MAP[r.hall_raw];
  if (!h) return;
  cnt[r.name] = cnt[r.name] || {};
  cnt[r.name][h.code] = (cnt[r.name][h.code] || 0) + 1;
});
const people = names.map((n, i) => {
  const c = cnt[n] || {};
  const def = Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 'FHN';
  return [n, GUIDES.includes(n) ? '导购端' : '营业员端', def, i + 1];
});

const dayCount = {};
const rows = [];
src.rows.forEach(r => {
  if (r.d < start || r.d > today) return;
  const rest = r.rest;
  const hall = rest ? ['', ''] : (() => {
    const h = HALL_MAP[r.hall_raw];
    return h ? [h.code, h.name] : ['', r.hall_raw];
  })();
  rows.push([r.d, pIdx[r.name], hall[0], hall[1], rest ? '休息' : '全天', rest ? 0 : 1]);
  dayCount[r.d] = (dayCount[r.d] || 0) + 1;
});
const dates = Object.keys(dayCount).sort();
const days = dates.map(d => [d, addDays(d, -1), dayCount[d]]);

const out = {
  meta: {
    source: '源工作簿「排班表」（日期 / 人员 / 当班营业厅）',
    window: [start, today],
    retention_days: RETENTION,
    generated_at: new Date().toISOString(),
    note: '当班营业厅为「/」记为休息，其余记为全天；admin 端可一键回灌至云端 hall_schedules',
    row_format: '[work_date, person_index, hall_code, hall_name, shift_code, attendance_status]',
    day_format: '[work_date, plan_date, headcount]',
    people_format: '[person_name, side, default_hall_code, employee_id]',
  },
  people, days, rows,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out), 'utf8');
console.log('WROTE', OUT, fs.statSync(OUT).size, 'bytes |', 'people', people.length, 'days', days.length, 'rows', rows.length);
console.log('window', start, '~', today);
