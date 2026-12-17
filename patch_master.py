# -*- coding: utf-8 -*-
"""对母版 HTML 做精确文本替换（保留 CRLF 行尾）。用法：python patch_master.py"""
import io, sys

MASTER = r"C:/Users/gzxa/WorkBuddy/spaces/2026_12_10_09-44-54/_archive/单文件完整版_含双端_2026-12-10.html"


def patch(text, old, new, label):
    old = old.replace("\n", "\r\n")
    new = new.replace("\n", "\r\n")
    if old not in text:
        if new in text:
            print("SKIP (already applied): " + label)
            return text
        raise SystemExit("NOT FOUND: " + label)
    if text.count(old) != 1:
        raise SystemExit("NOT UNIQUE (%d): %s" % (text.count(old), label))
    return text.replace(old, new)


# ---------------- 批量导入：云端写入 ----------------
OLD_BATCH = """    if ($('gxpSBatchBtn')) $('gxpSBatchBtn').onclick = function () {
      var lines = $('gxpSBatch').value.split('\\n').map(function (x) { return x.trim(); }).filter(Boolean);
      if (!lines.length) { setMsg('请先粘贴排班数据。', 'err'); return; }
      if (lines.length > 500) { setMsg('单次不得超过 500 行。', 'err'); return; }
      var tomorrow = tomorrowISO(), seen = {}, bad = 0, added = 0;
      lines.forEach(function (ln, i) {
        var a = ln.split(',').map(function (x) { return x.trim(); });
        var hi = a.length >= 3 ? hallByText(a[2]) : null;
        if (i === 0 && /当班营业厅|hall_code/i.test(a[2] || '')) return; // 允许表头
        if (a.length < 5 || a[0] !== tomorrow || !hi || !ST.employees.some(function (e) { return e.person_name === a[1]; })) { bad++; return; }
        var key = a[0] + '|' + a[1]; if (seen[key]) return; seen[key] = 1;
        var emp = ST.employees.find(function (e) { return e.person_name === a[1]; }) || {};
        ST.schedules.unshift({ id: 'S' + Date.now() + Math.random().toString(36).slice(2, 6), work_date: a[0], plan_date: todayISO(),
          employee_id: num(emp.employee_id) || 0, person_name: a[1], side: emp.side || '', hall_code: hi.hall_code,
          hall_name: hi.hall_name, column65_value: hi.column65_value, shift_code: a[3],
          attendance_status: num(a[4]) === 1 ? 1 : 0, submit_status: 1, source: 2,
          submitter_user_id: (me() || {}).user_id || '', remark: '' });
        added++;
      });
      var purged = pruneSchedules(); persist(); log('schedule.batch', 'schedule', null, { added: added, invalid: bad, purged_rows: purged });
      setMsg('批量导入完成：成功 ' + added + ' 条，格式错误 ' + bad + ' 条，清除超期 ' + purged + ' 条。', bad ? 'info' : 'ok'); render();
    };"""

NEW_BATCH = """    if ($('gxpSBatchBtn')) $('gxpSBatchBtn').onclick = async function () {
      var lines = $('gxpSBatch').value.split('\\n').map(function (x) { return x.trim(); }).filter(Boolean);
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
    };"""

# ---------------- 审核通过/驳回：云端更新 ----------------
OLD_REVIEW = """        r.submit_status = reject ? 3 : 2; r.reviewer_user_id = (me() || {}).user_id || ''; r.reviewed_at = new Date().toISOString(); r.remark = remark;
        persist(); log(reject ? 'schedule.reject' : 'schedule.approve', 'schedule', r.id, { remark: remark });
        setMsg(reject ? '已驳回排班。' : '已通过排班。', 'ok'); render();"""

NEW_REVIEW = """        r.submit_status = reject ? 3 : 2; r.reviewer_user_id = (me() || {}).user_id || ''; r.reviewed_at = new Date().toISOString(); r.remark = remark;
        persist(); log(reject ? 'schedule.reject' : 'schedule.approve', 'schedule', r.id, { remark: remark });
        if (useCloud()) {
          var sr = await cloudWriteSchedule(r, 'update');
          if (!sr.ok && !sr.skipped) setMsg('云端更新失败（' + sr.reason + '），本地状态已变更。', 'err');
        }
        notifySchedule();
        setMsg(reject ? '已驳回排班。' : '已通过排班。', 'ok'); render();"""

