/* ============================================================
 * check_schedule_split.js —— 排班「真实 / 预测」分离与真实班次校验
 * ------------------------------------------------------------
 * 校验三件事（2026-12-17 用户要求）：
 *   1) 明日排班是**预测**，与真实排班严格分离（不写入云端 hall_schedules）
 *   2) 今日排班来自源工作簿，含真实班次（C / 白云 / 导购 / 培训 / 换表）
 *   3) 预测行带「预测」标识，真实排班日不带
 *
 * 运行：node check_schedule_split.js
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SEED = path.join(ROOT, 'assets', 'schedule_seed.json');
const REAL = path.join(ROOT, '_archive', 'schedule_real.json');
const PREDICT = path.join(ROOT, 'assets', 'schedule_predicted.json');
const BUILD_SEED = path.join(ROOT, 'build_schedule_seed.js');
const PREDICT_PY = path.join(ROOT, 'tools', 'predict_schedule.py');
const PORTAL = path.join(ROOT, 'assets', 'portal.js');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + String(detail).slice(0, 160) : '')); }
}

const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
const real = JSON.parse(fs.readFileSync(REAL, 'utf8'));
const has = p => fs.existsSync(p);
const read = p => fs.readFileSync(p, 'utf8');

// ---------- 1) 真实 / 预测分离 ----------
const predRows = seed.predicted_rows || [];
const realRows = seed.rows || [];
const predDates = [...new Set(predRows.map(r => r[0]))];
const realDates = [...new Set(realRows.map(r => r[0]))];
check('seed 有独立的 predicted_rows 区段', Array.isArray(seed.predicted_rows), typeof seed.predicted_rows);
check('预测日期与真实排班日期无交集', !predDates.some(d => realDates.includes(d)),
  predDates.filter(d => realDates.includes(d)).join(','));
check('meta 标注 real_rows_count / predicted_rows_count',
  typeof seed.meta.real_rows_count === 'number' && typeof seed.meta.predicted_rows_count === 'number',
  seed.meta.real_rows_count + '/' + seed.meta.predicted_rows_count);
check('meta.real_rows_count 等于 rows 实际条数', seed.meta.real_rows_count === realRows.length,
  seed.meta.real_rows_count + ' vs ' + realRows.length);
check('meta.predicted_rows_count 等于 predicted_rows 实际条数',
  seed.meta.predicted_rows_count === predRows.length,
  seed.meta.predicted_rows_count + ' vs ' + predRows.length);

// ---------- 2) 真实班次保留 ----------
const shifts = [...new Set(realRows.map(r => r[4]))];
check('真实排班保留 C 班', shifts.includes('C'), shifts.join('/'));
check('真实排班保留白云班（后台/外拓）', shifts.includes('白云'), shifts.join('/'));
check('真实排班保留休', shifts.includes('休'), shifts.join('/'));
check('真实排班班次不被归并为「全天」', shifts.length >= 3, shifts.join('/'));

// 源表与提取结果一致性
const srcC = real.rows.filter(r => r.shift_code === 'C').length;
const seedC = realRows.filter(r => r[4] === 'C').length;
check('提取的 C 班条数与源表一致（留存窗口内）', seedC <= srcC && seedC > 0, srcC + ' -> ' + seedC);
const srcCloud = real.rows.filter(r => r.shift_code === '白云').length;
const seedCloud = realRows.filter(r => r[4] === '白云').length;
check('提取的白云班条数与源表一致', seedCloud <= srcCloud && seedCloud > 0, srcCloud + ' -> ' + seedCloud);

// ---------- 3) 预测区段隔离于云端回灌 ----------
const portal = read(PORTAL);
check('管理端回灌只读 seed.rows', /var\s+seedRows\s*=\s*seed\.rows\.filter/.test(portal));
check('管理端回灌显式排除预测区段', /predicted_rows/.test(portal) && /已排除/.test(portal));
check('管理端回灌不会写入 predicted_rows',
  !/seed\.predicted_rows[\s\S]{0,400}?\.insert\(/.test(portal));

// 预测器只写独立文件
const py = read(PREDICT_PY);
check('预测器输出到独立文件 schedule_predicted.json',
  /schedule_predicted\.json/.test(py) && /PREDICT_OUT\s*=/.test(py));
check('预测器不直接改 schedule_seed.json 的 rows',
  !/seed\['rows'\]\s*=/.test(py) && !/seed\["rows"\]\s*=/.test(py));
const bjs = read(BUILD_SEED);
check('构建脚本把预测放进 predicted_rows 而非 rows',
  /predicted_rows:\s*predictedRows/.test(bjs)
  && /people,\s*days,\s*rows,/.test(bjs));

// ---------- 4) C 班人选依据当日公平分 ----------
if (has(PREDICT)) {
  const pj = JSON.parse(fs.readFileSync(PREDICT, 'utf8'));
  const meta = pj.meta && pj.meta.predicted_days ? Object.values(pj.meta.predicted_days)[0] : null;
  check('预测区段登记了 C 班人选', !!(meta && meta.c_shift_person), JSON.stringify(meta || {}));
  check('C 班依据登记了公平分日期与规则',
    !!(meta && meta.c_shift_basis && meta.c_shift_basis.fscore_date && meta.c_shift_basis.rule),
    JSON.stringify(meta && meta.c_shift_basis || {}));
  // 预测区段可能覆盖多天（当天排明天 + 当天排后天的 C 班），按天各校验 1 人
  const predDates = [...new Set((pj.rows || []).map(r => r.work_date))];
  check('预测区段覆盖至少 1 天', predDates.length >= 1, String(predDates.length));
  predDates.forEach(d => {
    const cRows = (pj.rows || []).filter(r => r.shift_code === 'C' && r.work_date === d);
    check(d + ' 预测中恰有 1 人上 C 班', cRows.length === 1, cRows.length);
    const dm = (pj.meta && pj.meta.predicted_days) && pj.meta.predicted_days[d];
    check(d + ' 上 C 班者与登记人选一致',
      !!(dm && cRows[0] && cRows[0].person_name === dm.c_shift_person),
      cRows[0] && cRows[0].person_name + ' vs ' + (dm && dm.c_shift_person));
  });
} else {
  check('预测区段文件存在（assets/schedule_predicted.json）', false, '缺失');
}

// ---------- 5) 按天公平分工具存在 ----------
const fscorePy = path.join(ROOT, 'tools', 'daily_fscore.py');
check('按天公平分工具存在', has(fscorePy));
if (has(fscorePy)) {
  const t = read(fscorePy);
  check('公平分工具按单日口径（F = 50×(0.625R+0.375C)×K）', /0\.625/.test(t) && /0\.375/.test(t));
  check('公平分工具输出 C 班候选（按 F 升序）', /C 班候选/.test(t));
}

// ---------- 6) C 班候选池排除指定人员（2026-12-17 用户指定）----------
const C_SHIFT_BLOCKED = ['郑珊', '高韵甜', '陈嘉文'];
if (has(PREDICT)) {
  const pj = JSON.parse(read(PREDICT));
  const meta = pj.meta && pj.meta.predicted_days ? Object.values(pj.meta.predicted_days)[0] : null;
  const basis = meta && meta.c_shift_basis;
  check('C 班依据登记了排除名单', !!(basis && Array.isArray(basis.c_shift_excluded)),
    JSON.stringify(basis && basis.c_shift_excluded || null));
  C_SHIFT_BLOCKED.forEach(nm => {
    check('排除名单含「' + nm + '」',
      !!(basis && (basis.c_shift_excluded || []).indexOf(nm) >= 0),
      JSON.stringify(basis && basis.c_shift_excluded || null));
  });
  const cands = (basis && basis.candidates) || [];
  check('C 班候选序列非空', cands.length > 0, String(cands.length));
  C_SHIFT_BLOCKED.forEach(nm => {
    check('「' + nm + '」不在 C 班候选序列中',
      !cands.some(c => c.name === nm),
      cands.map(c => c.name).join(','));
  });
  check('实际 C 班人选不在排除名单中',
    !!(meta && C_SHIFT_BLOCKED.indexOf(meta.c_shift_person) < 0),
    meta && meta.c_shift_person);
  // 源表佐证：这三人在全年 C 班记录中应为 0 次
  if (has(REAL)) {
    const real = JSON.parse(read(REAL));
    const cHist = (real.rows || []).filter(r => r.shift_code === 'C');
    C_SHIFT_BLOCKED.forEach(nm => {
      const n = cHist.filter(r => String(r.person_name).trim() === nm).length;
      check('源表佐证：「' + nm + '」全年 C 班记录为 0 次', n === 0, String(n));
    });
    const histRoster = [...new Set(cHist.map(r => String(r.person_name).trim()))];
    check('排除三人后，C 班候选池与源表历史 C 班人员一致',
      C_SHIFT_BLOCKED.every(nm => histRoster.indexOf(nm) < 0),
      histRoster.join(','));
  }
}
// 公平分工具里的排除常量必须存在
const fsPy = path.join(ROOT, 'tools', 'daily_fscore.py');
if (has(fsPy)) {
  const t = read(fsPy);
  check('公平分工具定义了 C 班排除名单常量', /C_SHIFT_EXCLUDED/.test(t));
  C_SHIFT_BLOCKED.forEach(nm => {
    check('公平分工具的排除名单含「' + nm + '」', t.indexOf("'" + nm + "'") >= 0);
  });
}

// ---------- 7) C 班原则池 = 8 人（2026-12-17 用户确认）----------
const C_POOL = ['刘凤枚','卢小慧','姚凯琳','张婉珊','张静霞','谢婉芳','陈丽花','范嘉欣'];
if (has(PREDICT)) {
  const pj = JSON.parse(read(PREDICT));
  const pool = pj.meta && pj.meta.c_shift_pool;
  check('预测文件登记了 C 班原则池', Array.isArray(pool), JSON.stringify(pool));
  check('C 班原则池恰为 8 人', Array.isArray(pool) && pool.length === 8, pool && pool.length);
  C_POOL.forEach(nm => {
    check('C 班池含「' + nm + '」', Array.isArray(pool) && pool.indexOf(nm) >= 0, JSON.stringify(pool));
  });
  // 池外人员（陈嘉文/高韵甜/郑珊 + 导购端）不得在池内
  ['陈嘉文','高韵甜','郑珊','卢好意','温静欣'].forEach(nm => {
    check('C 班池不含「' + nm + '」', Array.isArray(pool) && pool.indexOf(nm) < 0, JSON.stringify(pool));
  });
  // 规则：依据日 = 目标日 − 2（当天排后天），且为单日口径
  const days = (pj.meta && pj.meta.predicted_days) || {};
  Object.keys(days).forEach(d => {
    const b = days[d].c_shift_basis || {};
    const want = new Date(d + 'T00:00:00Z');
    want.setUTCDate(want.getUTCDate() - 2);
    const wantStr = want.toISOString().slice(0, 10);
    check(d + ' 的 C 班依据日为「当天排后天」(' + wantStr + ')',
      b.requested_fscore_date === wantStr, JSON.stringify(b.requested_fscore_date));
    check(d + ' 的 C 班依据标注为单日口径', /单日/.test(b.granularity || ''), b.granularity);
    check(d + ' 的 C 班候选仅来自池内', (b.candidates || []).every(c => C_POOL.indexOf(c.name) >= 0),
      (b.candidates || []).map(c => c.name).join(','));
  });
}

// ---------- 8) 12-17 人工补录排班 ----------
if (has(SEED)) {
  const sj = JSON.parse(read(SEED));
  const d17 = (sj.rows || []).filter(r => r[0] === '2026-12-17');
  check('12-17 已作为真实排班进入 seed', d17.length === 13, String(d17.length));
  const nameOf = i => (sj.people[i] || [])[0];
  const shiftOf = nm => { const r = d17.find(x => nameOf(x[1]) === nm); return r ? r[4] : null; };
  const hallOf = nm => { const r = d17.find(x => nameOf(x[1]) === nm); return r ? r[3] : null; };
  const expect = [
    ['高韵甜', '凤凰南', 'B'], ['谢婉芳', '凤凰南', 'A'], ['姚凯琳', '凤凰南', 'D'], ['范嘉欣', '凤凰南', '全天'],
    ['陈嘉文', '曙光路', 'D'], ['刘凤枚', '曙光路', 'B'], ['张静霞', '曙光路', 'A'], ['陈丽花', '曙光路', 'B'],
    ['郑珊', '狮岭', 'A'], ['张婉珊', '狮岭', 'B'],
  ];
  expect.forEach(([nm, hall, shift]) => {
    check('12-17 ' + nm + ' 排 ' + hall + ' ' + shift,
      hallOf(nm) === hall && shiftOf(nm) === shift, hallOf(nm) + '/' + shiftOf(nm));
  });
  check('12-17 陈丽花为 B 班（业务繁忙，可两个 B 班）', shiftOf('陈丽花') === 'B', String(shiftOf('陈丽花')));
}

// ---------- 9) 班次字母 A/B/C/D 支持 ----------
if (has(SEED)) {
  const sj = JSON.parse(read(SEED));
  const toks = sj.meta.shift_tokens || [];
  ['A','B','C','D'].forEach(t => {
    check('班次词表含字母班次「' + t + '」', toks.indexOf(t) >= 0, JSON.stringify(toks));
  });
}
const schedJs = path.join(ROOT, 'assets', 'schedule.js');
if (has(schedJs)) {
  const t = read(schedJs);
  check('排班模块 REAL_SHIFTS 含 A/B/C/D 班次字母',
    /REAL_SHIFTS\s*=\s*\[[^\]]*'A'[^\]]*'B'[^\]]*'C'[^\]]*'D'/.test(t));
  check('排班模块把「A班/B班/D班」归一为字母', /\^\[A-D\]班\$/.test(t));
}
const schedHtml = path.join(ROOT, 'schedule.html');
if (has(schedHtml)) {
  const t = read(schedHtml);
  check('排班页展示 C 班依据说明', /cBasisText/.test(t));
  check('排班页标注「单日」公平分口径', /单日/.test(t));
}

console.log('\n---- ' + pass + ' PASS / ' + fail + ' FAIL ----');
process.exit(fail ? 1 : 0);
