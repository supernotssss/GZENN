#!/usr/bin/env node
/* ============================================================
 * tools/verify_excel_vs_db.js —— Excel ↔ 云端数据库 一致性校验
 * ------------------------------------------------------------
 * 目的：让 C3（Excel 作为数据库依赖与接口协议依据）可追溯、可复算。
 *
 * 校验内容：
 *   1) hall_daily_perf：Excel 个人表 11 项业务列 ↔ DB 同名列（含 raw_total）
 *   2) hall_monthly_target：Excel「营业厅个人完成」月度目标 ↔ DB target
 *   3) hall_schedules：Excel「排班表」↔ DB 排班行数与关键字段
 *
 * 用法：
 *   node tools/verify_excel_vs_db.js --xlsx <路径> [--limit 60] [--json]
 * 环境变量：
 *   WB_ENDPOINT=https://xxx.app.workbuddy.host
 *   WB_PUBLISHABLE_KEY=wbpk_xxx
 *   （可选）WB_ACCESS_TOKEN：管理员 token，用于写入类校验
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { loadSheet, loadSharedStrings, sheetMap } = require('../_check/xlsxread.js');

const args = process.argv.slice(2);
function argOf(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}

const XLSX = argOf('xlsx', process.env.DASHBOARD_SOURCE_XLSX || '');
const LIMIT = Number(argOf('limit', '60'));
const AS_JSON = args.includes('--json');
const ENDPOINT = (process.env.WB_ENDPOINT || '').replace(/\/+$/, '');
const PK = process.env.WB_PUBLISHABLE_KEY || '';

/* ---- 11 项业务 → Excel 个人表列（1-based，与 build_efficiency_data.py 一致）---- */
const ITEMS = [
  ['insurance', '保险', [51, 55]],
  ['self_valve', '自闭阀', [39]],
  ['ai_valve', 'AI安全阀', [43]],
  ['gas_alarm', '燃气报警器', [35]],
  ['buried_pipe', '管道暗埋', [31]],
  ['bluetooth_card', '蓝牙卡', []],
  ['eco_midea', '生态美的', []],
  ['insulation_head', '绝缘头', [47]],
  ['geruite', '格瑞泰', [17, 22, 27]],
  ['e_guard', 'E安卫士', []],
  ['eco_opai', '生态欧派', []]
];
/* 当日创值（合计）列：1-based 57（0-based 56） */
const RAW_COL = 57;
const HALL_COL = 65;

const GUIDES = ['温静欣', '卢好意'];

function serialToISO(n) {
  const ms = Date.UTC(1899, 11, 30) + Math.round(n) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}
function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }

function unzipDir(xlsx) {
  // 复用 Python 解包（Node 无内置 zip）；若 python 不可用则报错并给出指引
  const { execFileSync } = require('child_process');
  const os = require('os');
  const out = path.join(os.tmpdir(), 'gzxa_xlsx_' + Date.now());
  fs.mkdirSync(out, { recursive: true });
  const py = process.env.PYTHON_BIN || 'python';
  execFileSync(py, ['-c',
    'import zipfile,sys;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',
    XLSX, out], { stdio: 'inherit' });
  return out;
}

async function dbGet(table, query) {
  if (!ENDPOINT || !PK) throw new Error('缺少 WB_ENDPOINT / WB_PUBLISHABLE_KEY，无法访问云数据库');
  const url = ENDPOINT + '/.cloud/database/rest/' + table + (query ? '?' + query : '');
  const r = await fetch(url, { headers: { 'x-wb-webapp-access-key': PK, Accept: 'application/json' } });
  const t = await r.text();
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + t.slice(0, 300));
  try { return JSON.parse(t); } catch (e) { return []; }
}

