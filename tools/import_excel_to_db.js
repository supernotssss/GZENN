#!/usr/bin/env node
/* ============================================================
 * tools/import_excel_to_db.js —— 源工作簿 → 云数据库（WorkBuddy）
 * ------------------------------------------------------------
 * 目的：把「Excel → 数据库」的映射固化为项目内可复跑的链路（C3 可追溯），
 *      取代当前散落在项目外每日自动化脚本里的实现。
 *
 * 产出（upsert 载荷，字段名与云端表完全一致）：
 *   hall_schedules      ← 排班表 sheet
 *   hall_daily_perf     ← 个人每日表 sheet（11 项业务 + 当日创值）
 *   hall_monthly_target ← 营业厅个人完成 sheet（保险目标口径）
 *
 * 用法：
 *   # 1) 只生成载荷并做差异预览（默认，不写云端）
 *   node tools/import_excel_to_db.js --xlsx <路径> --dry-run
 *   # 2) 实际写入云端（需要管理员 token）
 *   set WB_ACCESS_TOKEN=... && node tools/import_excel_to_db.js --xlsx <路径> --apply
 *
 * 环境变量：
 *   WB_ENDPOINT / WB_PUBLISHABLE_KEY ：云数据库地址与 publishable key
 *   WB_ACCESS_TOKEN                  ：写操作所需的管理员 access_token
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const os = require('os');
const { loadSheet, loadSharedStrings, sheetMap } = require('../_check/xlsxread.js');

const args = process.argv.slice(2);
function argOf(n, d) { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; }
const APPLY = args.includes('--apply');
const XLSX = argOf('xlsx', process.env.DASHBOARD_SOURCE_XLSX || '');
const OUT_DIR = argOf('out', path.resolve(__dirname, '..', 'data'));
const ENDPOINT = (process.env.WB_ENDPOINT || '').replace(/\/+$/, '');
const PK = process.env.WB_PUBLISHABLE_KEY || '';
const TOKEN = process.env.WB_ACCESS_TOKEN || '';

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
const RAW_COL = 57;   // 当日创值（1-based）
const HALL_COL = 65;  // 当班营业厅（1-based）
const GUIDES = ['温静欣', '卢好意'];
/* 营业厅映射：源表「当班营业厅」原值 → hall_halls */
const HALLS = {
  '曙光路营业厅': { code: 'SGL', name: '曙光路' },
  '狮岭营业厅': { code: 'SL', name: '狮岭' },
  '凤凰营业厅': { code: 'FHN', name: '凤凰南' },
  '凤凰南路营业厅': { code: 'FHN', name: '凤凰南' }
};

function serialToISO(n) {
  const ms = Date.UTC(1899, 11, 30) + Math.round(n) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}
function num(v) { return typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : 0; }
function isWorkday(iso) {
  const d = new Date(iso + 'T00:00:00').getUTCDay();
  return d !== 0 && d !== 6;   // 仅周一~周五（与既有口径一致）
}
function unzip(xlsx) {
  const out = path.join(os.tmpdir(), 'gzxa_import_' + Date.now());
  fs.mkdirSync(out, { recursive: true });
  execFileSync(process.env.PYTHON_BIN || 'python',
    ['-c', 'import zipfile,sys;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', xlsx, out],
    { stdio: 'inherit' });
  return out;
}

async function dbUpsert(table, rows, onConflict) {
  if (!ENDPOINT || !PK) throw new Error('缺少 WB_ENDPOINT / WB_PUBLISHABLE_KEY');
  if (!TOKEN) throw new Error('缺少 WB_ACCESS_TOKEN：云端写操作需管理员 access_token（RLS 拒绝匿名写）');
  const url = ENDPOINT + '/.cloud/database/rest/' + table + (onConflict ? '?on_conflict=' + encodeURIComponent(onConflict) : '');
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'x-wb-webapp-access-key': PK,
      Authorization: 'Bearer ' + TOKEN,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify(rows)
  });
  const t = await r.text();
  if (!r.ok) throw new Error('写 ' + table + ' 失败 HTTP ' + r.status + ' ' + t.slice(0, 400));
  return t;
}

