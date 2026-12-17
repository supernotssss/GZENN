# -*- coding: utf-8 -*-
"""
patch_master5.py —— 母版排班模块改造（真实班次 + 预测/真实分离）

背景（2026-12-17）
------------------
排班模块的真源是母版 `_archive/单文件完整版_含双端_2026-12-10.html` 的
`/* ===== GZXA_SCHEDULE_MODULE ===== */` 段，build_pages.py 从母版切出来生成
`assets/schedule.js`（**直接改 assets/schedule.js 会被构建覆盖**）。

本次改造三件事：
1) 真实班次不再被归并为「全天」：源表的 C / 白云 / 导购 / 培训 / 换表 等班次原样展示
2) 「休」保留源表原词（不再改写成「休息」），与 Excel 一致
3) 预测排班与真实排班**严格分离**：
   - seed.rows          = 真实排班（源表已排）
   - seed.predicted_rows = 系统预测（仅参考展示，不写入云端 hall_schedules）
   - 新增 S.isPredictedDate(date) 权威判定「该日是否为预测」
   - S.rowsByDate(date) 优先返回真实行，无真实行才回落预测行
   - S.realRowsByDate(date) 只返回真实行

幂等：可重复执行。
"""

import io
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
MASTER = os.path.join(ROOT, '_archive', '单文件完整版_含双端_2026-12-10.html')


def patch(text, old, new, label):
    """行尾自适应替换（母版可能是 CRLF 或 LF），幂等"""
    if new in text:
        print('SKIP (already applied): ' + label)
        return text
    conv = '\r\n' if '\r\n' in text else '\n'
    o = old.replace('\n', conv)
    n = new.replace('\n', conv)
    if o not in text:
        raise SystemExit('NOT FOUND: ' + label)
    if text.count(o) != 1:
        raise SystemExit('NOT UNIQUE (%d): %s' % (text.count(o), label))
    print('patched: ' + label)
    return text.replace(o, n)