# ---------------- 删除：云端删除 ----------------
OLD_DEL = """    document.querySelectorAll('[data-sdel]').forEach(function (b) { b.onclick = function () {
      if (!window.confirm('确认删除该排班？删除将写入审计日志。')) return;
      var i = ST.schedules.findIndex(function (x) { return String(x.id) === b.dataset.sdel; });
      if (i >= 0) { var r = ST.schedules.splice(i, 1)[0]; log('schedule.delete', 'schedule', r.id, { work_date: r.work_date }); persist(); setMsg('已删除。', 'ok'); render(); }
    }; });"""

NEW_DEL = """    document.querySelectorAll('[data-sdel]').forEach(function (b) { b.onclick = async function () {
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
    }; });"""

# ---------------- 导出：供排班数据层使用 ----------------
OLD_EXPORT = """  G.getState = function () { return ST; };
  G.validatePerf = validatePerf;"""

NEW_EXPORT = """  G.getState = function () { return ST; };
  G.validatePerf = validatePerf;
  /* 供排班数据层 / 排班页判断云端是否就绪 */
  G.isCloudReady = function () { return useCloud(); };
  G.scheduleRows = function () { return (ST.schedules || []).slice(); };
  G.refreshSchedule = function () { return syncCloud(); };"""

# ---------------- syncCloud：读取后端员工主数据 ----------------
OLD_EMP = """      var p = await cloud.database.from('hall_user_profiles').select('user_id,employee_id,role,status').eq('user_id', session.user.id).maybeSingle();
      if (!p.error && p.data && p.data.role === 2) ST.demoUser = null;
      persist();"""

NEW_EMP = """      var e = await cloud.database.from('hall_employees').select('id,employee_no,person_name,side,default_hall_code,status').limit(500);
      if (!e.error && Array.isArray(e.data) && e.data.length) {
        ST.employees = e.data.map(function (x) {
          return { employee_id: num(x.id), employee_no: x.employee_no || '', person_name: x.person_name || '',
            side: x.side || '', default_hall_code: x.default_hall_code || 'FHN', status: num(x.status) || 1 };
        });
      }
      var p = await cloud.database.from('hall_user_profiles').select('user_id,employee_id,role,status').eq('user_id', session.user.id).maybeSingle();
      if (!p.error && p.data && p.data.role === 2) ST.demoUser = null;
      persist();
      notifySchedule();"""

# ---------------- 审核处理器改为 async ----------------
OLD_REVIEW_H = """    document.querySelectorAll('[data-sreview],[data-sreject]').forEach(function (b) {
      b.onclick = function () {
        var r = ST.schedules.find(function (x) { return String(x.id) === (b.dataset.sreview || b.dataset.sreject); }); if (!r) return;"""

NEW_REVIEW_H = """    document.querySelectorAll('[data-sreview],[data-sreject]').forEach(function (b) {
      b.onclick = async function () {
        var r = ST.schedules.find(function (x) { return String(x.id) === (b.dataset.sreview || b.dataset.sreject); }); if (!r) return;"""

if __name__ == "__main__":
    with io.open(MASTER, encoding="utf-8", newline="") as f:
        t = f.read()
    t = patch(t, OLD_BATCH, NEW_BATCH, "batch-import")
    t = patch(t, OLD_REVIEW_H, NEW_REVIEW_H, "review-handler-async")
    t = patch(t, OLD_REVIEW, NEW_REVIEW, "review")
    t = patch(t, OLD_DEL, NEW_DEL, "delete")
    t = patch(t, OLD_EXPORT, NEW_EXPORT, "export")
    t = patch(t, OLD_EMP, NEW_EMP, "syncCloud-employees")
    with io.open(MASTER, "w", encoding="utf-8", newline="") as f:
        f.write(t)
    print("PATCH OK")