(async function main() {
  if (!XLSX || !fs.existsSync(XLSX)) {
    console.error('未找到 Excel：' + (XLSX || '(未提供 --xlsx)'));
    process.exit(2);
  }
  const dir = unzip(XLSX);
  const shared = loadSharedStrings(dir);
  const map = sheetMap(dir);

  /* ---------- 1. hall_schedules ← 排班表 ---------- */
  const schedRows = [];
  if (map['排班表']) {
    const rows = loadSheet(dir, map['排班表'], shared);
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i] || [];
      if (typeof r[0] !== 'number' || !r[1]) continue;
      const workDate = serialToISO(r[0]);
      const person = String(r[1]).trim();
      const hallRaw = typeof r[3] === 'string' ? r[3].trim() : '';
      const rest = !hallRaw || hallRaw === '/' || hallRaw === '-';
      const h = HALLS[hallRaw] || { code: '', name: hallRaw };
      schedRows.push({
        work_date: workDate,
        plan_date: null,                    // 由导入时补当天
        employee_id: 0,                     // ★ 需按 hall_employees.id 回填（云端员工表当前为空）
        person_name: person,
        side: GUIDES.includes(person) ? '导购端' : '营业员端',
        hall_code: h.code,
        hall_name: h.name,
        column65_value: hallRaw,
        shift_code: rest ? '休息' : '全天',
        attendance_status: rest ? 0 : 1,
        submit_status: 2,                   // 导入即视为已通过
        source: 2,                          // 2-批量导入
        remark: 'Excel 排班表导入'
      });
    }
  }

  /* ---------- 2. hall_daily_perf ← 个人每日表 ---------- */
  const perfRows = [];
  const personSheets = Object.keys(map).filter((n) => {
    if (n === '营业厅每日汇总' || n === '排班表') return false;
    const xml = fs.readFileSync(path.join(dir, 'xl', map[n]), 'utf8');
    const rc = (xml.match(/<row /g) || []).length;
    return rc > 300 && rc < 400;
  });
  for (const pname of personSheets) {
    const rows = loadSheet(dir, map[pname], shared);
    for (let i = 4; i < rows.length; i++) {
      const r = rows[i] || [];
      if (typeof r[0] !== 'number') continue;
      const workDate = serialToISO(r[0]);
      if (!isWorkday(workDate)) continue;      // 口径：仅工作日
      const rec = { work_date: workDate, person_name: pname.trim(), side: GUIDES.includes(pname) ? '导购端' : '营业员端' };
      let sum = 0;
      for (const [key, , cols] of ITEMS) {
        let s = 0;
        for (const c of cols) s += num(r[c - 1]);
        rec[key] = Math.round(s * 100) / 100;
        sum += rec[key];
      }
      const raw = num(r[RAW_COL - 1]);
      rec.raw_total = raw || Math.round(sum * 100) / 100;
      perfRows.push(rec);
    }
  }

  /* ---------- 3. hall_monthly_target ← 营业厅个人完成 ---------- */
  const targetRows = [];
  if (map['营业厅个人完成']) {
    const rows = loadSheet(dir, map['营业厅个人完成'], shared);
    rows.slice(3).forEach((r) => {
      const nm = r[0];
      if (typeof nm !== 'string' || !nm.trim()) return;
      for (let m = 0; m < 12; m++) {
        const v = num(r[7 + m * 15]);         // 保险目标列（每月 15 列一格）
        if (!v) continue;
        targetRows.push({ person_name: nm.trim(), year: 2026, month: m + 1, target: v });
      }
    });
  }

  /* ---------- 输出 / 写入 ---------- */
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const payload = {
    source: XLSX,
    generated_at: new Date().toISOString(),
    counts: {
      hall_schedules: schedRows.length,
      hall_daily_perf: perfRows.length,
      hall_monthly_target: targetRows.length
    },
    hall_schedules: schedRows,
    hall_daily_perf: perfRows,
    hall_monthly_target: targetRows
  };
  const f = path.join(OUT_DIR, 'excel_import_payload.json');
  fs.writeFileSync(f, JSON.stringify(payload), 'utf8');
  console.log('载荷已写入：' + f);
  console.log('  hall_schedules      ' + schedRows.length + ' 行');
  console.log('  hall_daily_perf     ' + perfRows.length + ' 行');
  console.log('  hall_monthly_target ' + targetRows.length + ' 行');

  if (!APPLY) {
    console.log('');
    console.log('DRY-RUN：未写入云端。确认载荷后加 --apply（需 WB_ACCESS_TOKEN）执行写入。');
    console.log('注意：hall_schedules.employee_id 需先按 hall_employees 回填（云端员工表当前为空）。');
    return;
  }
  if (!TOKEN) {
    console.error('缺少 WB_ACCESS_TOKEN：云端写操作会被 RLS 拒绝（实测 DATABASE_42501）。');
    process.exit(3);
  }
  const CHUNK = 500;
  for (const [table, rows, conflict] of [
    ['hall_schedules', schedRows, 'work_date,employee_id'],
    ['hall_daily_perf', perfRows, 'work_date,person_name'],
    ['hall_monthly_target', targetRows, 'person_name,year,month']
  ]) {
    if (!rows.length) { console.log('跳过 ' + table + '（无数据）'); continue; }
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      await dbUpsert(table, slice, conflict);
      console.log('  写入 ' + table + ' ' + (i + 1) + '~' + (i + slice.length));
    }
  }
  console.log('写入完成。');
})().catch((e) => {
  console.error('导入失败：' + (e && e.message ? e.message : e));
  process.exit(1);
});
