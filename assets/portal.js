/* ===== 数据库访问入口：优先走后端 API（window.GZXA_API），无后端时直连云 SDK ===== */
var DBFROM = (function () {
  function from(table) {
    var A = (typeof window !== 'undefined') ? window.GZXA_API : null;
    return (A && typeof A.from === 'function') ? A.from(table) : cloud.database.from(table);
  }
  return from;
})();

/* =============================================================================
 * 广州新奥营业厅 · 用户端 / 管理端扩展脚本
 * 独立 IIFE + 独立命名空间，不修改任何既有变量与计算逻辑。
 * 云端表尚未部署时自动降级为 localStorage，页面原有功能完全不受影响。
 * =========================================================================== */
(function () {
  'use strict';
  if (window.GZXA_PORTAL) return;
  var G = window.GZXA_PORTAL = {};

  var PF = (typeof PERF_FIELDS !== 'undefined' && PERF_FIELDS.length)
    ? PERF_FIELDS.map(function (x) { return { k: x[0], l: x[1] }; })
    : [['insurance', '保险'], ['self_valve', '自闭阀'], ['ai_valve', 'AI安全阀'], ['gas_alarm', '燃气报警器'],
       ['buried_pipe', '管道暗埋'], ['bluetooth_card', '蓝牙卡'], ['eco_midea', '生态美的'],
       ['insulation_head', '绝缘头'], ['geruite', '格瑞泰'], ['e_guard', 'E安卫士'], ['eco_opai', '生态欧派']]
        .map(function (x) { return { k: x[0], l: x[1] }; });
  var RAW_D = (typeof RAW !== 'undefined') ? RAW : { people: [], targets: {}, meta: { end: '2026-12-08' } };
  var FDATA = (typeof F !== 'undefined') ? F : { overall: [], monthly: [] };
  var LS = 'gzxa_portal_state_v1';
  /* 营业厅映射：hall_code <-> hall_name <-> 个人每日表第 65 列「当班营业厅」原始值 */
  var COLUMN65_HEADER = '当班营业厅';
  var HALLS = [
    { hall_code: 'SGL', hall_name: '曙光路', column65_value: '曙光路', aliases: ['曙光路营业厅'], target_amount: 30000 },
    { hall_code: 'SL', hall_name: '狮岭', column65_value: '狮岭', aliases: ['狮岭营业厅'], target_amount: 15000 },
    { hall_code: 'FHN', hall_name: '凤凰南', column65_value: '凤凰南', aliases: ['凤凰营业厅', '凤凰南路营业厅'], target_amount: 17000 }
  ];
  var PAST_DAYS = 62;
  var CLOUD_TABLES = ['hall_employees', 'hall_user_profiles', 'hall_halls', 'hall_schedules',
                      'hall_schedule_days', 'hall_perf_submissions', 'hall_target_submissions',
                      'hall_operation_logs'];
  var cloudTablesReady = false;
  var STATUS = { 0: '草稿', 1: '待审核', 2: '已通过', 3: '已驳回' };
  var TABS = {
    user: [{ k: 'dashboard', t: '我的看板' }, { k: 'submit', t: '业绩提交' }, { k: 'status', t: '提交状态' }, { k: 'schedule', t: '我的排班' }],
    admin: [{ k: 'overview', t: '数据总览' }, { k: 'schedule', t: '全员排班' }, { k: 'perf', t: '业绩管理' }, { k: 'target', t: '指标管理' }, { k: 'ops', t: '关键操作' }]
  };
  var ST = load();
  var UI = { portal: null, tab: 'dashboard', editingId: null, msg: null };

  function load() {
    var d = { submissions: [], schedules: [], scheduleDays: [], targets: [], employees: [], logs: [], profiles: {},
             settings: { require_schedule_link: true }, demoUser: null };
    try { var s = JSON.parse(localStorage.getItem(LS) || '{}'); Object.keys(d).forEach(function (k) { if (s[k] != null) d[k] = s[k]; }); } catch (e) {}
    if (!d.employees.length) d.employees = RAW_D.people.map(function (p, i) {
      return { employee_id: i + 1, employee_no: 'GZXA' + String(i + 1).padStart(4, '0'), person_name: p.name, side: p.side, default_hall_code: 'FHN', status: 1 };
    });
    return d;
  }
  function persist() { try { localStorage.setItem(LS, JSON.stringify(ST)); } catch (e) {} }
  function h(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return (Number(n) || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function num(n) { return Number(n) || 0; }
  function p2(n) { return String(n).padStart(2, '0'); }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function addDaysISO(iso, diff) { var d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + diff);
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function tomorrowISO() { return addDaysISO(todayISO(), 1); }
  function retentionStart() { return addDaysISO(todayISO(), -(PAST_DAYS - 1)); }
  function hallByText(v) {
    var x = String(v == null ? '' : v).trim();
    if (!x) return null;
    return HALLS.find(function (a) {
      return a.hall_code === x || a.hall_name === x || a.column65_value === x
        || (a.aliases || []).indexOf(x) >= 0
        || x.indexOf(a.hall_name) >= 0 || x.indexOf(a.hall_code) >= 0;
    }) || null;
  }
  function pruneSchedules() {
    var cut = retentionStart();
    var before = ST.schedules.length, daysBefore = (ST.scheduleDays || []).length;
    ST.schedules = ST.schedules.filter(function (r) { return String(r.work_date) >= cut; });
    ST.scheduleDays = (ST.scheduleDays || []).filter(function (d) { return String(d.work_date) >= cut; });
    var removed = before - ST.schedules.length;
    if (removed || daysBefore !== ST.scheduleDays.length) {
      try { localStorage.setItem('gxp_last_prune', JSON.stringify({ at: new Date().toISOString(), cutoff: cut, rows: removed })); } catch (e) {}
    }
    return removed;
  }
  function isCloud() { return !!(typeof cloud !== 'undefined' && cloud && typeof session !== 'undefined' && session && session.user); }
  function useCloud() { return isCloud() && cloudTablesReady; }
  /* 只有 8 张等价表全部可查询时才切换云端，否则前端保持本地模式 */
  async function probeCloudTables() {
    if (!isCloud()) { cloudTablesReady = false; return false; }
    try {
      for (var i = 0; i < CLOUD_TABLES.length; i++) {
        var r = await DBFROM(CLOUD_TABLES[i]).select('id').limit(1);
        if (r && r.error) throw new Error(CLOUD_TABLES[i]);
      }
      cloudTablesReady = true;
    } catch (e) { cloudTablesReady = false; }
    return cloudTablesReady;
  }
  function me() {
    if (isCloud()) {
      return { user_id: session.user.id, person_name: (session.user.name || ''), role: (typeof isAdmin !== 'undefined' && isAdmin) ? 2 : 1, cloud: true };
    }
    return ST.demoUser || null;
  }
  function isMgr() { var u = me(); return !!(u && (u.role === 2 || (typeof isAdmin !== 'undefined' && isAdmin))); }
  function setMsg(t, kind) { UI.msg = t ? { t: t, k: kind || 'info' } : null; paintMsg(); }
  function paintMsg() {
    var el = document.getElementById('gxpMsg'); if (!el) return;
    el.className = 'gxp-msg' + (UI.msg ? ' on ' + UI.msg.k : '');
    el.innerHTML = UI.msg ? h(UI.msg.t) : '';
  }
  function log(action, type, id, detail) {
    var u = me();
    ST.logs.unshift({ id: 'L' + Date.now(), operator_user_id: u ? u.user_id : 'anonymous', operator_name: u ? u.person_name : '',
      action_code: action, target_type: type, target_id: id, detail: detail || {}, created_at: new Date().toISOString() });
    if (useCloud()) DBFROM('hall_operation_logs').insert([{ operator_user_id: u ? u.user_id : 'anonymous',
      operator_name: u ? u.person_name : '', action_code: action, target_type: type, target_id: typeof id === 'number' ? id : null,
      detail: detail || {} }]).catch(function () {});
    persist();
  }

  /* ---------- 云端同步：表未部署时静默降级到本地 ---------- */
  async function syncCloud() {
    if (!isCloud()) return;
    var ready = await probeCloudTables();
    if (!ready) { pruneSchedules(); persist(); return; }
    try {
      var cols = PF.map(function (f) { return f.k; }).join(',');
      var r = await DBFROM('hall_perf_submissions')
        .select('id,work_date,employee_id,person_name,side,' + cols + ',raw_total,submit_status,submitter_user_id,submitted_at,reviewer_user_id,reviewed_at,review_remark,source')
        .order('work_date', { ascending: false }).limit(1000);
      if (!r.error && Array.isArray(r.data) && r.data.length) ST.submissions = merge(ST.submissions, r.data, true);
      var s = await DBFROM('hall_schedules')
        .select('id,work_date,employee_id,person_name,side,hall_code,hall_name,shift_code,attendance_status,submit_status,submitter_user_id,reviewer_user_id,reviewed_at,source,remark')
        .order('work_date', { ascending: false }).limit(1000);
      if (!s.error && Array.isArray(s.data) && s.data.length) ST.schedules = merge(ST.schedules, s.data, true);
      var t = await DBFROM('hall_monthly_target').select('id,person_name,year,month,target').limit(1000);
      if (!t.error && Array.isArray(t.data) && t.data.length) ST.targets = merge(ST.targets, t.data, true);
      var e = await DBFROM('hall_employees').select('id,employee_no,person_name,side,default_hall_code,status').limit(500);
      if (!e.error && Array.isArray(e.data) && e.data.length) {
        ST.employees = e.data.map(function (x) {
          return { employee_id: num(x.id), employee_no: x.employee_no || '', person_name: x.person_name || '',
            side: x.side || '', default_hall_code: x.default_hall_code || 'FHN', status: num(x.status) || 1 };
        });
      }
      var e = await DBFROM('hall_employees').select('id,employee_no,person_name,side,default_hall_code,status').limit(500);
      if (!e.error && Array.isArray(e.data) && e.data.length) {
        ST.employees = e.data.map(function (x) {
          return { employee_id: num(x.id), employee_no: x.employee_no || '', person_name: x.person_name || '',
            side: x.side || '', default_hall_code: x.default_hall_code || 'FHN', status: num(x.status) || 1 };
        });
      }
      var p = await DBFROM('hall_user_profiles').select('user_id,employee_id,role,status').eq('user_id', session.user.id).maybeSingle();
      if (!p.error && p.data && p.data.role === 2) ST.demoUser = null;
      persist();
      notifySchedule();
      notifySchedule();
    } catch (e) { /* 云端表未创建 / 无权限：保持本地数据，不影响看板 */ }
  }
  function merge(localArr, remoteArr, remoteWins) {
    var map = {};
    localArr.forEach(function (r) { map[String(r.id)] = r; });
    remoteArr.forEach(function (r) {
      var key = String(r.id);
      if (remoteWins || !map[key]) map[key] = Object.assign({}, map[key] || {}, r);
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  /* ---------- 排班云端写入：确保前端与后端 hall_schedules 保持一致 ---------- */
  function schedulePayload(r) {
    var u = me() || {};
    return {
      work_date: r.work_date, plan_date: r.plan_date || todayISO(),
      employee_id: num(r.employee_id) || 0, person_name: r.person_name, side: r.side || '',
      hall_code: r.hall_code, hall_name: r.hall_name, column65_value: r.column65_value || '',
      shift_code: r.shift_code, attendance_status: num(r.attendance_status),
      submit_status: num(r.submit_status), source: num(r.source) || 1,
      submitter_user_id: r.submitter_user_id || u.user_id || '',
      reviewer_user_id: r.reviewer_user_id || '', reviewed_at: r.reviewed_at || null,
      remark: r.remark || '', updated_by: u.user_id || ''
    };
  }
  async function cloudWriteSchedule(r, mode) {
    if (!useCloud()) return { ok: false, skipped: true, reason: '本地模式（云端未就绪）' };
    try {
      if (mode === 'delete') {
        var dr = await DBFROM('hall_schedules').delete().eq('id', num(r.id));
        if (dr && dr.error) throw new Error(dr.error.message || '删除失败');
        return { ok: true };
      }
      var payload = schedulePayload(r);
      if (mode === 'update') {
        var ur = await DBFROM('hall_schedules').update(payload).eq('id', num(r.id));
        if (ur && ur.error) throw new Error(ur.error.message || '更新失败');
        return { ok: true, id: num(r.id) };
      }
      var ir = await DBFROM('hall_schedules').insert([payload]);
      if (ir && ir.error) throw new Error(ir.error.message || '写入失败');
      var rid = ir && ir.data && ir.data[0] ? ir.data[0].id : null;
      if (rid) r.id = rid;
      return { ok: true, id: rid || null };
    } catch (e) { return { ok: false, reason: (e && e.message) || String(e) }; }
  }
  async function cloudWriteScheduleBatch(rows) {
    if (!useCloud()) return { ok: false, skipped: true, reason: '本地模式（云端未就绪）' };
    try {
      var payload = rows.map(schedulePayload);
      var ir = await DBFROM('hall_schedules').insert(payload);
      if (ir && ir.error) throw new Error(ir.error.message || '批量写入失败');
      return { ok: true, count: payload.length };
    } catch (e) { return { ok: false, reason: (e && e.message) || String(e) }; }
  }
  async function cloudWriteDay(day) {
    if (!useCloud()) return { ok: false, skipped: true, reason: '本地模式（云端未就绪）' };
    try {
      var r = await DBFROM('hall_schedule_days').upsert([{
        work_date: day.work_date, plan_date: day.plan_date || todayISO(),
        headcount: num(day.headcount), generated_by: day.generated_by || (me() || {}).user_id || '', status: 1
      }], { onConflict: 'work_date' });
      if (r && r.error) throw new Error(r.error.message || '写入失败');
      return { ok: true };
    } catch (e) { return { ok: false, reason: (e && e.message) || String(e) }; }
  }
  /* 管理员：把内置源表排班快照写入云端 hall_schedules / hall_schedule_days */
  function addDaysISO2(iso, n) {
    var d = new Date(String(iso) + 'T00:00:00'); d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }
  async function importSeedToCloud() {
    if (!useCloud()) { setMsg('云端等价表未就绪：请先登录并点「检测云端等价表」。', 'err'); return; }
    setMsg('正在读取内置源表排班快照…', 'info');
    var seed = null;
    try {
      var res0 = await fetch('assets/schedule_seed.json');
      seed = res0 && res0.ok ? await res0.json() : null;
    } catch (e) { seed = null; }
    if (!seed || !seed.rows || !seed.rows.length) { setMsg('未找到内置排班快照（assets/schedule_seed.json）。', 'err'); return; }
    var people = seed.people || [];
    /* ⚠️ 只回灌**真实排班**（seed.rows）；系统预测在 seed.predicted_rows，
       明确排除在云端 hall_schedules 之外（用户裁定：明日排班只是预测，不入真实排班） */
    var predictCount = (seed.predicted_rows || []).length;
    var predDays = (seed.meta && seed.meta.predicted_days) || {};
    var seedRows = seed.rows.filter(function (r) { return !predDays[r[0]]; });
    setMsg('正在写入云端（' + seedRows.length + ' 条真实排班' +
      (predictCount ? '；已排除 ' + predictCount + ' 条系统预测' : '') + '）…', 'info');
    var ok = 0, fail = 0, firstErr = '';
    var CH = 200;
    for (var i = 0; i < seedRows.length; i += CH) {
      var chunk = seedRows.slice(i, i + CH).map(function (r) {
        var p = people[r[1]] || {};
        var hallCode = r[2] || '', hallName = r[3] || '';
        return {
          work_date: r[0], plan_date: addDaysISO2(r[0], -1),
          employee_id: num(p[3]) || 0, person_name: p[0] || '', side: p[1] || '',
          hall_code: hallCode, hall_name: hallName, column65_value: hallName,
          shift_code: r[4], attendance_status: num(r[5]),
          submit_status: 2, source: 2, submitter_user_id: (me() || {}).user_id || 'source-import',
          reviewer_user_id: (me() || {}).user_id || 'source-import', remark: '源表「排班表」导入'
        };
      });
      var res = await DBFROM('hall_schedules').insert(chunk);
      if (res && res.error) { fail += chunk.length; if (!firstErr) firstErr = (res.error && res.error.message) || '写入失败'; }
      else ok += chunk.length;
    }
    var dOk = 0, dFail = 0;
    if (seed.days && seed.days.length) {
      for (var j = 0; j < seed.days.length; j += CH) {
        var dchunk = seed.days.slice(j, j + CH).map(function (d) {
          return { work_date: d[0], plan_date: d[1] || addDaysISO2(d[0], -1), headcount: num(d[2]),
            generated_by: 'source-import', status: 1 };
        });
        var dres = await DBFROM('hall_schedule_days').insert(dchunk);
        if (dres && dres.error) { dFail += dchunk.length; }
        else dOk += dchunk.length;
      }
    }
    log('schedule.import_source', 'schedule', null, { rows: ok, failed: fail, days: dOk, days_failed: dFail });
    notifySchedule();
    setMsg('源表排班导入完成：明细 ' + ok + ' 条成功 / ' + fail + ' 条失败，批次 ' + dOk + ' 天成功 / ' + dFail + ' 天失败。'
      + (firstErr ? ' 首个错误：' + firstErr : ''), fail ? 'info' : 'ok');
    render();
  }
  function notifySchedule() {
    if (window.GZXA_SCHEDULE && typeof window.GZXA_SCHEDULE.notify === 'function') {
      try { window.GZXA_SCHEDULE.notify(); } catch (e) { /* 排班页未挂载时忽略 */ }
    }
  }

  /* ---------- 弹窗导航 ---------- */
  function build() {
    var fab = document.createElement('button');
    fab.className = 'gxp-fab'; fab.id = 'gxpFab'; fab.type = 'button'; fab.textContent = '👥 用户端 / 管理端';
    fab.setAttribute('aria-label', '打开用户端与管理员端导航');
    document.body.appendChild(fab);

    var mask = document.createElement('div'); mask.className = 'gxp-mask'; mask.id = 'gxpMask';
    mask.innerHTML =
      '<div class="gxp-nav" role="dialog" aria-modal="true" aria-label="端口导航">' +
        '<div class="gxp-nav-head"><button class="gxp-x" id="gxpCloseNav" aria-label="关闭">×</button>' +
          '<h2>选择工作台</h2><p>原看板功能保持不变 · 双端数据独立存储与审计</p></div>' +
        '<div class="gxp-nav-body">' +
          '<div class="gxp-card" data-portal="user" tabindex="0" role="button"><div class="ic">👤</div>' +
            '<h3>用户端 · 员工工作台</h3><p>我的看板 / 数据提交 / 状态查看 / 我的排班<br>仅可操作本人数据，提交后进入审核流程</p></div>' +
          '<div class="gxp-card admin" data-portal="admin" tabindex="0" role="button"><div class="ic">🛠</div>' +
            '<h3>管理员端 · 营业厅工作台</h3><p>全员排班 / 业绩与指标维护 / 审核 / 角色与审计<br>需管理员角色，关键操作全程留痕</p>' +
            '<span class="lock" id="gxpLock" style="display:none">需管理员权限</span></div>' +
          '<div class="gxp-nav-foot">未登录时可浏览两端界面；提交与管理操作需要 WorkBuddy 登录或选择本地体验身份</div>' +
        '</div></div>';
    document.body.appendChild(mask);

    var shell = document.createElement('div'); shell.className = 'gxp-shell'; shell.id = 'gxpShell';
    shell.innerHTML =
      '<div class="gxp-top"><span class="tt" id="gxpTitle"></span><span class="badge" id="gxpIdentity"></span>' +
        '<span class="sp"></span><button id="gxpProbe">检测云端等价表</button><button id="gxpLogin">WorkBuddy 登录</button>' +
        '<button id="gxpDemo">切换体验身份</button><button id="gxpSwitch">切换端口</button>' +
        '<button class="pri" id="gxpCloseShell">返回看板</button></div>' +
      '<div class="gxp-body"><aside class="gxp-side" id="gxpSide"></aside>' +
        '<main class="gxp-main"><div class="gxp-main-inner"><div id="gxpMsg" class="gxp-msg"></div><div id="gxpContent"></div></div></main></div>';
    document.body.appendChild(shell);

    function openNav() { mask.classList.add('on'); document.getElementById('gxpLock').style.display = isMgr() ? 'none' : ''; }
    function closeNav() { mask.classList.remove('on'); }
    fab.onclick = openNav;
    var h1 = document.getElementById('gxpEntryHero'), h2 = document.getElementById('gxpEntryNav');
    if (h1) h1.onclick = openNav;
    if (h2) h2.onclick = openNav;
    document.getElementById('gxpCloseNav').onclick = closeNav;
    mask.onclick = function (e) { if (e.target === mask) closeNav(); };
    mask.querySelectorAll('[data-portal]').forEach(function (c) {
      function go() { closeNav(); enter(c.dataset.portal); }
      c.onclick = go;
      c.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeNav(); if (shell.classList.contains('on')) leave(); }
    });
    document.getElementById('gxpCloseShell').onclick = leave;
    document.getElementById('gxpSwitch').onclick = function () { leave(); openNav(); };
    document.getElementById('gxpLogin').onclick = function () { if (typeof cloudLogin === 'function') cloudLogin(); else setMsg('登录组件未加载，可先选择本地体验身份。', 'err'); };
    document.getElementById('gxpProbe').onclick = function () {
      probeCloudTables().then(function (ok) {
        setMsg(ok ? '云端等价表已就绪，可切换云端模式。' : '云端等价表未全部就绪：保持本地模式，数据不会写入云端。', ok ? 'ok' : 'info');
        if (ok) syncCloud().then(render);
      });
    };
    document.getElementById('gxpDemo').onclick = pickDemo;
  }

  function pickDemo() {
    var names = RAW_D.people.map(function (p) { return p.name; });
    var cur = me(); var def = cur && cur.person_name ? cur.person_name : names[0];
    var role = window.prompt('输入体验身份姓名（可直接回车使用 ' + def + '）：', def);
    if (role == null) return;
    role = role.trim() || def;
    var adm = window.confirm('是否以管理员身份体验？取消则为普通用户身份。');
    ST.demoUser = { user_id: 'demo_' + role, person_name: role, role: adm ? 2 : 1, cloud: false };
    persist(); setMsg('已切换体验身份：' + role + '（' + (adm ? '管理员' : '用户') + '）', 'ok'); render();
  }

  function enter(portal) {
    UI.portal = portal;
    UI.tab = portal === 'user' ? 'dashboard' : 'overview';
    UI.editingId = null; UI.msg = null;
    document.getElementById('gxpShell').classList.add('on');
    document.getElementById('gxpTitle').textContent = portal === 'user' ? '用户端 · 员工工作台' : '管理员端 · 营业厅工作台';
    renderSide(); paintMsg(); render();
    pruneSchedules();
    syncCloud().then(function () { if (UI.portal === portal) { render(); setMsg(useCloud() ? '云端等价表已就绪，数据已同步。' : '本地模式：云端等价表未就绪，数据仅存浏览器，不切换云端。', 'info'); } });
  }
  function leave() { document.getElementById('gxpShell').classList.remove('on'); }
  function renderSide() {
    var side = document.getElementById('gxpSide');
    side.innerHTML = '<div class="grp">' + (UI.portal === 'user' ? '员工视角' : '管理视角') + '</div>' +
      TABS[UI.portal].map(function (t) { return '<button data-tab="' + t.k + '" class="' + (UI.tab === t.k ? 'on' : '') + '">' + t.t + '</button>'; }).join('') +
      '<div class="grp">账户</div><button id="gxpSideIdentity">' + (me() ? h(me().person_name || me().user_id) + ' · ' + (me().role === 2 ? '管理员' : '用户') : '未登录') + '</button>';
    side.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { UI.tab = b.dataset.tab; UI.editingId = null; renderSide(); render(); }; });
    var idb = document.getElementById('gxpSideIdentity'); if (idb) idb.onclick = pickDemo;
  }
  function render() {
    var el = document.getElementById('gxpContent'); if (!el) return;
    var u = me();
    document.getElementById('gxpIdentity').textContent = u ? (u.person_name || u.user_id) + ' · ' + (u.role === 2 ? '管理员' : '用户') : '未登录 · 只读预览';
    var bi = window.GZXA_PORTAL && window.GZXA_PORTAL.bindInfo;
    if (bi) {
      var biTxt = bi.bound ? ('账号已绑定管理员锚点：' + (bi.account_key || '—')) : '尚未绑定管理员账号锚点（需管理员在 hall_admin_accounts 登记账号后重登）';
      document.getElementById('gxpIdentity').textContent += ' · ' + biTxt;
    }
    if (UI.portal === 'admin' && !isMgr()) { el.innerHTML = gate('管理员端仅对 role=2 的管理员开放。当前为只读预览，可点击「切换体验身份」或登录管理员账号。'); return; }
    var fn = UI.portal === 'user' ? userView : adminView;
    el.innerHTML = fn(UI.tab);
    bind();
  }
  function gate(t) { return '<div class="gxp-panel"><div class="gxp-h"><h2>权限提示</h2></div><div class="gxp-note">' + h(t) + '</div></div>'; }

  /* ---------- 校验：与 OpenAPI / DDL 规则一致 ---------- */
  function validatePerf(p) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.work_date)) return '日期格式必须为 YYYY-MM-DD';
    if (p.work_date < '2026-01-01' || p.work_date > '2026-12-31') return '日期需落在 2026-01-01 至 2026-12-31 业务期内';
    var sum = 0;
    for (var i = 0; i < PF.length; i++) {
      var f = PF[i], v = num(p[f.k]);
      if (!isFinite(v) || v < 0) return f.l + ' 必须为非负数字';
      if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return f.l + ' 最多保留两位小数';
      if (v > 1000000) return f.l + ' 单项不得超过 1,000,000.00';
      sum += v;
    }
    p.raw_total = Math.round(sum * 100) / 100;
    return null;
  }

  /* ---------- 用户端 ---------- */
  function userView(tab) {
    var u = me();
    if (tab === 'dashboard') return userDashboard(u);
    if (!u) return gate('请先登录或点击「切换体验身份」后再使用本功能。');
    if (tab === 'submit') return userSubmitForm(u);
    if (tab === 'status') return userStatus(u);
    if (tab === 'schedule') return userSchedule(u);
    return '';
  }
  function userDashboard(u) {
    var nm = (u && u.person_name) || (RAW_D.people[0] && RAW_D.people[0].name) || '';
    var p = RAW_D.people.find(function (x) { return x.name === nm; });
    var total = p ? p.days.reduce(function (s, d) { return s + d.v.reduce(function (a, b) { return a + num(b); }, 0); }, 0) : 0;
    var ranked = FDATA.overall.slice().sort(function (a, b) { return num(b.F) - num(a.F); });
    var fr = ranked.find(function (x) { return x.name === nm; }) || {};
    var rank = ranked.findIndex(function (x) { return x.name === nm; }) + 1;
    var tg = RAW_D.targets[nm] || {};
    var target = Object.keys(tg).reduce(function (s, k) { return s + num(tg[k]); }, 0);
    var mine = ST.submissions.filter(function (r) { return r.person_name === nm; });
    var pend = mine.filter(function (r) { return num(r.submit_status) === 1; }).length;
    var items = PF.map(function (f, i) {
      var v = p ? p.days.reduce(function (s, d) { return s + num(d.v[i]); }, 0) : 0;
      return { l: f.l, v: v };
    }).sort(function (a, b) { return b.v - a.v; });
    var max = Math.max.apply(null, items.map(function (x) { return x.v; }).concat([1]));
    return '<div class="gxp-h"><h2>我的看板</h2><span class="sub">' + h(nm) + ' · 数据只读复用现有看板口径（F 分为人日归属公平分）</span></div>' +
      '<div class="gxp-kpis">' +
        kpi('期间总业绩', '¥' + money(total), '全部日期口径 · 与看板一致') +
        kpi('年度指标', '¥' + money(target), '12 个月指标合计') +
        kpi('指标完成率', (target ? (total / target * 100).toFixed(1) : '—') + '%', '总业绩 ÷ 年度指标') +
        kpi('F 分', fr.F ? num(fr.F).toFixed(2) : '—', fr.F ? '同侪第 ' + rank + ' 名 / ' + ranked.length + ' 人' : '暂无结果') +
        kpi('有效出勤', fr.days || '—', '人日归属口径') +
        kpi('待审核提交', pend, '本人提交记录') +
      '</div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2>我的十一项业绩构成</h2><span class="sub">按期间累计降序</span></div>' +
        items.map(function (x) { return '<div style="margin-bottom:9px"><div style="display:flex;justify-content:space-between;font-size:12px"><span>' + h(x.l) + '</span><b>¥' + money(x.v) + '</b></div><div class="gxp-bar"><i style="width:' + (x.v / max * 100).toFixed(1) + '%"></i></div></div>'; }).join('') +
      '</div>' + note('本页所有数值均来自现有看板内嵌快照或云端已生效业绩；提交中的业绩在管理员审核通过后才会计入看板。');
  }
  function kpi(l, v, s) { return '<div class="gxp-kpi"><div class="l">' + h(l) + '</div><div class="v">' + v + '</div><div class="s">' + h(s) + '</div></div>'; }
  function note(t) { return '<div class="gxp-note">' + h(t) + '</div>'; }

  function userSubmitForm(u) {
    var editing = UI.editingId ? ST.submissions.find(function (r) { return String(r.id) === String(UI.editingId); }) : null;
    if (editing && num(editing.submit_status) === 2) { UI.editingId = null; editing = null; }
    var row = editing || {};
    var defDate = row.work_date || RAW_D.meta.end || '2026-12-08';
    var names = RAW_D.people.map(function (p) { return '<option value="' + h(p.name) + '"' + (p.name === (row.person_name || u.person_name) ? ' selected' : '') + '>' + h(p.name) + ' · ' + h(p.side) + '</option>'; }).join('');
    return '<div class="gxp-h"><h2>' + (editing ? '编辑业绩提交' : '每日业绩提交') + '</h2><span class="sub">11 项字段与看板 / 数据库同名；同人同日唯一，审核通过前不影响看板</span></div>' +
      '<div class="gxp-panel"><div class="gxp-form">' +
        '<label>业绩日期<input type="date" id="gxp_work_date" value="' + h(defDate) + '"></label>' +
        '<label>员工姓名<select id="gxp_person_name">' + names + '</select></label>' +
        PF.map(function (f) { return '<label>' + h(f.l) + '<input type="number" min="0" step="0.01" id="gxp_f_' + f.k + '" value="' + h(row[f.k] != null ? row[f.k] : 0) + '"></label>'; }).join('') +
        '<label>合计（自动计算）<input id="gxp_total" readonly value="' + money(row.raw_total || 0) + '" style="background:#ededed"></label>' +
      '</div><div class="gxp-actions">' +
        '<button class="gxp-btn pri" id="gxpDoSubmit">' + (editing ? '重新提交审核' : '提交审核') + '</button>' +
        '<button class="gxp-btn" id="gxpDoDraft">暂存草稿</button>' +
        (editing ? '<button class="gxp-btn" id="gxpCancelEdit">取消编辑</button>' : '') +
      '</div>' + note('校验规则：日期在 2026 业务期内；各项非负且最多两位小数；合计由服务端重算。排班关联：' +
        ((ST.settings || {}).require_schedule_link ? '当前管理员设置为必须关联当日已通过排班；无排班将拒绝提交。' : '当前管理员设置为不强制关联，可在审核时由管理员补录关联。') +
        ' 排班按「今天排明天」生成，个人每日表第 65 列「' + COLUMN65_HEADER + '」为当班厅口径。') + '</div>';
  }
  function userStatus(u) {
    var nm = u.person_name || '';
    var rows = ST.submissions.filter(function (r) { return !nm || r.person_name === nm; })
      .sort(function (a, b) { return String(b.work_date).localeCompare(String(a.work_date)); });
    return '<div class="gxp-h"><h2>提交状态</h2><span class="sub">' + h(nm) + ' · 草稿 / 待审 / 通过 / 驳回全流程可追踪</span></div>' +
      '<div class="gxp-panel"><div class="gxp-form" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">' +
        '<label>开始日期<input type="date" id="gxpFlFrom"></label><label>结束日期<input type="date" id="gxpFlTo"></label>' +
        '<label>状态<select id="gxpFlStatus"><option value="">全部</option><option value="0">草稿</option><option value="1">待审核</option><option value="2">已通过</option><option value="3">已驳回</option></select></label>' +
      '</div><div style="height:12px"></div>' + tableHTML(
        ['业绩日期', '合计', '状态', '提交时间', '审核意见', '操作'],
        rows.map(function (r) { return [h(r.work_date), '¥' + money(r.raw_total), tag(r.submit_status), h((r.submitted_at || '').replace('T', ' ').slice(0, 16)) || '—', h(r.review_remark || '—'),
          '<button class="gxp-btn sm" data-edit="' + h(r.id) + '"' + (num(r.submit_status) === 2 ? ' disabled' : '') + '>编辑</button> ' +
          (num(r.submit_status) === 1 ? '<button class="gxp-btn sm warn" data-withdraw="' + h(r.id) + '">撤回</button>' : '')]; }),
        '暂无提交记录，请在「业绩提交」中新增。') + '</div>';
  }
  function userSchedule(u) {
    var nm = u.person_name || '';
    var cut = retentionStart();
    var rows = ST.schedules.filter(function (r) { return (!nm || r.person_name === nm) && num(r.submit_status) === 2 && String(r.work_date) >= cut; })
      .sort(function (a, b) { return String(a.work_date).localeCompare(String(b.work_date)); });
    return '<div class="gxp-h"><h2>我的排班</h2><span class="sub">过往 ' + PAST_DAYS + ' 天 + 明日 · 当班厅与第 65 列口径一致</span></div>' +
      '<div class="gxp-panel">' + tableHTML(['日期', '当班营业厅', '班次', '出勤状态', '备注'],
        rows.map(function (r) { return [h(r.work_date), h(r.hall_name || hallName(r.hall_code)), h(r.shift_code), num(r.attendance_status) === 1 ? '出勤' : '休息', h(r.remark || '—')]; }),
        '暂无已通过的排班记录。') + note('排班由管理员统一维护；如对当班厅有异议，请联系营业厅管理员。') + '</div>';
  }

  /* ---------- 管理员端 ---------- */
  function adminView(tab) {
    if (tab === 'overview') {
      var pendP = ST.submissions.filter(function (r) { return num(r.submit_status) === 1; }).length;
      var pendS = ST.schedules.filter(function (r) { return num(r.submit_status) === 1; }).length;
      return '<div class="gxp-h"><h2>数据总览</h2><span class="sub">营业厅全员数据 · 云端状态：' + (useCloud() ? '等价表已就绪' : '本地模式（等价表未就绪）') + '</span></div>' +
        '<div class="gxp-kpis">' + kpi('在职员工', ST.employees.filter(function (e) { return num(e.status) === 1; }).length, '员工主数据') +
          kpi('待审核业绩', pendP, '用户提交 + 管理员代录') + kpi('待审核排班', pendS, '全员排班表') +
          kpi('业绩提交总数', ST.submissions.length, '含草稿 / 已通过') + kpi('已生效指标', ST.targets.length, 'hall_monthly_target') +
          kpi('操作审计', ST.logs.length, '关键操作留痕') + '</div>' +
        '<div class="gxp-panel"><div class="gxp-h"><h2>快捷入口</h2></div><div class="gxp-actions">' +
          '<button class="gxp-btn" data-go="schedule">维护全员排班</button><button class="gxp-btn" data-go="perf">审核业绩提交</button>' +
          '<button class="gxp-btn" data-go="target">维护月度指标</button><button class="gxp-btn" data-go="ops">角色与审计</button></div>' +
          note('审核通过写操作在服务端需使用事务：更新提交状态 → UPSERT hall_daily_perf / hall_monthly_target → 写 hall_change_log 与 hall_operation_logs，任一步失败整体回滚。') + '</div>';
    }
    if (tab === 'schedule') return adminSchedule();
    if (tab === 'perf') return adminPerf();
    if (tab === 'target') return adminTarget();
    if (tab === 'ops') return adminOps();
    return '';
  }
  function hallName(code) { var x = HALLS.find(function (v) { return v.hall_code === code; }); return x ? x.hall_name : code; }
  function tag(s) { s = num(s); return '<span class="gxp-tag s' + s + '">' + (STATUS[s] || '未知') + '</span>'; }
  function tableHTML(head, rows, empty) {
    if (!rows.length) return '<div class="gxp-empty">' + h(empty || '暂无数据') + '</div>';
    return '<div class="gxp-table-wrap"><table class="gxp-table"><thead><tr>' + head.map(function (x) { return '<th>' + h(x) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }

  function adminSchedule() {
    var cut = retentionStart(), tomorrow = tomorrowISO();
    var rows = ST.schedules.filter(function (r) { return String(r.work_date) >= cut; })
      .sort(function (a, b) { return String(b.work_date).localeCompare(String(a.work_date)); });
    var editing = UI.editingScheduleId ? ST.schedules.find(function (r) { return String(r.id) === String(UI.editingScheduleId); }) : null;
    var dayRows = (ST.scheduleDays || []).slice().sort(function (a, b) { return String(b.work_date).localeCompare(String(a.work_date)); });
    var hasTomorrow = ST.schedules.some(function (r) { return r.work_date === tomorrow; });
    var summary = HALLS.map(function (x) {
      var c = rows.filter(function (r) { return r.work_date === tomorrow && r.hall_code === x.hall_code; }).length;
      return x.hall_name + ' ' + c + '人';
    }).join(' · ');
    return '<div class="gxp-h"><h2>全员排班</h2><span class="sub">今天 ' + todayISO() + ' 排明天 ' + tomorrow + ' · 仅显示过往 ' + PAST_DAYS + ' 天 · 每日留存</span></div>' +
      '<div class="gxp-daybar"><b>明日 ' + tomorrow + '</b><span>' + (hasTomorrow ? '已生成' : '未生成') + ' · ' + summary + '</span>' +
        '<button class="gxp-btn sm pri" id="gxpSGen">' + (hasTomorrow ? '重新生成明日' : '生成明日排班') + '</button>' +
        '<button class="gxp-btn sm" id="gxpSImport">导入源表排班到云端</button></div>' +
      '<div class="gxp-note">「导入源表排班到云端」读取站点内置的源工作簿「排班表」快照（日期 / 人员 / 当班营业厅，最近 ' + PAST_DAYS + ' 天），' +
        '以管理员身份写入云端 hall_schedules / hall_schedule_days；写入后「排班看板」页面即显示最新排班，前端与后端一致。</div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">' + (editing ? '修改排班' : '新增明日排班') + '</h2><span class="sub">当班厅口径：第 65 列「' + COLUMN65_HEADER + '」</span></div><div class="gxp-form">' +
        '<label>日期<input type="date" id="gxpSDate" value="' + h(editing ? editing.work_date : tomorrow) + '" min="' + tomorrow + '" max="' + tomorrow + '"' + (editing ? ' readonly' : '') + '></label>' +
        '<label>员工<select id="gxpSEmp">' + ST.employees.map(function (e) { return '<option value="' + h(e.person_name) + '"' + (editing && editing.person_name === e.person_name ? ' selected' : '') + '>' + h(e.person_name) + ' · ' + h(e.side) + '</option>'; }).join('') + '</select></label>' +
        '<label>当班厅<select id="gxpSHall">' + HALLS.map(function (x) { return '<option value="' + x.hall_code + '"' + (editing && editing.hall_code === x.hall_code ? ' selected' : '') + '>' + x.hall_name + '</option>'; }).join('') + '</select></label>' +
        '<label>班次<select id="gxpSShift">' + ['全天', '早班', '晚班', '休息'].map(function (v) { return '<option' + (editing && editing.shift_code === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select></label>' +
        '<label>出勤<select id="gxpSAtt"><option value="1"' + (!editing || num(editing.attendance_status) === 1 ? ' selected' : '') + '>出勤</option><option value="0"' + (editing && num(editing.attendance_status) === 0 ? ' selected' : '') + '>休息</option></select></label>' +
        '<label>提交状态<select id="gxpSStatus"><option value="2"' + (!editing || num(editing.submit_status) === 2 ? ' selected' : '') + '>已通过</option><option value="1"' + (editing && num(editing.submit_status) === 1 ? ' selected' : '') + '>待审核</option></select></label>' +
        '<label>备注<input id="gxpSRemark" maxlength="255" value="' + h(editing ? (editing.remark || '') : '') + '"></label>' +
      '</div><div class="gxp-actions"><button class="gxp-btn pri" id="gxpSAdd">' + (editing ? '保存修改' : '保存排班') + '</button>' +
        (editing ? '<button class="gxp-btn" id="gxpSCancel">取消修改</button>' : '') + '</div></div>' +
      '<details class="gxp-panel"><summary style="cursor:pointer;font-size:13px">批量导入（模板：日期,姓名,当班营业厅,班次,出勤，≤500 行）</summary>' +
        '<div class="gxp-form"><textarea id="gxpSBatch" placeholder="日期,姓名,当班营业厅,班次,出勤\n' + tomorrow + ',卢好意,凤凰南,全天,1"></textarea></div>' +
        '<div class="gxp-actions"><button class="gxp-btn" id="gxpSBatchBtn">批量提交审核</button></div>' +
        '<div class="gxp-note">第三列同时接受厅编码（SGL/SL/FHN）、厅名称或第 65 列原值；仅可导入明天 ' + tomorrow + '。</div></details>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">排班记录</h2><span class="sub">' + rows.length + ' 条 · 留存 ' + dayRows.length + ' 天</span></div>' + tableHTML(
        ['日期', '姓名', '当班厅', '班次', '状态', '操作'],
        rows.slice(0, 200).map(function (r) { return [h(r.work_date), h(r.person_name), h(r.hall_name || hallName(r.hall_code)), h(r.shift_code), tag(r.submit_status),
          (num(r.submit_status) === 1 ? '<button class="gxp-btn sm pri" data-sreview="' + h(r.id) + '">通过</button> <button class="gxp-btn sm warn" data-sreject="' + h(r.id) + '">驳回</button> ' : '') +
          '<button class="gxp-btn sm" data-sedit="' + h(r.id) + '">修改</button> <button class="gxp-btn sm" data-sdel="' + h(r.id) + '">删除</button>']; }), '暂无排班记录') + '</div>';
  }
  function adminPerf() {
    var rows = ST.submissions.slice().sort(function (a, b) { return String(b.work_date).localeCompare(String(a.work_date)); });
    return '<div class="gxp-h"><h2>业绩管理</h2><span class="sub">用户提交与管理员代录统一走审核；通过后同步至看板业绩宽表</span></div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">待审核 / 全部提交</h2><span class="sub">共 ' + rows.length + ' 条</span></div>' + tableHTML(
        ['日期', '姓名', '端', '合计', '状态', '提交人', '审核意见', '操作'],
        rows.slice(0, 300).map(function (r) { return [h(r.work_date), h(r.person_name), h(r.side || ''), '¥' + money(r.raw_total), tag(r.submit_status),
          h(r.submitter_user_id || '—'), h(r.review_remark || '—'),
          (num(r.submit_status) === 1 || num(r.submit_status) === 3 ? '<button class="gxp-btn sm pri" data-prev="' + h(r.id) + '">通过</button> <button class="gxp-btn sm warn" data-prej="' + h(r.id) + '">驳回</button>' : '已锁定')]; }),
        '暂无业绩提交') + '</div>';
  }
  function adminTarget() {
    var rows = ST.targets.slice().sort(function (a, b) { return (num(b.year) - num(a.year)) || (num(b.month) - num(a.month)); });
    var subs = ST.submissions.filter(function (r) { return r._kind === 'target'; });
    return '<div class="gxp-h"><h2>指标管理</h2><span class="sub">月度指标来自 hall_monthly_target；变更需经指标提交审核后同步</span></div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">新增 / 覆盖指标</h2></div><div class="gxp-form">' +
        '<label>姓名<select id="gxpTName">' + ST.employees.map(function (e) { return '<option value="' + h(e.person_name) + '">' + h(e.person_name) + '</option>'; }).join('') + '</select></label>' +
        '<label>年度<input type="number" id="gxpTYear" value="2026"></label><label>月份<input type="number" id="gxpTMonth" min="1" max="12" value="12"></label>' +
        '<label>目标金额<input type="number" id="gxpTTarget" min="0.01" step="0.01"></label>' +
      '</div><div class="gxp-actions"><button class="gxp-btn pri" id="gxpTAdd">保存指标（写提交表待审）</button></div>' +
      note('按设计，指标变更需经 hall_target_submissions 审核后写入 hall_monthly_target；本地模式直接保存并留痕。') + '</div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">月度指标</h2></div>' + tableHTML(['姓名', '年度', '月份', '指标金额', '操作'],
        rows.slice(0, 200).map(function (r) { return [h(r.person_name), h(r.year), h(r.month), '¥' + money(r.target),
          '<button class="gxp-btn sm danger" data-tdel="' + h(r.id) + '">删除</button>']; }), '暂无指标') + '</div>' +
      (subs.length ? '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">指标变更提交</h2></div>' + tableHTML(['姓名', '年月', '目标', '状态', '操作'],
        subs.map(function (r) { return [h(r.person_name), h(r.year) + '-' + h(r.month), '¥' + money(r.target), tag(r.submit_status),
          num(r.submit_status) === 1 ? '<button class="gxp-btn sm pri" data-trev="' + h(r.id) + '">通过</button>' : '—']; }), '') + '</div>' : '');
  }
  function adminOps() {
    var emps = ST.employees.slice();
    return '<div class="gxp-h"><h2>关键操作管理</h2><span class="sub">员工档案 / 角色授权 / 操作审计，全部记录操作人</span></div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">员工档案</h2></div><div class="gxp-form">' +
        '<label>工号<input id="gxpEno" maxlength="32"></label><label>姓名<input id="gxpEname" maxlength="64"></label>' +
        '<label>业务端<select id="gxpESide"><option>营业员端</option><option>导购端</option></select></label>' +
        '<label>默认厅<select id="gxpEHall"><option value="">—</option>' + HALLS.map(function (x) { return '<option value="' + x.hall_code + '">' + x.hall_name + '</option>'; }).join('') + '</select></label>' +
        '<label>手机号<input id="gxpEPhone" maxlength="11"></label>' +
      '</div><div class="gxp-actions"><button class="gxp-btn pri" id="gxpEAdd">新增员工</button></div>' +
      '<div style="height:12px"></div>' + tableHTML(['工号', '姓名', '业务端', '默认厅', '状态', '操作'],
        emps.slice(0, 100).map(function (e) { return [h(e.employee_no), h(e.person_name), h(e.side), h(e.default_hall_code || '—'), num(e.status) === 1 ? '在职' : '离职',
          '<button class="gxp-btn sm" data-eedit="' + h(e.employee_id) + '">改状态</button>']; }), '暂无员工') + '</div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">角色授权</h2><span class="sub">与 hall_admin 白名单双写；不可取消自身管理员角色</span></div><div class="gxp-form">' +
        '<label>登录用户 ID<input id="gxpRUser" placeholder="usr_123"></label><label>角色<select id="gxpRRole"><option value="1">普通用户</option><option value="2">管理员</option></select></label>' +
        '<label>绑定员工<select id="gxpREmp"><option value="">—</option>' + emps.map(function (e) { return '<option value="' + h(e.employee_id) + '">' + h(e.person_name) + '</option>'; }).join('') + '</select></label>' +
      '</div><div class="gxp-actions"><button class="gxp-btn pri" id="gxpRAdd">保存角色（需二次确认）</button></div></div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">排班关联设置</h2><span class="sub">管理员可审核并修改用户提交是否强制关联当日排班</span></div>' +
        '<div class="gxp-form"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="gxpReqLink"' +
        ((ST.settings || {}).require_schedule_link ? ' checked' : '') + '> 用户提交必须关联当日已通过排班</label></div>' +
        '<div class="gxp-actions"><button class="gxp-btn pri" id="gxpReqLinkSave">保存设置</button></div></div>' +
      '<div class="gxp-panel"><div class="gxp-h"><h2 style="font-size:14px">操作审计日志</h2><span class="sub">最近 100 条</span></div>' + tableHTML(['时间', '操作人', '动作码', '对象', '详情'],
        ST.logs.slice(0, 100).map(function (l) { return [h((l.created_at || '').replace('T', ' ').slice(0, 19)), h(l.operator_name || l.operator_user_id), h(l.action_code),
          h(l.target_type || '') + ' ' + h(l.target_id || ''), h(JSON.stringify(l.detail || {}))]; }), '暂无审计记录') + '</div>';
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    var $ = function (id) { return document.getElementById(id); };
    /* 用户提交合计联动 */
    var recalc = function () {
      var sum = PF.reduce(function (s, f) { return s + num(($('gxp_f_' + f.k) || {}).value); }, 0);
      if ($('gxp_total')) $('gxp_total').value = money(Math.round(sum * 100) / 100);
    };
    PF.forEach(function (f) { var el = $('gxp_f_' + f.k); if (el) el.oninput = recalc; });

    function collect() {
      var p = { work_date: ($('gxp_work_date') || {}).value, person_name: ($('gxp_person_name') || {}).value };
      PF.forEach(function (f) { p[f.k] = num(($('gxp_f_' + f.k) || {}).value); });
      return p;
    }
    async function save(status) {
      var u = me(); if (!u) { setMsg('请先登录或选择体验身份。', 'err'); return; }
      var p = collect(), err = validatePerf(p);
      if (err) { setMsg(err, 'err'); return; }
      var emp = ST.employees.find(function (e) { return e.person_name === p.person_name; }) || {};
      var sch = ST.schedules.find(function (x) { return x.person_name === p.person_name && x.work_date === p.work_date && num(x.submit_status) === 2; });
      if (status === 1 && (ST.settings || {}).require_schedule_link && !sch) {
        setMsg('该员工当日没有已通过的排班，无法提交；请联系管理员维护排班或调整「排班关联」设置。', 'err'); return;
      }
      var row = {
        work_date: p.work_date, employee_id: num(emp.employee_id) || 0, person_name: p.person_name, side: emp.side || '',
        submit_status: status, submitter_user_id: u.user_id, source: 1, raw_total: p.raw_total,
        submitted_at: status === 1 ? new Date().toISOString() : null,
        schedule_id: sch ? sch.id : null, hall_code: sch ? sch.hall_code : null, hall_name: sch ? sch.hall_name : null,
        schedule_link_status: sch ? 1 : 0
      };
      PF.forEach(function (f) { row[f.k] = p[f.k]; });
      var editing = UI.editingId ? ST.submissions.find(function (r) { return String(r.id) === String(UI.editingId); }) : null;
      var ok = true;
      if (useCloud()) {
        try {
          var payload = Object.assign({}, row); delete payload.id;
          var rr = editing ? await DBFROM('hall_perf_submissions').update(payload).eq('id', editing.id)
                           : await DBFROM('hall_perf_submissions').insert([payload]);
          if (rr && rr.error) { ok = false; setMsg('云端表未就绪或写入失败，已保存到本地：' + (rr.error.message || rr.error), 'err'); }
        } catch (e) { ok = false; setMsg('云端不可用，已保存到本地：' + e.message, 'err'); }
      }
      if (editing) Object.assign(editing, row, { id: editing.id });
      else ST.submissions.unshift(Object.assign({ id: 'P' + Date.now() }, row));
      persist(); log(status === 1 ? (editing ? 'perf.resubmit' : 'perf.submit') : 'perf.draft', 'perf_submission', editing ? editing.id : null, { work_date: p.work_date, raw_total: p.raw_total });
      UI.editingId = null;
      setMsg((status === 1 ? '已提交，等待管理员审核' : '已暂存为草稿') + (ok && useCloud() ? '（云端已保存）' : '（本地）'), 'ok');
      UI.tab = 'status'; renderSide(); render();
    }
    if ($('gxpDoSubmit')) $('gxpDoSubmit').onclick = function () { save(1); };
    if ($('gxpDoDraft')) $('gxpDoDraft').onclick = function () { save(0); };
    if ($('gxpCancelEdit')) $('gxpCancelEdit').onclick = function () { UI.editingId = null; render(); };
    document.querySelectorAll('[data-edit]').forEach(function (b) { b.onclick = function () { UI.editingId = b.dataset.edit; UI.tab = 'submit'; renderSide(); render(); }; });
    document.querySelectorAll('[data-withdraw]').forEach(function (b) { b.onclick = function () {
      var r = ST.submissions.find(function (x) { return String(x.id) === b.dataset.withdraw; });
      if (r) { r.submit_status = 0; r.submitted_at = null; persist(); log('perf.withdraw', 'perf_submission', r.id, {}); setMsg('已撤回至草稿。', 'ok'); render(); }
    }; });
    document.querySelectorAll('[data-go]').forEach(function (b) { b.onclick = function () { UI.tab = b.dataset.go; renderSide(); render(); }; });

    /* 排班：今天排明天 / 按天生成留存 / 管理员修改 / 第65列批量 */
    if ($('gxpSCancel')) $('gxpSCancel').onclick = function () { UI.editingScheduleId = null; render(); };
    if ($('gxpSGen')) $('gxpSGen').onclick = async function () {
      var d = tomorrowISO(), emps = ST.employees.filter(function (e) { return num(e.status) === 1; });
      /* 默认当班厅：优先沿用该员工最近一次排班厅，其次员工默认厅 */
      var lastHall = {};
      ST.schedules.slice().sort(function (a, b) { return String(a.work_date) < String(b.work_date) ? 1 : -1; })
        .forEach(function (r) { if (r.person_name && !lastHall[r.person_name]) lastHall[r.person_name] = r.hall_code; });
      var rows = emps.map(function (e, i) {
        var code = lastHall[e.person_name] || e.default_hall_code || 'FHN', hinfo = hallByText(code) || HALLS[2];
        return { id: 'S' + Date.now() + i, work_date: d, plan_date: todayISO(), employee_id: num(e.employee_id) || 0,
          person_name: e.person_name, side: e.side || '', hall_code: hinfo.hall_code, hall_name: hinfo.hall_name,
          column65_value: hinfo.column65_value, shift_code: '全天', attendance_status: 1, submit_status: 2,
          source: 2, submitter_user_id: (me() || {}).user_id || '', remark: '' };
      });
      ST.schedules = ST.schedules.filter(function (r) { return r.work_date !== d; }).concat(rows);
      ST.scheduleDays = (ST.scheduleDays || []).filter(function (x) { return x.work_date !== d; });
      ST.scheduleDays.push({ id: 'D' + Date.now(), work_date: d, plan_date: todayISO(), headcount: rows.length,
        generated_by: (me() || {}).user_id || '', created_at: new Date().toISOString() });
      var purged = pruneSchedules(); persist();
      log('schedule.generate', 'schedule', null, { work_date: d, rows: rows.length, purged_rows: purged });
      var tail = '';
      if (useCloud()) {
        setMsg('正在写入云端排班…', 'info');
        try {
          await DBFROM('hall_schedules').delete().eq('work_date', d);
          var bw = await cloudWriteScheduleBatch(rows);
          var dw = await cloudWriteDay({ work_date: d, plan_date: todayISO(), headcount: rows.length });
          tail = (bw.ok ? '' : '（明细写入失败：' + bw.reason + '）') + (dw.ok ? '' : '（批次写入失败：' + dw.reason + '）');
        } catch (e) { tail = '（云端写入异常：' + ((e && e.message) || e) + '）'; }
      }
      notifySchedule();
      setMsg('明日排班已按天生成：' + rows.length + ' 人，超出 ' + PAST_DAYS + ' 天清除 ' + purged + ' 条。' + tail, tail ? 'info' : 'ok'); render();
    };
    if ($('gxpSImport')) $('gxpSImport').onclick = function () { importSeedToCloud(); };
    if ($('gxpSAdd')) $('gxpSAdd').onclick = async function () {
      var code = $('gxpSHall').value, att = num($('gxpSAtt').value), shift = $('gxpSShift').value, d = $('gxpSDate').value;
      if (att === 1 && shift === '休息') { setMsg('出勤状态下班次不能为「休息」。', 'err'); return; }
      if (d !== tomorrowISO()) { setMsg('只能排明天：' + tomorrowISO() + '。', 'err'); return; }
      var nm = $('gxpSEmp').value, emp = ST.employees.find(function (e) { return e.person_name === nm; }) || {};
      var hi = hallByText(code) || HALLS[0];
      var editing = UI.editingScheduleId ? ST.schedules.find(function (r) { return String(r.id) === String(UI.editingScheduleId); }) : null;
      var payload = { work_date: d, employee_id: num(emp.employee_id) || 0, person_name: nm, side: emp.side || '',
        hall_code: hi.hall_code, hall_name: hi.hall_name, column65_value: hi.column65_value, shift_code: shift,
        attendance_status: att, submit_status: num($('gxpSStatus').value), remark: $('gxpSRemark').value };
      var target = null, tail = '', msgText = '';
      if (editing) {
        var before = {}; Object.keys(payload).forEach(function (k) { before[k] = editing[k]; });
        Object.assign(editing, payload, { updated_by: (me() || {}).user_id || '' });
        target = editing;
        log('schedule.update', 'schedule', editing.id, { before: before, after: payload });
        msgText = '排班已修改（管理员操作留痕）。';
      } else {
        var row = Object.assign({ id: 'S' + Date.now(), plan_date: todayISO(), source: 1,
          submitter_user_id: (me() || {}).user_id || '' }, payload);
        ST.schedules.unshift(row); target = row;
        log('schedule.create', 'schedule', row.id, { work_date: row.work_date, hall_code: code });
        msgText = '排班已保存（' + STATUS[row.submit_status] + '）。';
      }
      if (useCloud()) {
        var cw = await cloudWriteSchedule(target, editing ? 'update' : 'insert');
        if (!cw.ok && !cw.skipped) { setMsg('云端写入失败（' + cw.reason + '），本地状态已变更。', 'err'); }
        else if (cw.ok) { tail = '（已同步至云端 hall_schedules）'; }
      }
      UI.editingScheduleId = null; pruneSchedules(); persist(); notifySchedule();
      setMsg(msgText + tail, tail ? 'ok' : 'ok');
      render();
    };
    if ($('gxpSBatchBtn')) $('gxpSBatchBtn').onclick = async function () {
      var lines = $('gxpSBatch').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      if (!lines.length) { setMsg('请先粘贴排班数据。', 'err'); return; }
      if (lines.length > 500) { setMsg('单次不得超过 500 行。', 'err'); return; }
      var tomorrow = tomorrowISO(), seen = {}, bad = 0, added = 0, newRows = [];
      lines.forEach(function (ln, i) {
        var a = ln.split(',').map(function (x) { return x.trim(); });
        var hi = a.length >= 3 ? hallByText(a[2]) : null;
        if (i === 0 && /当班营业厅|hall_code/i.test(a[2] || '')) return; // 允许表头
        if (a.length < 5 || a[0] !== tomorrow || !hi || !ST.employees.some(function (e) { return e.person_name === a[1]; })) { bad++; return; }
        var key = a[0] + '|' + a[1]; if (seen[key]) return; seen[key] = 1;
        var emp = ST.employees.find(function (e) { return e.person_name === a[1]; }) || {};
        var att = num(a[4]) === 1 ? 1 : 0;
        var shift = ['全天', '早班', '晚班', '休息'].indexOf(a[3]) >= 0 ? a[3] : (att === 0 ? '休息' : '全天');
        var nrow = { id: 'S' + Date.now() + Math.random().toString(36).slice(2, 6), work_date: a[0], plan_date: todayISO(),
          employee_id: num(emp.employee_id) || 0, person_name: a[1], side: emp.side || '', hall_code: hi.hall_code,
          hall_name: hi.hall_name, column65_value: hi.column65_value, shift_code: shift,
          attendance_status: att, submit_status: 1, source: 2,
          submitter_user_id: (me() || {}).user_id || '', remark: '' };
        ST.schedules.unshift(nrow); newRows.push(nrow);
        added++;
      });
      var purged = pruneSchedules(); persist(); log('schedule.batch', 'schedule', null, { added: added, invalid: bad, purged_rows: purged });
      var tail = '';
      if (useCloud() && newRows.length) {
        var bw = await cloudWriteScheduleBatch(newRows);
        tail = bw.ok ? '（已同步至云端 hall_schedules）' : '（云端写入失败：' + bw.reason + '）';
      }
      notifySchedule();
      setMsg('批量导入完成：成功 ' + added + ' 条，格式错误 ' + bad + ' 条，清除超期 ' + purged + ' 条。' + tail, bad ? 'info' : 'ok'); render();
    };
    document.querySelectorAll('[data-sedit]').forEach(function (b) { b.onclick = function () {
      UI.editingScheduleId = b.dataset.sedit; render();
      var el = document.getElementById('gxpSEmp'); if (el) el.scrollIntoView({ block: 'center' });
    }; });
    document.querySelectorAll('[data-sreview],[data-sreject]').forEach(function (b) {
      b.onclick = async function () {
        var r = ST.schedules.find(function (x) { return String(x.id) === (b.dataset.sreview || b.dataset.sreject); }); if (!r) return;
        var reject = !!b.dataset.sreject;
        var remark = reject ? window.prompt('请输入驳回原因（必填）：') : '审核通过';
        if (reject && !remark) { setMsg('驳回必须填写原因。', 'err'); return; }
        r.submit_status = reject ? 3 : 2; r.reviewer_user_id = (me() || {}).user_id || ''; r.reviewed_at = new Date().toISOString(); r.remark = remark;
        persist(); log(reject ? 'schedule.reject' : 'schedule.approve', 'schedule', r.id, { remark: remark });
        if (useCloud()) {
          var sr = await cloudWriteSchedule(r, 'update');
          if (!sr.ok && !sr.skipped) setMsg('云端更新失败（' + sr.reason + '），本地状态已变更。', 'err');
        }
        notifySchedule();
        setMsg(reject ? '已驳回排班。' : '已通过排班。', 'ok'); render();
      };
    });
    document.querySelectorAll('[data-sdel]').forEach(function (b) { b.onclick = async function () {
      if (!window.confirm('确认删除该排班？删除将写入审计日志。')) return;
      var i = ST.schedules.findIndex(function (x) { return String(x.id) === b.dataset.sdel; });
      if (i >= 0) {
        var r = ST.schedules.splice(i, 1)[0];
        log('schedule.delete', 'schedule', r.id, { work_date: r.work_date }); persist();
        if (useCloud()) {
          var dr = await cloudWriteSchedule(r, 'delete');
          if (!dr.ok && !dr.skipped) setMsg('云端删除失败（' + dr.reason + '），本地已删除。', 'err');
        }
        notifySchedule();
        setMsg('已删除。', 'ok'); render();
      }
    }; });
    document.querySelectorAll('[data-prev],[data-prej]').forEach(function (b) {
      b.onclick = async function () {
        var r = ST.submissions.find(function (x) { return String(x.id) === (b.dataset.prev || b.dataset.prej); }); if (!r) return;
        var reject = !!b.dataset.prej;
        var remark = reject ? window.prompt('请输入驳回原因（必填）：') : '数据核对无误';
        if (reject && !remark) { setMsg('驳回必须填写原因。', 'err'); return; }
        if (!reject) {
          var sid = window.prompt('管理员审核：关联排班记录 ID（留空=保持；输入 0=不关联）：', String(r.schedule_id || ''));
          if (sid == null) return;
          if (sid === '0') { r.schedule_id = null; r.hall_code = null; r.hall_name = null; r.schedule_link_status = 0; }
          else if (String(sid).trim()) {
            var sr = ST.schedules.find(function (x) { return String(x.id) === String(sid).trim(); });
            if (!sr) { setMsg('未找到该排班记录 ID，审核未生效。', 'err'); return; }
            r.schedule_id = sr.id; r.hall_code = sr.hall_code; r.hall_name = sr.hall_name; r.schedule_link_status = 2;
          }
          if ((ST.settings || {}).require_schedule_link && !r.schedule_id) {
            setMsg('管理员已开启强制关联排班，请填写有效的排班 ID 后再通过。', 'err'); return;
          }
        }
        if (useCloud()) {
          try { var rr = await DBFROM('hall_perf_submissions').update({ submit_status: reject ? 3 : 2, reviewer_user_id: (me() || {}).user_id,
            reviewed_at: new Date().toISOString(), review_remark: remark }).eq('id', r.id);
            if (rr && rr.error) setMsg('云端更新失败（表可能未部署），本地状态已变更：' + rr.error.message, 'err');
          } catch (e) { setMsg('云端不可用，本地状态已变更。', 'info'); }
        }
        r.submit_status = reject ? 3 : 2; r.reviewer_user_id = (me() || {}).user_id || ''; r.reviewed_at = new Date().toISOString(); r.review_remark = remark;
        persist(); log(reject ? 'perf.reject' : 'perf.review', 'perf_submission', r.id, { remark: remark, raw_total: r.raw_total });
        setMsg(reject ? '已驳回，员工可重新编辑提交。' : '已通过，业绩已同步至看板口径（本地模式为状态同步）。', 'ok'); render();
      };
    });

    /* 指标 */
    if ($('gxpTAdd')) $('gxpTAdd').onclick = function () {
      var nm = $('gxpTName').value, y = num($('gxpTYear').value), m = num($('gxpTMonth').value), tv = num($('gxpTTarget').value);
      if (!nm || y < 2026 || m < 1 || m > 12 || tv <= 0) { setMsg('请完整填写姓名、年度(≥2026)、月份(1-12)与大于 0 的目标金额。', 'err'); return; }
      var emp = ST.employees.find(function (e) { return e.person_name === nm; }) || {};
      var row = { id: 'T' + Date.now(), person_name: nm, year: y, month: m, target: tv };
      var exist = ST.targets.find(function (t) { return t.person_name === nm && num(t.year) === y && num(t.month) === m; });
      if (exist) Object.assign(exist, { target: tv }); else ST.targets.unshift(row);
      ST.submissions.unshift(Object.assign({ id: 'TS' + Date.now(), _kind: 'target', work_date: y + '-' + String(m).padStart(2, '0') + '-01',
        employee_id: num(emp.employee_id) || 0, side: emp.side || '', submitter_user_id: (me() || {}).user_id || '', source: 2,
        raw_total: tv, person_name: nm, submit_status: 1 }, {}));
      persist(); log('target.submit', 'target_submission', row.id, { person_name: nm, year: y, month: m, target: tv });
      setMsg('指标已保存并生成待审核提交。', 'ok'); render();
    };
    document.querySelectorAll('[data-tdel]').forEach(function (b) { b.onclick = function () {
      if (!window.confirm('确认删除该指标？')) return;
      var i = ST.targets.findIndex(function (x) { return String(x.id) === b.dataset.tdel; });
      if (i >= 0) { var r = ST.targets.splice(i, 1)[0]; log('target.delete', 'target_submission', r.id, { person_name: r.person_name }); persist(); setMsg('已删除。', 'ok'); render(); }
    }; });
    document.querySelectorAll('[data-trev]').forEach(function (b) { b.onclick = function () {
      var r = ST.submissions.find(function (x) { return String(x.id) === b.dataset.trev; }); if (!r) return;
      r.submit_status = 2; r.reviewed_at = new Date().toISOString(); r.reviewer_user_id = (me() || {}).user_id || '';
      persist(); log('target.review', 'target_submission', r.id, { target: r.target || r.raw_total }); setMsg('指标变更已通过。', 'ok'); render();
    }; });

    /* 员工 / 角色 */
    if ($('gxpEAdd')) $('gxpEAdd').onclick = function () {
      var eno = $('gxpEno').value.trim(), enm = $('gxpEname').value.trim();
      if (!eno || !enm) { setMsg('工号与姓名必填。', 'err'); return; }
      if (ST.employees.some(function (e) { return e.person_name === enm || e.employee_no === eno; })) { setMsg('工号或姓名已存在。', 'err'); return; }
      var row = { employee_id: Math.max.apply(null, ST.employees.map(function (e) { return num(e.employee_id); }).concat([0])) + 1,
        employee_no: eno, person_name: enm, side: $('gxpESide').value, default_hall_code: $('gxpEHall').value || null,
        phone: $('gxpEPhone').value.trim(), status: 1 };
      ST.employees.push(row); persist(); log('employee.create', 'employee', row.employee_id, { person_name: enm });
      setMsg('员工已新增。', 'ok'); render();
    };
    document.querySelectorAll('[data-eedit]').forEach(function (b) { b.onclick = function () {
      var e = ST.employees.find(function (x) { return String(x.employee_id) === b.dataset.eedit; }); if (!e) return;
      e.status = num(e.status) === 1 ? 0 : 1; persist(); log('employee.status', 'employee', e.employee_id, { status: e.status });
      setMsg(e.person_name + ' 已设为' + (e.status === 1 ? '在职' : '离职') + '。', 'ok'); render();
    }; });
    if ($('gxpRAdd')) $('gxpRAdd').onclick = function () {
      var uid = $('gxpRUser').value.trim(), role = num($('gxpRRole').value);
      var self = me();
      if (!uid) { setMsg('请输入登录用户 ID。', 'err'); return; }
      if (self && uid === self.user_id && role === 1) { setMsg('不能取消自己的管理员角色。', 'err'); return; }
      if (!window.confirm('确认将用户 ' + uid + ' 设为' + (role === 2 ? '管理员' : '普通用户') + '？该操作将写入审计日志。')) return;
      ST.profiles[uid] = { user_id: uid, role: role, employee_id: num($('gxpREmp').value) || null };
      persist(); log('role.update', 'user_profile', null, { user_id: uid, role: role });
      setMsg('角色已保存（本地）；部署后需同步写入 hall_user_profiles 与 hall_admin。', 'ok'); render();
    };
    if ($('gxpReqLinkSave')) $('gxpReqLinkSave').onclick = function () {
      ST.settings = ST.settings || {};
      ST.settings.require_schedule_link = !!$('gxpReqLink').checked;
      persist(); log('config.update', 'config', null, { require_schedule_link: ST.settings.require_schedule_link });
      setMsg('排班关联设置已保存' + (useCloud() ? '（本地，待云端同步）' : '（本地）') + '。', 'ok'); render();
    };
    paintMsg();
  }

  function init() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
    else build();
  }
  init();
  pruneSchedules();
  G.getState = function () { return ST; };
  G.validatePerf = validatePerf;
  /* 供排班数据层 / 排班页判断云端是否就绪 */
  G.isCloudReady = function () { return useCloud(); };
  G.scheduleRows = function () { return (ST.schedules || []).slice(); };
  G.refreshSchedule = function () { return syncCloud(); };
  /* 供排班数据层 / 排班页判断云端是否就绪 */
  G.isCloudReady = function () { return useCloud(); };
  G.scheduleRows = function () { return (ST.schedules || []).slice(); };
  G.refreshSchedule = function () { return syncCloud(); };
})();
