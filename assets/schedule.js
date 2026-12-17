/* ===== 数据库访问入口：优先走后端 API（window.GZXA_API），无后端时直连云 SDK ===== */
var DBFROM = (function () {
  function from(table) {
    var A = (typeof window !== 'undefined') ? window.GZXA_API : null;
    return (A && typeof A.from === 'function') ? A.from(table) : cloud.database.from(table);
  }
  return from;
})();


/* =============================================================================
 * 营业厅劳效看板 · 排班数据层（全站共用）
 * -----------------------------------------------------------------------------
 * 单一数据源，顺序：
 *   1) 云端后端 hall_schedules / hall_schedule_days（WorkBuddy 账号登录 + 等价表就绪）
 *   2) 用户端/管理端本地状态 localStorage(gzxa_portal_state_v1)
 * 前端页面（排班看板 / 首页排班卡 / 全员总表班次列）统一走这里，保证各处口径一致。
 * 排班要素：日期 work_date · 人员 person_name · 班次 shift_code · 当班厅 hall_code/hall_name
 * =========================================================================== */
(function () {
  'use strict';
  if (window.GZXA_SCHEDULE) return;
  var S = window.GZXA_SCHEDULE = {};

  /* 营业厅字典：与后端 hall_halls 同源；aliases 兼容源表「当班营业厅」原始写法 */
  var HALLS = [
    { hall_code: 'SGL', hall_name: '曙光路', column65_value: '曙光路', aliases: ['曙光路营业厅'] },
    { hall_code: 'SL',  hall_name: '狮岭',   column65_value: '狮岭',   aliases: ['狮岭营业厅'] },
    { hall_code: 'FHN', hall_name: '凤凰南', column65_value: '凤凰南', aliases: ['凤凰营业厅', '凤凰南路营业厅'] }
  ];
  var PAST_DAYS = 62;
  var LS = 'gzxa_portal_state_v1';
  var STATUS = { 0: '草稿', 1: '待审核', 2: '已通过', 3: '已驳回' };
  var SHIFTS = ['全天', '早班', '晚班', '休息'];
  /* 源表真实班次（保持原样展示，不归并为「全天」）*/
  var REAL_SHIFTS = ['A', 'B', 'C', 'D', '白云', '白云C', '导购', '培训', '换表', '值班', '政务C', '年假'];
  var SOURCE = { 1: '管理员录入', 2: '批量导入', 3: '用户填报' };

  var state = S.state = { rows: [], predicted: [], days: [], source: 'local', loadedAt: null, error: '', cloudReady: false, seedMeta: null };
  var listeners = [];
  var loading = null;
  var seedCache = null;
  var SEED_URL = 'assets/schedule_seed.json';

  /* ---------------- 基础工具 ---------------- */
  function p2(n) { return String(n).padStart(2, '0'); }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function addDaysISO(iso, diff) {
    var d = new Date(String(iso) + 'T00:00:00'); d.setDate(d.getDate() + diff);
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }
  function num(v) { var n = Number(v); return isNaN(n) ? 0 : n; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function dstr(v) { return String(v == null ? '' : v).slice(0, 10); }

  /* 当班厅匹配：兼容厅编码 / 厅名称 / 第65列原值 / 「XX营业厅」写法 */
  function hallByText(v) {
    var x = String(v == null ? '' : v).trim();
    if (!x) return null;
    var hit = HALLS.filter(function (a) {
      return a.hall_code === x || a.hall_name === x || a.column65_value === x
        || (a.aliases || []).indexOf(x) >= 0
        || x.indexOf(a.hall_name) >= 0 || x.indexOf(a.hall_code) >= 0;
    })[0];
    return hit || null;
  }

  /* ---------------- 行归一化（兼容云端 / 本地两种字段形态） ---------------- */
  function rowDate(r) { return dstr(r.work_date || r.d); }
  function rowName(r) { return String(r.person_name || r.name || '').trim(); }
  function rowSide(r) { return String(r.side || '').trim(); }
  function rowHall(r) {
    var direct = hallByText(r.hall_code) || hallByText(r.hall_name) || hallByText(r.column65_value);
    if (direct) return direct;
    return { hall_code: String(r.hall_code || ''), hall_name: String(r.hall_name || r.column65_value || ''), column65_value: String(r.column65_value || '') };
  }
  function rowShift(r) {
    var s = String(r.shift_code || '').trim();
    if (!s) return num(r.attendance_status) === 0 ? '休' : '全天';
    if (SHIFTS.indexOf(s) >= 0) return s;
    /* 源表真实班次原样保留：C / 白云 / 导购 / 培训 / 换表 / 值班 … */
    if (REAL_SHIFTS.indexOf(s) >= 0) return s;
    if (/^[A-D]班$/.test(s)) return s.slice(0, 1);   // 「A班」归一为「A」
    if (s === '休') return '休';          // 源表原词，与 Excel 一致
    if (/休/.test(s)) return '休息';
    if (/白云/.test(s)) return '白云';
    if (/C$/.test(s)) return 'C';
    if (/早/.test(s)) return '早班';
    if (/晚/.test(s)) return '晚班';
    if (/培训/.test(s)) return '培训';
    if (/导购/.test(s)) return '导购';
    return '全天';
  }
  function rowAtt(r) {
    if (r.attendance_status !== undefined && r.attendance_status !== null && r.attendance_status !== '') return num(r.attendance_status);
    return rowShift(r) === '休息' ? 0 : 1;
  }
  function rowStatus(r) { return num(r.submit_status); }
  function rowRest(r) { return rowAtt(r) === 0; }

  /* 统一后的排班行结构 */
  function norm(r) {
    var hl = rowHall(r), sh = rowShift(r);
    return {
      id: r.id,
      work_date: rowDate(r),
      plan_date: dstr(r.plan_date),
      employee_id: num(r.employee_id),
      person_name: rowName(r),
      side: rowSide(r),
      hall_code: hl.hall_code || '',
      hall_name: hl.hall_name || '',
      column65_value: hl.column65_value || '',
      shift_code: sh,
      attendance_status: rowAtt(r),
      submit_status: rowStatus(r),
      source: num(r.source),
      remark: r.remark || '',
      updated_at: r.updated_at || ''
    };
  }

  /* ---------------- 读取：云端优先，本地兜底 ---------------- */
  function portalState() {
    try {
      var p = window.GZXA_PORTAL;
      if (p && typeof p.getState === 'function') return p.getState();
    } catch (e) { /* 门户未加载 */ }
    try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { return {}; }
  }

  function localRows() {
    var st = portalState() || {};
    var rows = (st.schedules || []).map(norm);
    /* 本地记录可能带 S/D 前缀的临时 id，过滤掉非法日期行 */
    rows = rows.filter(function (r) { return /^\d{4}-\d{2}-\d{2}$/.test(r.work_date) && r.person_name; });
    var days = (st.scheduleDays || []).map(function (d) {
      return { id: d.id, work_date: dstr(d.work_date), plan_date: dstr(d.plan_date), headcount: num(d.headcount), status: num(d.status) || 1 };
    });
    return { rows: rows, days: days };
  }

  function cloudReady() {
    try {
      var p = window.GZXA_PORTAL;
      if (p && typeof p.isCloudReady === 'function') return !!p.isCloudReady();
    } catch (e) { /* ignore */ }
    return false;
  }

  async function loadCloud() {
    var s = await DBFROM('hall_schedules')
      .select('id,work_date,plan_date,employee_id,person_name,side,hall_code,hall_name,column65_value,shift_code,attendance_status,submit_status,source,remark,updated_at')
      .order('work_date', { ascending: false }).limit(2000);
    if (s && s.error) throw new Error((s.error && s.error.message) || '读取 hall_schedules 失败');
    var d = await DBFROM('hall_schedule_days')
      .select('id,work_date,plan_date,headcount,status,generated_by,created_at')
      .order('work_date', { ascending: false }).limit(500);
    if (d && d.error) throw new Error((d.error && d.error.message) || '读取 hall_schedule_days 失败');
    return {
      rows: ((s && s.data) || []).map(norm),
      days: ((d && d.data) || []).map(function (x) {
        return { id: x.id, work_date: dstr(x.work_date), plan_date: dstr(x.plan_date), headcount: num(x.headcount), status: num(x.status) || 1, generated_by: x.generated_by || '' };
      })
    };
  }

  /* 内置源表排班快照（源工作簿「排班表」+「保险完成情况」）：未登录云端且本地无数据时兜底
     · rows          = 真实排班（源表已排，含 C 班/白云/后台任务等真实班次）
     · predicted_rows = 系统预测的未来排班，**与真实排班严格分离**（不写入云端） */
  function loadSeed() {
    if (seedCache) return Promise.resolve(seedCache);
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(SEED_URL).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.rows || !j.rows.length) return null;
      var people = j.people || [];
      function mapRows(list, remark, src) {
        return (list || []).map(function (r) {
          var p = people[r[1]] || [];
          return norm({
            work_date: r[0], person_name: p[0], side: p[1], employee_id: p[3],
            hall_code: r[2], hall_name: r[3], column65_value: r[3],
            shift_code: r[4], attendance_status: r[5],
            submit_status: 2, source: src, remark: remark
          });
        });
      }
      var rows = mapRows(j.rows, '源表「排班表」+「保险完成情况」导入', 2);
      var predicted = mapRows(j.predicted_rows, '系统预测（未写入云端）', 3);
      var days = (j.days || []).map(function (d) {
        return { work_date: d[0], plan_date: d[1], headcount: d[2], status: 1 };
      });
      seedCache = { rows: rows, predicted: predicted, days: days, meta: j.meta || {} };
      return seedCache;
    }).catch(function () { return null; });
  }
  S.loadSeed = loadSeed;

  /**
   * 载入排班数据。
   * @param {boolean} force 忽略缓存强制重读
   * @returns {Promise<object>} 当前状态
   */
  S.load = function (force) {
    if (loading && !force) return loading;
    loading = (async function () {
      var st = state;
      st.error = '';
      st.predicted = [];
      if (cloudReady()) {
        try {
          var cloud = await loadCloud();
          st.rows = cloud.rows;
          st.days = cloud.days;
          st.source = 'cloud';
          st.cloudReady = true;
          st.loadedAt = new Date().toISOString();
          notify();
          return st;
        } catch (e) {
          st.error = '云端排班读取失败：' + ((e && e.message) || e) + '；已回退本地数据';
        }
      }
      var local = localRows();
      st.rows = local.rows;
      st.days = local.days;
      st.source = 'local';
      st.cloudReady = cloudReady();
      if (!local.rows.length) {
        var seed = await loadSeed();
        if (seed && seed.rows.length) {
          st.rows = seed.rows;
          st.days = seed.days;
          st.source = 'seed';
          st.seedMeta = seed.meta;
          /* 预测区段：与真实排班分离，仅供「明日排班」参考展示，不写入云端 */
          st.predicted = seed.predicted || [];
        }
      }
      st.loadedAt = new Date().toISOString();
      notify();
      return st;
    })();
    return loading;
  };

  S.invalidate = function () { loading = null; return S.load(true); };

  /* ---------------- 查询接口 ---------------- */
  /** 指定日期的排班行：真实排班优先，缺失时回落到预测行 */
  S.rowsByDate = function (date) {
    var d = dstr(date);
    var real = state.rows.filter(function (r) { return r.work_date === d; });
    if (real.length) return real;
    return (state.predicted || []).filter(function (r) { return r.work_date === d; });
  };
  /** 仅真实排班行（不含预测） */
  S.realRowsByDate = function (date) {
    var d = dstr(date);
    return state.rows.filter(function (r) { return r.work_date === d; });
  };
  /** 该日期是否为系统预测排班（无真实排班、仅有预测行） */
  S.isPredictedDate = function (date) {
    var d = dstr(date);
    return !S.realRowsByDate(d).length
      && (state.predicted || []).some(function (r) { return r.work_date === d; });
  };
  S.dates = function () {
    var seen = {}, out = [];
    state.rows.forEach(function (r) { if (r.work_date && !seen[r.work_date]) { seen[r.work_date] = 1; out.push(r.work_date); } });
    (state.predicted || []).forEach(function (r) { if (r.work_date && !seen[r.work_date]) { seen[r.work_date] = 1; out.push(r.work_date); } });
    state.days.forEach(function (d) { if (d.work_date && !seen[d.work_date]) { seen[d.work_date] = 1; out.push(d.work_date); } });
    return out.sort();
  };
  S.dateRange = function () {
    var ds = S.dates();
    return ds.length ? { start: ds[0], end: ds[ds.length - 1] } : { start: null, end: null };
  };
  S.latestDate = function () {
    /* 只取真实排班的最新日（预测日不计入） */
    var ds = [];
    state.rows.forEach(function (r) { if (r.work_date) ds.push(r.work_date); });
    ds = ds.sort();
    return ds.length ? ds[ds.length - 1] : null;
  };
  S.dayBatch = function (date) {
    var d = dstr(date);
    return state.days.find(function (x) { return x.work_date === d; }) || null;
  };
  /** 某日汇总：在岗 / 休息 / 各厅 / 各班次 */
  S.summary = function (date) {
    var rows = S.rowsByDate(date);
    var byHall = {}, byShift = {}, onDuty = 0, rest = 0, pending = 0;
    rows.forEach(function (r) {
      if (r.attendance_status === 1) { onDuty++; byShift[r.shift_code] = (byShift[r.shift_code] || 0) + 1; }
      else { rest++; byShift[r.shift_code] = (byShift[r.shift_code] || 0) + 1; }
      if (r.submit_status === 1) pending++;
      var key = r.hall_name || r.hall_code || '未指定';
      byHall[key] = byHall[key] || { hall_code: r.hall_code, hall_name: r.hall_name, onDuty: 0, rest: 0, people: [] };
      if (r.attendance_status === 1) byHall[key].onDuty++; else byHall[key].rest++;
      byHall[key].people.push(r);
    });
    return { date: dstr(date), total: rows.length, onDuty: onDuty, rest: rest, pending: pending, byHall: byHall, byShift: byShift, rows: rows };
  };
  /** 某人最近排班（按日期倒序） */
  S.person = function (name, limit) {
    var n = String(name || '').trim();
    var rows = state.rows.filter(function (r) { return r.person_name === n; });
    rows.sort(function (a, b) { return a.work_date < b.work_date ? 1 : a.work_date > b.work_date ? -1 : 0; });
    return limit ? rows.slice(0, limit) : rows;
  };
  /** 日期区间内的排班行 */
  S.range = function (from, to) {
    var f = dstr(from), t = dstr(to);
    return state.rows.filter(function (r) { return (!f || r.work_date >= f) && (!t || r.work_date <= t); });
  };
  /** 数据来源标签 */
  S.sourceLabel = function () {
    if (state.source === 'cloud') return '云端数据库 hall_schedules（实时）';
    if (state.source === 'seed') {
      var w = state.seedMeta && state.seedMeta.window ? state.seedMeta.window.join(' ~ ') : '';
      var pc = (state.predicted || []).length;
      return '内置源表排班快照' + (w ? '（' + w + '）' : '')
        + (pc ? '｜含 ' + pc + ' 条系统预测（仅参考，未入库）' : '');
    }
    if (state.error) return '本地数据（' + state.error + '）';
    return '本地浏览器数据（未登录云端）';
  };
  S.retentionStart = function () { return addDaysISO(todayISO(), -(PAST_DAYS - 1)); };
  S.today = todayISO;
  S.tomorrow = function () { return addDaysISO(todayISO(), 1); };
  S.addDays = addDaysISO;

  /* ---------------- 展示辅助 ---------------- */
  S.halls = HALLS;
  S.shifts = SHIFTS;
  S.statusLabel = function (v) { return STATUS[num(v)] || '—'; };
  S.sourceName = function (v) { return SOURCE[num(v)] || '—'; };
  S.hallByText = hallByText;
  S.hallName = function (code) {
    var h = hallByText(code);
    return h ? h.hall_name : (code || '—');
  };
  S.esc = esc;
  S.num = num;

  /* ---------------- 变更订阅 ---------------- */
  S.on = function (cb) {
    if (typeof cb === 'function') listeners.push(cb);
    return function () { var i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); };
  };
  function notify() {
    listeners.slice().forEach(function (cb) { try { cb(state); } catch (e) { /* 单个订阅者异常不影响其他 */ } });
  }
  S.notify = notify;

  /* 首屏：立即载入一次（门户脚本已在本脚本之前加载） */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { S.load(); });
  } else {
    S.load();
  }
})();
