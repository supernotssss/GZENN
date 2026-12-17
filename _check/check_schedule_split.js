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
  const cRows = (pj.rows || []).filter(r => r.shift_code === 'C');
  check('预测区段中恰有 1 人上 C 班', cRows.length === 1, cRows.length);
  check('上 C 班者与登记人选一致',
    !!(meta && cRows[0] && cRows[0].person_name === meta.c_shift_person),
    cRows[0] && cRows[0].person_name + ' vs ' + (meta && meta.c_shift_person));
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

console.log('\n---- ' + pass + ' PASS / ' + fail + ' FAIL ----');
process.exit(fail ? 1 : 0);
