# -*- coding: utf-8 -*-
"""母版 HTML 的多行精确替换（保留 CRLF）。用法：python patch_master2.py"""
import io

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


# ---------- 1. 重新注入排班数据层（覆盖旧版本） ----------
def reinject_module(text):
    marker = '/* ===== GZXA_SCHEDULE_MODULE ===== */'
    mod = io.open(r"C:/Users/gzxa/WorkBuddy/spaces/2026_12_10_09-44-54/_archive/schedule_module.js",
                  encoding='utf-8', newline='').read().strip().replace('\n', '\r\n')
    start = text.find('<script>\r\n' + marker)
    if start < 0:
        raise SystemExit('schedule module script block not found')
    end = text.find('</script>', start)
    if end < 0:
        raise SystemExit('schedule module end not found')
    new_block = '<script>\r\n' + marker + '\r\n' + mod + '\r\n'
    return text[:start] + new_block + text[end:]


# ---------- 2. 管理员端：新增「导入源表排班到云端」 ----------
OLD_ADMIN_BAR = """      '<div class="gxp-daybar"><b>明日 ' + tomorrow + '</b><span>' + (hasTomorrow ? '已生成' : '未生成') + ' · ' + summary + '</span>' +
        '<button class="gxp-btn sm pri" id="gxpSGen">' + (hasTomorrow ? '重新生成明日' : '生成明日排班') + '</button></div>' +"""

NEW_ADMIN_BAR = """      '<div class="gxp-daybar"><b>明日 ' + tomorrow + '</b><span>' + (hasTomorrow ? '已生成' : '未生成') + ' · ' + summary + '</span>' +
        '<button class="gxp-btn sm pri" id="gxpSGen">' + (hasTomorrow ? '重新生成明日' : '生成明日排班') + '</button>' +
        '<button class="gxp-btn sm" id="gxpSImport">导入源表排班到云端</button></div>' +
      '<div class="gxp-note">「导入源表排班到云端」读取站点内置的源工作簿「排班表」快照（日期 / 人员 / 当班营业厅，最近 ' + PAST_DAYS + ' 天），' +
        '以管理员身份写入云端 hall_schedules / hall_schedule_days；写入后「排班看板」页面即显示最新排班，前端与后端一致。</div>' +"""

OLD_IMPORT_FN = """  function notifySchedule() {"""

NEW_IMPORT_FN = """  /* 管理员：把内置源表排班快照写入云端 hall_schedules / hall_schedule_days */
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
    setMsg('正在写入云端（' + seed.rows.length + ' 条）…', 'info');
    var ok = 0, fail = 0, firstErr = '';
    var CH = 200;
    for (var i = 0; i < seed.rows.length; i += CH) {
      var chunk = seed.rows.slice(i, i + CH).map(function (r) {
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
      var res = await cloud.database.from('hall_schedules').insert(chunk);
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
        var dres = await cloud.database.from('hall_schedule_days').insert(dchunk);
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
  function notifySchedule() {"""

OLD_BIND_IMPORT = """    if ($('gxpSAdd')) $('gxpSAdd').onclick = async function () {"""

NEW_BIND_IMPORT = """    if ($('gxpSImport')) $('gxpSImport').onclick = function () { importSeedToCloud(); };
    if ($('gxpSAdd')) $('gxpSAdd').onclick = async function () {"""

if __name__ == "__main__":
    with io.open(MASTER, encoding="utf-8", newline="") as f:
        t = f.read()
    t = reinject_module(t)
    print("module reinjected")
    t = patch(t, OLD_ADMIN_BAR, NEW_ADMIN_BAR, "admin-bar")
    t = patch(t, OLD_IMPORT_FN, NEW_IMPORT_FN, "import-fn")
    t = patch(t, OLD_BIND_IMPORT, NEW_BIND_IMPORT, "import-bind")
    with io.open(MASTER, "w", encoding="utf-8", newline="") as f:
        f.write(t)
    print("PATCH OK")
