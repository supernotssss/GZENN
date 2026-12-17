// 同步后端基线数据：hall_employees 员工主数据 + hall_schedules / hall_schedule_days 排班
// 数据来源：源工作簿「排班表」（日期 / 人员 / 当班营业厅），与看板同源。
// 班次口径：源表无班次列，当班营业厅为「/」→ 休息；其余 → 全天（与应用既有生成口径一致）。
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const src = JSON.parse(fs.readFileSync(path.join(ROOT, '_archive', 'schedule_source.json'), 'utf8'));

const HALL_MAP = {
  '曙光路营业厅': { code: 'SGL', name: '曙光路', c65: '曙光路' },
  '狮岭营业厅': { code: 'SL', name: '狮岭', c65: '狮岭' },
  '凤凰营业厅': { code: 'FHN', name: '凤凰南', c65: '凤凰南' },
  '凤凰南路营业厅': { code: 'FHN', name: '凤凰南', c65: '凤凰南' },
};
const GUIDES = ['卢好意', '温静欣'];
const RETENTION_DAYS = 62;

function p2(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
}

(async () => {
  const sdk = fs.readFileSync(path.join(ROOT, 'sdk.js'), 'utf8');
  const WBC = new Function(sdk + '\n;return WorkBuddyCloud;')();
  const cloud = WBC.createWorkBuddyCloud({
    endpoint: 'https://wbapp-nsiy9rtoyypi0fd5r9q1kj.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_NSIy9rtoYyPI0fD5r9q1kj_c2njuCtbP1Tuq9VjP5SJImRKyr0XqHQP',
  });

  const today = todayISO();
  const start = addDays(today, -(RETENTION_DAYS - 1));

  // ---- 1. 员工主数据 ----
  const people = [...new Set(src.rows.map(r => r.name))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const empId = {};
  people.forEach((n, i) => { empId[n] = i + 1; });

  // 默认厅 = 该员工在源表中最常出现的当班营业厅
  const cntAll = {};
  src.rows.forEach(r => {
    const h = HALL_MAP[r.hall_raw];
    if (!h) return;
    cntAll[r.name] = cntAll[r.name] || {};
    cntAll[r.name][h.code] = (cntAll[r.name][h.code] || 0) + 1;
  });
  const dominant = {};
  people.forEach(n => {
    const c = cntAll[n] || {};
    dominant[n] = Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 'FHN';
  });

  const empRows = people.map((n, i) => ({
    employee_no: 'GZXA' + String(i + 1).padStart(4, '0'),
    person_name: n,
    side: GUIDES.includes(n) ? '导购端' : '营业员端',
    default_hall_code: dominant[n],
    status: 1,
  }));

  // ---- 2. 排班明细（保留窗口内）----
  const rows = [];
  const dayCount = {};
  for (const r of src.rows) {
    if (r.d < start || r.d > today) continue;
    const rest = r.rest;
    const hall = rest ? { code: '', name: '', c65: '' } : (HALL_MAP[r.hall_raw] || { code: '', name: r.hall_raw, c65: r.hall_raw });
    rows.push({
      work_date: r.d,
      plan_date: addDays(r.d, -1),
      employee_id: empId[r.name] || 0,
      person_name: r.name,
      side: GUIDES.includes(r.name) ? '导购端' : '营业员端',
      hall_code: hall.code,
      hall_name: hall.name,
      column65_value: hall.c65,
      shift_code: rest ? '休息' : '全天',
      attendance_status: rest ? 0 : 1,
      submit_status: 2,
      source: 2,
      submitter_user_id: 'source-import',
      reviewer_user_id: 'source-import',
      remark: '源表「排班表」导入',
    });
    dayCount[r.d] = (dayCount[r.d] || 0) + 1;
  }
  const dayRows = Object.keys(dayCount).sort().map(d => ({
    work_date: d, plan_date: addDays(d, -1), headcount: dayCount[d], generated_by: 'source-import', status: 1,
  }));

  console.log('SEED PLAN');
  console.log('  员工:', empRows.length, '人');
  console.log('  排班明细:', rows.length, '条', start, '~', today);
  console.log('  排班批次:', dayRows.length, '天');
  console.log('  样例:', JSON.stringify(rows[rows.length - 1]));

  // ---- 3. 写入后端 ----
  const existing = await cloud.database.from('hall_employees').select('id,person_name');
  if (existing.error) throw new Error('读员工失败: ' + existing.error.message);
  const have = new Set((existing.data || []).map(r => r.person_name));
  const toInsert = empRows.filter(r => !have.has(r.person_name));
  if (toInsert.length) {
    const r = await cloud.database.from('hall_employees').insert(toInsert);
    if (r.error) throw new Error('写员工失败: ' + JSON.stringify(r.error));
    console.log('  员工插入:', toInsert.length, '条 OK');
  } else {
    console.log('  员工已存在，跳过');
  }

  const exSched = await cloud.database.from('hall_schedules').select('id').limit(1);
  if (exSched.error) throw new Error('读排班失败: ' + exSched.error.message);
  const exDays = await cloud.database.from('hall_schedule_days').select('id').limit(1);
  if (exDays.error) throw new Error('读批次失败: ' + exDays.error.message);

  // 分批写入，避免单次 payload 过大
  const CH = 200;
  let okRows = 0, failRows = 0, firstErr = '';
  for (let i = 0; i < rows.length; i += CH) {
    const chunk = rows.slice(i, i + CH);
    const r = await cloud.database.from('hall_schedules').insert(chunk);
    if (r.error) { failRows += chunk.length; if (!firstErr) firstErr = JSON.stringify(r.error); }
    else okRows += chunk.length;
  }
  console.log('  排班明细写入:', okRows, '成功 /', failRows, '失败', firstErr ? ('错误: ' + firstErr) : '');

  let okDays = 0, failDays = 0, firstErrD = '';
  for (let i = 0; i < dayRows.length; i += CH) {
    const chunk = dayRows.slice(i, i + CH);
    const r = await cloud.database.from('hall_schedule_days').insert(chunk);
    if (r.error) { failDays += chunk.length; if (!firstErrD) firstErrD = JSON.stringify(r.error); }
    else okDays += chunk.length;
  }
  console.log('  排班批次写入:', okDays, '成功 /', failDays, '失败', firstErrD ? ('错误: ' + firstErrD) : '');

  // ---- 4. 回读校验 ----
  const vs = await cloud.database.from('hall_schedules').select('id,work_date,person_name,hall_name,shift_code,attendance_status,submit_status')
    .order('work_date', { ascending: false }).limit(2000);
  if (vs.error) throw new Error('校验读失败: ' + vs.error.message);
  const data = vs.data || [];
  const dates = [...new Set(data.map(r => r.work_date))].sort();
  console.log('VERIFY hall_schedules rows=', data.length, 'days=', dates.length,
    'range=', dates[0], '->', dates[dates.length - 1]);
  const latest = data.filter(r => r.work_date === dates[dates.length - 1]);
  console.log('  最新日', dates[dates.length - 1], '人数=', latest.length);
  console.log('  ' + latest.map(r => r.person_name + '(' + r.hall_name + '/' + r.shift_code + ')').join(' '));

  const ve = await cloud.database.from('hall_employees').select('id,person_name,side,default_hall_code,status');
  console.log('VERIFY hall_employees rows=', (ve.data || []).length);
  const vd = await cloud.database.from('hall_schedule_days').select('work_date,headcount').order('work_date', { ascending: false }).limit(5);
  console.log('VERIFY hall_schedule_days sample=', JSON.stringify(vd.data));
})().catch(e => { console.error('SEED FAILED:', e && e.message || e); process.exit(1); });