def main():
    if not os.path.isfile(MASTER):
        raise SystemExit('母版不存在: ' + MASTER)
    text = io.open(MASTER, encoding='utf-8', newline='').read()

    # ---- 1) SHIFTS 常量旁新增真实班次词表 ----
    text = patch(text,
        "  var SHIFTS = ['全天', '早班', '晚班', '休息'];",
        "  var SHIFTS = ['全天', '早班', '晚班', '休息'];\n"
        "  /* 源表真实班次（保持原样展示，不归并为「全天」）*/\n"
        "  var REAL_SHIFTS = ['A', 'B', 'C', 'D', '白云', '白云C', '导购', '培训', '换表', '值班', '政务C', '年假'];",
        '新增 REAL_SHIFTS 词表')

    # ---- 2) rowShift：保留真实班次 + 「休」保留源表原词 ----
    text = patch(text,
        """  function rowShift(r) {
    var s = String(r.shift_code || '').trim();
    if (!s) return num(r.attendance_status) === 0 ? '休息' : '全天';
    if (SHIFTS.indexOf(s) >= 0) return s;
    if (/休/.test(s)) return '休息';
    if (/早/.test(s)) return '早班';
    if (/晚/.test(s)) return '晚班';
    return '全天';
  }""",
        """  function rowShift(r) {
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
  }""",
        'rowShift 保留真实班次')

    # ---- 3) state 增加 predicted 区段 ----
    text = patch(text,
        "  var state = S.state = { rows: [], days: [], source: 'local', loadedAt: null, error: '', cloudReady: false, seedMeta: null };",
        "  var state = S.state = { rows: [], predicted: [], days: [], source: 'local', loadedAt: null, error: '', cloudReady: false, seedMeta: null };",
        'state 增加 predicted 区段')

    # ---- 4) loadSeed：区分真实 rows 与预测 predicted_rows ----
    text = patch(text,
        """  /* 内置源表排班快照（源工作簿「排班表」）：未登录云端且本地无数据时兜底 */
  function loadSeed() {
    if (seedCache) return Promise.resolve(seedCache);
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(SEED_URL).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.rows || !j.rows.length) return null;
      var people = j.people || [];
      var rows = j.rows.map(function (r) {
        var p = people[r[1]] || [];
        return norm({
          work_date: r[0], person_name: p[0], side: p[1], employee_id: p[3],
          hall_code: r[2], hall_name: r[3], column65_value: r[3],
          shift_code: r[4], attendance_status: r[5],
          submit_status: 2, source: 2, remark: '源表「排班表」导入'
        });
      });
      var days = (j.days || []).map(function (d) {
        return { work_date: d[0], plan_date: d[1], headcount: d[2], status: 1 };
      });
      seedCache = { rows: rows, days: days, meta: j.meta || {} };
      return seedCache;
    }).catch(function () { return null; });
  }""",
        """  /* 内置源表排班快照（源工作簿「排班表」+「保险完成情况」）：未登录云端且本地无数据时兜底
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
  }""",
        'loadSeed 分离真实与预测')

    # ---- 5) S.load：载入预测区段 ----
    text = patch(text,
        """      var st = state;
      st.error = '';
      if (cloudReady()) {""",
        """      var st = state;
      st.error = '';
      st.predicted = [];
      if (cloudReady()) {""",
        'S.load 重置 predicted')

    text = patch(text,
        """        if (seed && seed.rows.length) {
          st.rows = seed.rows;
          st.days = seed.days;
          st.source = 'seed';
          st.seedMeta = seed.meta;
        }""",
        """        if (seed && seed.rows.length) {
          st.rows = seed.rows;
          st.days = seed.days;
          st.source = 'seed';
          st.seedMeta = seed.meta;
          /* 预测区段：与真实排班分离，仅供「明日排班」参考展示，不写入云端 */
          st.predicted = seed.predicted || [];
        }""",
        'S.load 载入预测区段')

    # ---- 6) 查询接口：rowsByDate 回落预测 + 新增 realRowsByDate / isPredictedDate ----
    text = patch(text,
        """  S.rowsByDate = function (date) {
    var d = dstr(date);
    return state.rows.filter(function (r) { return r.work_date === d; });
  };
  S.dates = function () {
    var seen = {}, out = [];
    state.rows.forEach(function (r) { if (r.work_date && !seen[r.work_date]) { seen[r.work_date] = 1; out.push(r.work_date); } });
    state.days.forEach(function (d) { if (d.work_date && !seen[d.work_date]) { seen[d.work_date] = 1; out.push(d.work_date); } });
    return out.sort();
  };""",
        """  /** 指定日期的排班行：真实排班优先，缺失时回落到预测行 */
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
  };""",
        '查询接口分离真实与预测')

    # ---- 7) sourceLabel 标注预测条数 ----
    text = patch(text,
        """    if (state.source === 'seed') {
      var w = state.seedMeta && state.seedMeta.window ? state.seedMeta.window.join(' ~ ') : '';
      return '内置源表排班快照' + (w ? '（' + w + '）' : '');
    }""",
        """    if (state.source === 'seed') {
      var w = state.seedMeta && state.seedMeta.window ? state.seedMeta.window.join(' ~ ') : '';
      var pc = (state.predicted || []).length;
      return '内置源表排班快照' + (w ? '（' + w + '）' : '')
        + (pc ? '｜含 ' + pc + ' 条系统预测（仅参考，未入库）' : '');
    }""",
        'sourceLabel 标注预测条数')

    # ---- 8) latestDate 只取真实排班（预测日不作为「最近数据日」）----
    text = patch(text,
        """  S.latestDate = function () {
    var ds = S.dates();
    return ds.length ? ds[ds.length - 1] : null;
  };""",
        """  S.latestDate = function () {
    /* 只取真实排班的最新日（预测日不计入） */
    var ds = [];
    state.rows.forEach(function (r) { if (r.work_date) ds.push(r.work_date); });
    ds = ds.sort();
    return ds.length ? ds[ds.length - 1] : null;
  };""",
        'latestDate 只取真实排班')

    # ---- 9) 管理端「导入源表排班到云端」：只回灌真实排班，排除预测 ----
    text = patch(text,
        """    if (!seed || !seed.rows || !seed.rows.length) { setMsg('未找到内置排班快照（assets/schedule_seed.json）。', 'err'); return; }
    var people = seed.people || [];
    setMsg('正在写入云端（' + seed.rows.length + ' 条）…', 'info');
    var ok = 0, fail = 0, firstErr = '';
    var CH = 200;
    for (var i = 0; i < seed.rows.length; i += CH) {
      var chunk = seed.rows.slice(i, i + CH).map(function (r) {""",
        """    if (!seed || !seed.rows || !seed.rows.length) { setMsg('未找到内置排班快照（assets/schedule_seed.json）。', 'err'); return; }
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
      var chunk = seedRows.slice(i, i + CH).map(function (r) {""",
        '管理端回灌排除预测行')

    io.open(MASTER, 'w', encoding='utf-8', newline='').write(text)
    print('母版已更新: ' + os.path.relpath(MASTER, ROOT).replace('\\', '/'))


if __name__ == '__main__':
    main()