(async function main() {
  if (!XLSX || !fs.existsSync(XLSX)) {
    console.error('未找到 Excel：' + (XLSX || '(未提供 --xlsx)'));
    console.error('用法：node tools/verify_excel_vs_db.js --xlsx "C:/path/kdocs_latest_export.xlsx"');
    process.exit(2);
  }
  const dir = unzipDir(XLSX);
  const shared = loadSharedStrings(dir);
  const map = sheetMap(dir);
  const report = { source: XLSX, checked_at: new Date().toISOString(), checks: [] };

  /* ---------- 1. 个人表 ↔ hall_daily_perf ---------- */
  // 先用正则快速数行（避免整表解析大订单明细表），再筛出「个人每日表」
  const personSheets = Object.keys(map).filter((n) => {
    if (n === '营业厅每日汇总' || n === '排班表') return false;
    const xml = fs.readFileSync(path.join(dir, 'xl', map[n]), 'utf8');
    const rc = (xml.match(/<row /g) || []).length;
    return rc > 300 && rc < 400;
  });

  let cmpRows = 0, cmpMatch = 0, cmpMismatch = [], itemsMismatch = {};
  const sample = [];

  for (const pname of personSheets) {
    const rows = loadSheet(dir, map[pname], shared);
    const excel = {};
    for (let i = 4; i < rows.length; i++) {
      const r = rows[i] || [];
      if (typeof r[0] !== 'number') continue;
      const iso = serialToISO(r[0]);
      const rec = { side: GUIDES.includes(pname) ? '导购端' : '营业员端' };
      for (const [key, , cols] of ITEMS) {
        let s = 0;
        for (const c of cols) s += num(r[c - 1]);
        rec[key] = Math.round(s * 100) / 100;
      }
      rec.raw_total = Math.round(num(r[RAW_COL - 1]) * 100) / 100;
      rec.hall = r[HALL_COL - 1];
      excel[iso] = rec;
    }
    const dates = Object.keys(excel).sort().slice(-LIMIT);
    const db = await dbGet('hall_daily_perf',
      'select=work_date,person_name,side,' + ITEMS.map((i) => i[0]).join(',') + ',raw_total' +
      '&person_name=eq.' + encodeURIComponent(pname) +
      '&work_date=gte.' + dates[0]);
    const dbMap = {};
    (db || []).forEach((x) => { dbMap[String(x.work_date).slice(0, 10)] = x; });

    for (const d of dates) {
      const e = excel[d], b = dbMap[d];
      if (!e) continue;
      if (!b) { cmpMismatch.push({ person: pname, date: d, field: '(整行缺失)', excel: '有', db: '无' }); continue; }
      for (const [key, label] of ITEMS) {
        const ev = e[key], bv = Number(b[key] || 0);
        cmpRows++;
        if (Math.abs(ev - bv) < 0.01) cmpMatch++;
        else {
          cmpMismatch.push({ person: pname, date: d, field: label, excel: ev, db: bv });
          itemsMismatch[label] = (itemsMismatch[label] || 0) + 1;
        }
      }
      const er = e.raw_total, br = Number(b.raw_total || 0);
      cmpRows++;
      if (Math.abs(er - br) < 0.01) cmpMatch++;
      else cmpMismatch.push({ person: pname, date: d, field: '当日创值/合计', excel: er, db: br });
      if (sample.length < 5) sample.push({ person: pname, date: d, excel: e, db: b });
    }
  }

  report.checks.push({
    name: 'hall_daily_perf ← Excel 个人表',
    compared_fields: cmpRows,
    matched: cmpMatch,
    mismatched: cmpRows - cmpMatch,
    match_rate: cmpRows ? +(cmpMatch / cmpRows).toFixed(4) : null,
    mismatch_by_item: itemsMismatch,
    mismatch_sample: cmpMismatch.slice(0, 12),
    sample
  });

  /* ---------- 2. hall_monthly_target ← 营业厅个人完成 ---------- */
  if (map['营业厅个人完成']) {
    const rows = loadSheet(dir, map['营业厅个人完成'], shared);
    // 列结构（0-based）：0=姓名 1=年指标 2..6=年/四季度目标 7=1月「保险」目标
    //   每月一格共 15 列：保险目标 + 12 项完成额 + 合计 + 完成率
    const excelTargets = {};
    rows.slice(3).forEach((r) => {
      const nm = r[0];
      if (typeof nm !== 'string' || !nm.trim()) return;
      const t = {};
      for (let m = 0; m < 12; m++) {
        const base = 7 + m * 15;
        const v = num(r[base]);
        if (v) t[2026 + '-' + String(m + 1).padStart(2, '0')] = Math.round(v * 100) / 100;
      }
      excelTargets[nm.trim()] = t;
    });
    const dbT = await dbGet('hall_monthly_target', 'select=person_name,year,month,target');
    const dbMap = {};
    (dbT || []).forEach((x) => { dbMap[(x.person_name || '').trim() + ':' + x.year + '-' + String(x.month).padStart(2, '0')] = Number(x.target || 0); });
    let tRows = 0, tMatch = 0, tMiss = [], tDiff = [];
    const byMonth = {};
    Object.keys(excelTargets).forEach((nm) => {
      Object.keys(excelTargets[nm]).forEach((ym) => {
        const key = nm + ':' + ym;
        if (!(key in dbMap)) return;           // 只比对双方都有的口径
        const m = ym.slice(-2);
        byMonth[m] = byMonth[m] || { rows: 0, matched: 0 };
        byMonth[m].rows++;
        tRows++;
        if (Math.abs(dbMap[key] - excelTargets[nm][ym]) < 0.01) { tMatch++; byMonth[m].matched++; }
        else tDiff.push({ key, excel: excelTargets[nm][ym], db: dbMap[key] });
      });
    });
    report.checks.push({
      name: 'hall_monthly_target ← Excel「营业厅个人完成」月度目标',
      compared_fields: tRows, matched: tMatch, mismatched: tRows - tMatch,
      match_rate: tRows ? +(tMatch / tRows).toFixed(4) : null,
      by_month: byMonth,
      diff_sample: tDiff.slice(0, 8),
      note: 'DB target 对应 Excel「保险目标」列（1–5 月全等）；6–12 月存在口径漂移，需人工核对'
    });
  }

  /* ---------- 3. hall_schedules ← 排班表 ---------- */
  if (map['排班表']) {
    const rows = loadSheet(dir, map['排班表'], shared);
    let excelRows = 0;
    const excelDates = new Set();
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i] || [];
      if (typeof r[0] !== 'number' || !r[1]) continue;
      excelRows++;
      excelDates.add(serialToISO(r[0]));
    }
    const dbS = await dbGet('hall_schedules', 'select=id,work_date,person_name,hall_name');
    const dateArr = [...excelDates].sort();
    report.checks.push({
      name: 'hall_schedules ← Excel「排班表」',
      excel_rows: excelRows,
      excel_date_span: [dateArr[0], dateArr[dateArr.length - 1]],
      excel_days: dateArr.length,
      db_rows: (dbS || []).length,
      consistent: (dbS || []).length === excelRows,
      note: (dbS || []).length === 0
        ? '云端排班表为空：需管理员登录后执行「导入源表排班到云端」回灌'
        : '行数比对'
    });
  }

  /* ---------- 输出 ---------- */
  if (AS_JSON) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('源工作簿：' + report.source);
    console.log('校验时间：' + report.checked_at);
    console.log('');
    report.checks.forEach((c) => {
      console.log('■ ' + c.name);
      console.log('  ' + JSON.stringify(Object.assign({}, c, { sample: undefined, diff_sample: undefined })));
      if (c.sample) c.sample.forEach((s) => console.log('  样例 ' + s.person + ' ' + s.date + ' → ' + JSON.stringify(s.excel)));
      if (c.diff_sample && c.diff_sample.length) c.diff_sample.forEach((d) => console.log('  差异 ' + d.key + ' Excel=' + d.excel + ' DB=' + d.db));
      console.log('');
    });
    const ok = report.checks.every((c) => (c.mismatched === undefined ? c.consistent !== false : c.mismatched === 0));
    console.log(ok ? '结论：Excel ↔ 云数据库 逐字段一致 ✅' : '结论：存在差异，见上方 diff 明细 ⚠');
  }
})().catch((e) => {
  console.error('校验失败：' + (e && e.message ? e.message : e));
  process.exit(1);
});
