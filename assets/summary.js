/* ============================================================
 * summary.js —— 首页「全期业绩与指标」三板块
 *   全厅（营业员+导购） / 仅营业员 / 导购
 *   每板块六项核心指标，随统计粒度 / 期间 / 计算口径联动。
 *   数据：优先 GET /api/v1/summary；失败则用 GZXA_SUMMARY_CORE + RAW 本地计算。
 * ============================================================ */
(function () {
  'use strict';

  var CORE = window.GZXA_SUMMARY_CORE;
  var RAW = window.RAW || (typeof RAW !== 'undefined' ? RAW : null);

  var state = { gran: 'all', period: '', mode: 'four' };
  var GRANS = [
    ['day', '日'], ['week', '周'], ['month', '月'],
    ['quarter', '季'], ['half', '半年'], ['all', '全期']
  ];
  var MODES = [
    ['four', '四大类加权'], ['eleven', '十一项加权'], ['none', '总业绩·不加权']
  ];
  var SCOPES = [
    ['all', '整个营业厅', '营业员 + 导购合计', '#111111'],
    ['clerk', '仅营业员', '营业员端独立口径', '#767676'],
    ['guide', '导购', '导购端独立口径', '#4f4f4f']
  ];
  var METRICS = [
    ['total', '总业绩', 'money', '全部日期口径'],
    ['target', '指标', 'money', '2026年指标（公司下达）'],
    ['selfTarget', '自驱指标', 'money', '12个月月度目标累加'],
    ['completion', '完成率', 'pct', '业绩 ÷ 指标'],
    ['selfCompletion', '自驱完成率', 'pct', '业绩 ÷ 自驱指标'],
    ['avgPerf', '人均劳效', 'money', '总业绩 ÷ 人数'],
    ['avgDaily', '人均日劳效', 'money', '总业绩 ÷ 出勤人天'],
    ['effDaily', '当前口径日劳效', 'money', '加权劳效 ÷ 出勤天数']
  ];

  function money(n) { return '¥' + Math.round(Number(n) || 0).toLocaleString('zh-CN'); }
  function pct(n) { return ((Number(n) || 0) * 100).toFixed(1) + '%'; }
  function fmt(v, t) { return t === 'pct' ? pct(v) : money(v); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function $(id) { return document.getElementById(id); }

  function periodsFor(gran) {
    if (!CORE || !RAW) return [];
    return CORE.allPeriods(RAW, gran);
  }
  function periodLabel(gran, period) {
    if (gran === 'all') return '全期';
    if (gran === 'week') { var m = period.slice(0, 4), w = period.slice(6); return m + ' 第' + (+w) + '周'; }
    if (gran === 'quarter') return period.slice(0, 4) + ' 第' + period.slice(6) + '季度';
    if (gran === 'half') return period.slice(0, 4) + ' ' + period.slice(6) + '半年';
    return period;
  }

  function renderControls() {
    var box = $('smControls');
    if (!box) return;
    var gHtml = GRANS.map(function (g) {
      return '<button type="button" data-gran="' + g[0] + '" class="sm-seg' + (state.gran === g[0] ? ' on' : '') + '">' + g[1] + '</button>';
    }).join('');
    var mHtml = MODES.map(function (m) {
      return '<button type="button" data-mode="' + m[0] + '" class="sm-seg' + (state.mode === m[0] ? ' on' : '') + '">' + m[1] + '</button>';
    }).join('');
    var ps = periodsFor(state.gran);
    if (!ps.includes(state.period)) state.period = ps.length ? ps[ps.length - 1] : '';
    var pHtml = state.gran === 'all'
      ? '<span class="sm-val">全期</span>'
      : '<select id="smPeriod">' + ps.map(function (p) {
          return '<option value="' + esc(p) + '"' + (p === state.period ? ' selected' : '') + '>' + esc(periodLabel(state.gran, p)) + '</option>';
        }).join('') + '</select>';
    box.innerHTML =
      '<div class="sm-ctrl-row"><span class="sm-k">统计粒度</span><div class="sm-segs">' + gHtml + '</div></div>' +
      '<div class="sm-ctrl-row"><span class="sm-k">选择期间</span>' + pHtml + '</div>' +
      '<div class="sm-ctrl-row"><span class="sm-k">计算口径</span><div class="sm-segs">' + mHtml + '</div></div>';

    Array.prototype.forEach.call(box.querySelectorAll('[data-gran]'), function (b) {
      b.onclick = function () { state.gran = b.dataset.gran; state.period = ''; renderControls(); load(); };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-mode]'), function (b) {
      b.onclick = function () { state.mode = b.dataset.mode; renderControls(); load(); };
    });
    var sel = $('smPeriod');
    if (sel) sel.onchange = function () { state.period = sel.value; load(); };
  }

  function boardHTML(key, label, sub, color, b) {
    var cards = METRICS.map(function (m) {
      var v = b[m[0]];
      var shown = v == null ? '—' : fmt(v, m[2]);
      return '<div class="sm-metric"><div class="sm-ml">' + m[1] + '</div>' +
        '<div class="sm-mv">' + shown + '</div><div class="sm-ms">' + m[3] + '</div></div>';
    }).join('');
    return '<section class="sm-board" style="--smc:' + color + '">' +
      '<header class="sm-bh"><div class="sm-bt">' + label + '</div>' +
      '<div class="sm-bsub">' + sub + ' · ' + (b.headcount || 0) + ' 人 · 出勤 ' + (b.attendDays || 0) + ' 人天</div></header>' +
      '<div class="sm-metrics">' + cards + '</div></section>';
  }

  function render(data) {
    var box = $('smBoards');
    if (!box || !data || !data.boards) return;
    var b = data.boards;
    var html = SCOPES.map(function (s) {
      return boardHTML(s[0], s[1], s[2], s[3], b[s[0]] || {});
    }).join('');
    box.innerHTML = html;

    var tag = $('smMeta');
    if (tag) {
      var pl = data.meta && data.meta.periodLabel ? data.meta.periodLabel : periodLabel(state.gran, state.period);
      var src = data.source === 'api' ? '后端接口' : (data.source === 'snapshot' ? '接口快照' : '本地快照');
      var chk = (typeof data.checksum === 'number') ? data.checksum : (b.all.total - b.clerk.total - b.guide.total);
      tag.innerHTML = '期间 <b>' + esc(pl) + '</b>　·　口径 <b>' + esc((MODES.find(function (m) { return m[0] === state.mode; }) || [,'—'])[1]) + '</b>' +
        '　·　数据源 <b>' + esc(src) + '</b>　·　勾稽校验 <b class="' + (Math.abs(chk) < 0.01 ? 'ok' : 'bad') + '">' +
        (Math.abs(chk) < 0.01 ? '✓ 全厅=营业员+导购' : '✕ ' + chk) + '</b>';
    }
  }

  var snapshotCache = null;
  function localCompute(done) {
    function calc(snap) {
      if (!CORE || !snap) { done(null); return; }
      var r = CORE.compute(snap, { gran: state.gran, period: state.period, mode: state.mode });
      r.source = 'local';
      done(r);
    }
    if (snapshotCache) { calc(snapshotCache); return; }
    if (RAW) { snapshotCache = RAW; calc(RAW); return; }
    // 快照未挂到 window：用 XHR 读取内嵌 snapshot.json（jsdom 与浏览器均支持）
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', 'assets/snapshot.json', true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status === 0 || xhr.status === 200) {
          try { snapshotCache = JSON.parse(xhr.responseText); calc(snapshotCache); }
          catch (e) { done(null); }
        } else done(null);
      };
      xhr.send();
    } catch (e) { done(null); }
  }

  function load() {
    var tag = $('smMeta');
    if (tag) tag.innerHTML = '正在计算三板块指标…';
    var qs = '?gran=' + encodeURIComponent(state.gran) + '&mode=' + encodeURIComponent(state.mode) +
      (state.period ? '&period=' + encodeURIComponent(state.period) : '');
    var finished = false;
    function fallback() {
      if (finished) return; finished = true;
      localCompute(function (d) { if (d) render(d); else if (tag) tag.innerHTML = '指标计算暂不可用'; });
    }
    var timer = setTimeout(fallback, 2500);
    if (typeof fetch === 'function') {
      try {
        fetch('api/v1/summary' + qs, { cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (d) {
            if (finished) return; finished = true; clearTimeout(timer);
            d.source = 'api'; render(d);
          })
          .catch(fallback);
      } catch (e) { fallback(); }
    } else {
      fallback();
    }
  }

  function init() {
    if (!$('smBoards')) return;
    renderControls();
    load();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
