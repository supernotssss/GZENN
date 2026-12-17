// 生成站点内置排班快照（assets/schedule_seed.json）
//
// 数据源（2026-12-17 重构）
// ------------------------
//   _archive/schedule_real.json  ← 由 tools/build_schedule_source.py 从源工作簿提取
//     · 营业厅归属 ←「排班表」（日期/人员/当班营业厅）
//     · 班次       ←「保险完成情况」（休 / C / 白云 / 导购 / 培训 / 换表）
//     · 覆盖 2026-01-01 ~ 2026-12-16，4153 行
//
// 口径
// ----
//   真实排班（rows）       源表已排的日期，班次用真实班次（含 C 班 / 白云 / 后台任务）
//   预测排班（predicted_rows）系统预测的未来日期，仅供「明日排班」参考展示，
//                          **不写入云端 hall_schedules**（前端与后端按区段严格分离）
//
//   留存窗口：真实排班保留最近 RETENTION 天；预测排班只保留未来 PREDICT_DAYS 天。
//
// 输出结构
// --------
//   people         [person_name, side, default_hall_code, employee_id]
//   rows           [work_date, person_index, hall_code, hall_name, shift_code, attendance_status]
//   predicted_rows 同 rows 结构（预测区段）
//   days           [work_date, plan_date, headcount]
//   meta.predicted_days     预测日期登记（前端打「系统预测」徽标）
//   meta.predicted_source   预测来源标记（用于严格排除出真实排班）
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

const SRC = path.join(ROOT, '_archive', 'schedule_real.json');
const OUT = path.join(ROOT, 'assets', 'schedule_seed.json');
const PREDICT_FILE = path.join(ROOT, 'assets', 'schedule_predicted.json');

const GUIDES = ['卢好意', '温静欣'];
const RETENTION = 62;        // 真实排班留存天数
const PREDICT_DAYS = 14;      // 预测排班保留天数

function p2(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
}

const today = todayISO();
const start = addDays(today, -(RETENTION - 1));

if (!fs.existsSync(SRC)) {
  console.error('缺少 ' + SRC + '，请先运行：python tools/build_schedule_source.py --xlsx "<源工作簿>"');
  process.exit(3);
}
const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const srcRows = src.rows || [];

// ---- 人员与默认厅 ----
const names = [...new Set(srcRows.map(r => r.person_name))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
const pIdx = {}; names.forEach((n, i) => { pIdx[n] = i; });

const cnt = {};
srcRows.forEach(r => {
  if (!r.hall_code) return;
  cnt[r.person_name] = cnt[r.person_name] || {};
  cnt[r.person_name][r.hall_code] = (cnt[r.person_name][r.hall_code] || 0) + 1;
});
const people = names.map((n, i) => {
  const c = cnt[n] || {};
  const def = Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 'FHN';
  return [n, GUIDES.includes(n) ? '导购端' : '营业员端', def, i + 1];
});

// ---- 真实排班（仅源表已排的日期）----
const dayCount = {};
const rows = [];
srcRows.forEach(r => {
  if (r.work_date < start || r.work_date > today) return;
  const att = Number(r.attendance_status) || 0;
  rows.push([r.work_date, pIdx[r.person_name], r.hall_code || '', r.hall_name || '',
    r.shift_code || (att ? '全天' : '休息'), att]);
  dayCount[r.work_date] = (dayCount[r.work_date] || 0) + 1;
});
const dates = Object.keys(dayCount).sort();
const days = dates.map(d => [d, addDays(d, -1), dayCount[d]]);

// ---- 预测排班：读取独立文件（由 tools/predict_schedule.py 写入）----
let predictedRows = [];
let predictedDays = {};
let predictMeta = null;
if (fs.existsSync(PREDICT_FILE)) {
  const pj = JSON.parse(fs.readFileSync(PREDICT_FILE, 'utf8'));
  const horizon = addDays(today, PREDICT_DAYS);
  predictedRows = (pj.rows || []).map(r => [
    r.work_date,
    pIdx[r.person_name] != null ? pIdx[r.person_name] : -1,
    r.hall_code || '', r.hall_name || '', r.shift_code || '全天',
    Number(r.attendance_status) || 0,
  ]).filter(r => r[1] >= 0 && r[0] >= today && r[0] <= horizon);
  predictedDays = pj.meta && pj.meta.predicted_days ? pj.meta.predicted_days : {};
  predictMeta = pj.meta || null;
}

const out = {
  meta: {
    source: '源工作簿「排班表」（营业厅归属）+「保险完成情况」（班次：休/C/白云/导购/培训/换表）',
    window: [start, today],
    retention_days: RETENTION,
    generated_at: new Date().toISOString(),
    note: 'rows=真实排班（源表已排，含 C 班/白云/后台任务等真实班次）；predicted_rows=系统预测的未来排班，仅供参考、不写入云端 hall_schedules。',
    row_format: '[work_date, person_index, hall_code, hall_name, shift_code, attendance_status]',
    day_format: '[work_date, plan_date, headcount]',
    people_format: '[person_name, side, default_hall_code, employee_id]',
    shift_tokens: src.meta && src.meta.shift_tokens ? src.meta.shift_tokens : [],
    real_rows_count: rows.length,
    predicted_rows_count: predictedRows.length,
    predicted_days: predictedDays,
    predicted_source: '系统预测（同星期几众数 + 容量修正；C 班按当日公平分最低者）',
    predict_meta: predictMeta,
  },
  people, days, rows,
  predicted_rows: predictedRows,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out), 'utf8');
console.log('WROTE', OUT, fs.statSync(OUT).size, 'bytes |', 'people', people.length,
  'days', days.length, 'real rows', rows.length, 'predicted rows', predictedRows.length);
console.log('window', start, '~', today, '| predicted days:', Object.keys(predictedDays).join(',') || '无');
