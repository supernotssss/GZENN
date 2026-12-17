/* ============================================================
 * GZXA_API —— 前端统一数据访问层
 * ------------------------------------------------------------
 * 目的：让浏览器不再直接持有数据库访问路径。
 *   - server 模式：数据库请求全部走同源后端 /api/v1/db/*，
 *     由后端代理 WorkBuddy 云数据库（PostgREST），并透传登录用户的
 *     Bearer token，RLS 仍在数据库侧生效。
 *   - direct 模式：没有后端时（例如纯静态托管形态）自动降级为
 *     直连 WorkBuddy 云 SDK，行为与改造前完全一致，保证不停服。
 *
 * 用法：GZXA_API.from('hall_daily_perf').select('...').eq(...)
 * 兼容面：select / eq / order / range / limit / maybeSingle /
 *          insert / update / upsert / delete / then
 * 说明：from() 始终同步返回 builder，模式在执行时才判定，
 *       因此不影响原有链式写法。
 * ============================================================ */
(function (global) {
  'use strict';

  var CFG = {
    base: '/api/v1',
    mode: 'auto',        // auto | server | direct
    resolved: null,      // 已判定模式：server / direct
    cloud: null,         // 绑定的云 SDK client（direct 模式使用）
    token: null,         // 登录用户 access_token（server 模式透传）
    probePromise: null,
    lastError: ''
  };

  function log(msg) { try { if (global.console && console.debug) console.debug('[GZXA_API] ' + msg); } catch (e) {} }
  function qs(v) { return encodeURIComponent(String(v == null ? '' : v)); }

  /* ---------- 模式判定 ---------- */
  function probeServer() {
    if (CFG.probePromise) return CFG.probePromise;
    CFG.probePromise = new Promise(function (resolve) {
      if (CFG.mode === 'direct') { CFG.resolved = 'direct'; return resolve('direct'); }
      if (CFG.mode === 'server') { CFG.resolved = 'server'; return resolve('server'); }
      var ctl = null, timer = null;
      try { ctl = new AbortController(); } catch (e) { ctl = null; }
      var init = { method: 'GET', credentials: 'same-origin' };
      if (ctl) init.signal = ctl.signal;
      timer = setTimeout(function () { try { if (ctl) ctl.abort(); } catch (e) {} }, 2500);
      fetch(CFG.base + '/health', init)
        .then(function (r) { clearTimeout(timer); return r.ok ? 'server' : 'direct'; })
        .catch(function () { clearTimeout(timer); return 'direct'; })
        .then(function (m) {
          CFG.resolved = m;
          log('mode=' + m);
          resolve(m);
        });
    });
    return CFG.probePromise;
  }

  /* ---------- builder ---------- */
  function Builder(table) {
    this.table = table;
    this.op = 'select';         // select | insert | update | upsert | delete
    this.selectCols = null;
    this.filters = [];          // [{key, val}]
    this.orderSpec = null;      // {col, asc}
    this.limitN = null;
    this.offsetN = null;
    this.single = false;
    this.payload = undefined;
    this.onConflict = null;
  }

  Builder.prototype.select = function (cols) { this.selectCols = cols || '*'; return this; };
  Builder.prototype.eq = function (col, val) { this.filters.push({ key: col, val: val }); return this; };
  Builder.prototype.order = function (col, opts) { this.orderSpec = { col: col, asc: !(opts && opts.ascending === false) }; return this; };
  Builder.prototype.range = function (from, to) { this.offsetN = from; this.limitN = (to - from + 1); return this; };
  Builder.prototype.limit = function (n) { this.limitN = n; return this; };
  Builder.prototype.maybeSingle = function () { this.single = true; return this; };
  Builder.prototype.insert = function (payload) { this.op = 'insert'; this.payload = payload; return this; };
  Builder.prototype.upsert = function (payload, opts) { this.op = 'upsert'; this.payload = payload; if (opts && opts.onConflict) this.onConflict = opts.onConflict; return this; };
  Builder.prototype.update = function (patch) { this.op = 'update'; this.payload = patch; return this; };
  Builder.prototype.delete = function () { this.op = 'delete'; return this; };

  Builder.prototype.then = function (onOk, onErr) {
    return this.exec().then(onOk, onErr);
  };

  Builder.prototype.exec = function () {
    var self = this;
    return probeServer().then(function (mode) {
      if (mode === 'server') return self.execServer();
      return self.execDirect();
    }).catch(function (e) {
      CFG.lastError = (e && e.message) || String(e);
      return { data: null, error: { message: CFG.lastError, status: 0 } };
    });
  };

  /* ---- server 模式：同源后端代理 ---- */
  Builder.prototype.execServer = function () {
    var self = this;
    var q = [];
    if (this.selectCols && this.selectCols !== '*') q.push('select=' + qs(this.selectCols));
    if (this.orderSpec) q.push('order=' + qs(this.orderSpec.col + '.' + (this.orderSpec.asc ? 'asc' : 'desc')));
    if (this.limitN != null) q.push('limit=' + qs(this.limitN));
    if (this.offsetN != null) q.push('offset=' + qs(this.offsetN));
    if (this.onConflict) q.push('on_conflict=' + qs(this.onConflict));
    this.filters.forEach(function (f) { q.push(f.key + '=eq.' + qs(f.val)); });

    var method = 'GET';
    if (this.op === 'insert' || this.op === 'upsert') method = 'POST';
    else if (this.op === 'update') method = 'PATCH';
    else if (this.op === 'delete') method = 'DELETE';

    var url = CFG.base + '/db/' + encodeURIComponent(this.table) + (q.length ? '?' + q.join('&') : '');
    var headers = { 'Content-Type': 'application/json' };
    /* 用专用头传递用户 token：托管平台可能给服务注入自己的 Authorization 头，
       直接透传会让上游认为"token 属于另一个客户端"。后端只认这个头。 */
    if (CFG.token) headers['X-WB-User-Token'] = CFG.token;
    var init = { method: method, headers: headers, credentials: 'same-origin' };
    if (method !== 'GET' && this.payload !== undefined) init.body = JSON.stringify(this.payload);

    return fetch(url, init).then(function (r) {
      if (method === 'GET' && self.single && r.ok) {
        return r.json().then(function (arr) {
          return { data: (arr && arr.length) ? arr[0] : null, error: null };
        });
      }
      if (method === 'GET') {
        return r.text().then(function (t) {
          if (!r.ok) return { data: null, error: { message: t, status: r.status } };
          try { return { data: JSON.parse(t), error: null }; } catch (e) { return { data: null, error: { message: t, status: r.status } }; }
        });
      }
      return r.text().then(function (t) {
        if (!r.ok) return { data: null, error: { message: t, status: r.status } };
        try { return { data: JSON.parse(t), error: null }; } catch (e) { return { data: t, error: null }; }
      });
    });
  };

  /* ---- direct 模式：直连云 SDK（与改造前语义一致） ---- */
  Builder.prototype.execDirect = function () {
    var self = this;
    if (!CFG.cloud || !CFG.cloud.database) {
      return Promise.resolve({ data: null, error: { message: '云 SDK 未就绪（未绑定 GZXA_API.bind(cloud)）', status: 0 } });
    }
    var b = CFG.cloud.database.from(this.table);
    try {
      if (this.op === 'select') {
        if (this.selectCols) b = b.select(this.selectCols);
        this.filters.forEach(function (f) { b = b.eq(f.key, f.val); });
        if (this.orderSpec) b = b.order(this.orderSpec.col, { ascending: this.orderSpec.asc });
        if (this.offsetN != null && this.limitN != null) b = b.range(this.offsetN, this.offsetN + this.limitN - 1);
        else if (this.limitN != null) b = b.limit(this.limitN);
        if (this.single) b = b.maybeSingle();
        return Promise.resolve(b);
      }
      if (this.op === 'insert') return Promise.resolve(b.insert(this.payload));
      if (this.op === 'upsert') return Promise.resolve(this.onConflict ? b.upsert(this.payload, { onConflict: this.onConflict }) : b.upsert(this.payload));
      if (this.op === 'update') {
        b = b.update(this.payload);
        this.filters.forEach(function (f) { b = b.eq(f.key, f.val); });
        return Promise.resolve(b);
      }
      if (this.op === 'delete') {
        b = b.delete();
        this.filters.forEach(function (f) { b = b.eq(f.key, f.val); });
        return Promise.resolve(b);
      }
    } catch (e) {
      return Promise.resolve({ data: null, error: { message: (e && e.message) || String(e), status: 0 } });
    }
    return Promise.resolve({ data: null, error: { message: '未知操作: ' + self.op, status: 0 } });
  };

  /* ---------- 对外 API ---------- */
  var API = {
    cfg: CFG,

    /** 绑定云 SDK client（direct 模式使用；登录成功后调用） */
    bind: function (cloud) {
      CFG.cloud = cloud || null;
      try {
        if (cloud && cloud.auth && typeof cloud.auth.getAccessToken === 'function') {
          var p = cloud.auth.getAccessToken();
          if (p && typeof p.then === 'function') {
            p.then(function (t) { CFG.token = t || null; }).catch(function () {});
          }
        }
      } catch (e) {}
      return API;
    },

    /** 设置当前登录用户 access_token（server 模式透传） */
    setToken: function (t) { CFG.token = t || null; return API; },

    /** 强制指定模式：'server' / 'direct' / 'auto' */
    setMode: function (m) {
      CFG.mode = m;
      CFG.resolved = (m === 'auto') ? null : m;
      CFG.probePromise = (m === 'auto') ? null : Promise.resolve(m);
      return API;
    },

    mode: function () { return CFG.resolved || 'unknown'; },
    isServerMode: function () { return CFG.resolved === 'server'; },

    /** 表访问入口：同步返回 builder（模式在执行时判定） */
    from: function (table) { return new Builder(table); },

    /** 探测后端是否在线 */
    probe: function () { return probeServer(); }
  };

  global.GZXA_API = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
