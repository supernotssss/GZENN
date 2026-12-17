#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
tools/build_schedule_source.py —— 从源工作簿提取「真实排班」（含完整班次）

数据源与口径（2026-12-17 核实）
--------------------------------
源工作簿 kdocs_latest_export.xlsx 中有三张互补的排班相关表：

  1)「排班表」          日期 / 人员 / 辅助列 / **当班营业厅** / 周数 / 月份
        → 唯一权威的**营业厅归属**（曙光路 / 狮岭 / 凤凰 / "/"=休息）
        → 覆盖 2026-01-01 ~ 2026-12-16，4154 行

  2)「保险完成情况」    每月一个区段：A 列 "N月" 标记，表头行为日期，人员行的
                        单元格 = 当日业绩数字，**或班次标记**（休 / C / 白云 / 导购 / 培训 / 换表）
        → 唯一权威的**班次标记**（含 C 班、白云班、后台/外拓任务）
        → 12 月区段覆盖到 12-15（含班次标记），12-16 及以后为 0（未填）

  3) 13 张个人每日表     第 65 列「当班营业厅」→ 人日级厅归属（与 1) 交叉验证用）

合并规则
--------
  - 营业厅归属 ← 「排班表」（权威）
  - 班次       ← 「保险完成情况」的班次标记（休/C/白云/导购/培训/换表）
                 与「排班表」的 "/" 休息标记合并；两者冲突时以「保险完成情况」为准
                 （它带 C/白云等更细的班次信息）
  - 未标记     → 全天（attendance_status=1）

输出
----
  _archive/schedule_real.json   真实排班（供站点 / 云端回灌）
  含 meta 记录两个源的覆盖范围与口径说明。

用法
----
  python tools/build_schedule_source.py --xlsx "<源工作簿绝对路径>" [--out _archive/schedule_real.json]
"""

import argparse
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
XLSXREAD = os.path.join(ROOT, '_check', 'xlsxread.js')

SHEET_SCHED = '排班表'        # 营业厅归属
SHEET_INS = '保险完成情况'     # 班次标记

# 「保险完成情况」的班次标记词表（实测全年：休/C/白云/导购/培训/换表）
# 2026-12-17 补充：管理员实际排班使用 A/B/C/D 班次字母（源表当时只标注了 C）
SHIFT_TOKENS = {'休', 'A', 'B', 'C', 'D', '白云', '导购', '培训', '换表', '白云C'}

# 人工补充排班文件（优先级高于源工作簿）
OVERRIDES = os.path.join(ROOT, 'data', 'schedule_overrides.json')

# 营业厅 → hall_code
HALL_MAP = {
    '曙光路营业厅': ('SGL', '曙光路'),
    '狮岭营业厅': ('SL', '狮岭'),
    '凤凰营业厅': ('FHN', '凤凰'),
    '凤凰南路营业厅': ('FHN', '凤凰南'),
}


def _node_dump(dirpath, out_json, dumps):
    """借助项目自带 xlsxread.js 解析（与其它工具同一套解析逻辑）"""
    js = r"""
const path=require('path');
const {loadSheet,loadSharedStrings,sheetMap}=require(process.argv[2]);
const DIR=process.argv[3], OUT=process.argv[4], SPEC=process.argv[5];
const shared=loadSharedStrings(DIR), map=sheetMap(DIR);
const spec=JSON.parse(SPEC);
const out={};
for(const item of spec){
  if(!map[item.sheet]){ console.error('SHEET NOT FOUND: '+item.sheet); process.exit(3); }
  const rows=loadSheet(DIR,map[item.sheet],shared);
  out[item.key]=rows.map(r=> r.map(v=> (typeof v==='number')?v:(v==null?null:String(v))));
}
require('fs').writeFileSync(OUT, JSON.stringify(out));
console.log('dumped '+Object.keys(out).join(','));
"""
    js_path = os.path.join(tempfile.gettempdir(), 'wb_build_sched_dump.js')
    io.open(js_path, 'w', encoding='utf-8', newline='\n').write(js)
    spec = [{'sheet': SHEET_SCHED, 'key': 'sched'}, {'sheet': SHEET_INS, 'key': 'ins'}]
    cmd = ['node', js_path, XLSXREAD, dirpath, out_json, json.dumps(spec)]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit('解析失败: ' + (p.stderr or p.stdout))
    with io.open(out_json, encoding='utf-8') as f:
        return json.load(f)


def serial2iso(n):
    import datetime
    return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(n))).isoformat()


def num(v):
    return float(v) if isinstance(v, (int, float)) else 0.0


def extract(xlsx_path):
    if not os.path.isfile(xlsx_path):
        raise SystemExit('源工作簿不存在: ' + xlsx_path)
    d = os.path.join(tempfile.gettempdir(), 'wb_build_sched_dump')
    if os.path.exists(d):
        import shutil
        shutil.rmtree(d)
    os.makedirs(d)
    with zipfile.ZipFile(xlsx_path) as z:
        z.extractall(d)

    out_json = os.path.join(tempfile.gettempdir(), 'wb_build_sched_rows.json')
    data = _node_dump(d, out_json, None)

    # ---------- 1) 「排班表」→ 营业厅归属 ----------
    hall_rows = {}
    for r in data['sched'][1:]:
        if not r or len(r) < 4 or not isinstance(r[0], (int, float)):
            continue
        day = serial2iso(r[0])
        name = str(r[1] or '').strip()
        if not name:
            continue
        hall_raw = str(r[3] or '').strip()
        rest = (hall_raw in ('', '/'))
        hall = HALL_MAP.get(hall_raw, ('', hall_raw if not rest else ''))
        hall_rows.setdefault(day, {})[name] = {
            'hall_code': '' if rest else hall[0],
            'hall_name': '' if rest else hall[1],
            'rest': rest,
            'hall_raw': hall_raw,
        }

    # ---------- 2) 「保险完成情况」→ 班次标记 ----------
    rows = data['ins']
    # 月份区段以 A 列="姓名" 的表头行为界（实测 idx 1/16/31/.../164），
    # 人员行 = 表头行+1 .. 下一区段表头行-1
    hdr_idx = [i for i, r in enumerate(rows)
               if r and str(r[0] or '').strip() == '姓名']
    marks = {}
    for k, hi in enumerate(hdr_idx):
        hdr = rows[hi] or []
        dates = []
        for j in range(2, len(hdr)):
            if isinstance(hdr[j], (int, float)):
                d = serial2iso(hdr[j])
                if not d.startswith('1900'):        # 过滤表尾「合计」行的杂值列
                    dates.append((j, d))
        next_hi = hdr_idx[k + 1] if k + 1 < len(hdr_idx) else len(rows)
        for i in range(hi + 1, next_hi):
            r = rows[i] if i < len(rows) else None
            if not r:
                continue
            name = str(r[0] or '').strip()
            if not name or name in ('合计：', '姓名'):
                continue
            for j, day in dates:
                if j >= len(r):
                    continue
                v = r[j]
                if isinstance(v, str):
                    s = v.strip()
                    if s in SHIFT_TOKENS:
                        marks.setdefault(day, {})[name] = s

    # ---------- 3) 合并 ----------
    merged = {}
    for day, people in hall_rows.items():
        for name, info in people.items():
            shift = marks.get(day, {}).get(name)
            if shift is None:
                shift = '休' if info['rest'] else '全天'
            elif shift == '休':
                info['rest'] = True
            att = 0 if shift == '休' else 1
            merged[(day, name)] = {
                'work_date': day,
                'person_name': name,
                'hall_code': info['hall_code'],
                'hall_name': info['hall_name'],
                'hall_raw': info['hall_raw'],
                'shift_code': shift,
                'attendance_status': att,
            }

    # ---- 人工补充排班（覆盖源表同日期同人的记录）----
    override_meta = []
    if os.path.isfile(OVERRIDES):
        ov = json.load(io.open(OVERRIDES, encoding='utf-8'))
        for day, blk in ov.items():
            if not isinstance(blk, dict) or day.startswith('_'):
                continue
            rows = blk.get('rows') or []
            for it in rows:
                nm = str(it.get('person_name') or '').strip()
                if not nm:
                    continue
                key = (day, nm)
                hall_code = it.get('hall_code') or ''
                hall_name = it.get('hall_name') or ''
                shift = it.get('shift_code') or '全天'
                att = 0 if shift in ('休', '休息') else 1
                merged[key] = {
                    'work_date': day,
                    'person_name': nm,
                    'hall_code': '' if att == 0 else hall_code,
                    'hall_name': '' if att == 0 else hall_name,
                    'hall_raw': hall_name,
                    'shift_code': shift,
                    'attendance_status': att,
                    'source': '人工补充',
                    'tentative': bool(it.get('tentative')),
                    'remark': it.get('remark') or '',
                }
            override_meta.append({'date': day, 'rows': len(rows),
                                   'source': blk.get('source') or '人工补充',
                                   'tentative': sum(1 for x in rows if x.get('tentative'))})

    # 只保留营业厅归属与班次都明确的日期（源表「排班表」覆盖到 12-16）
    rows_out = []
    for (day, name), v in sorted(merged.items()):
        rows_out.append(v)

    shift_stat = {}
    for r in rows_out:
        shift_stat[r['shift_code']] = shift_stat.get(r['shift_code'], 0) + 1

    days = sorted({r['work_date'] for r in rows_out})
    shift_days = sorted({d for d, ppl in marks.items() if ppl})
    meta = {
        'source': '源工作簿「排班表」（营业厅归属）+「保险完成情况」（班次标记）',
        'hall_range': [days[0], days[-1]] if days else None,
        'shift_range': [shift_days[0], shift_days[-1]] if shift_days else None,
        'rows': len(rows_out),
        'people': len({r['person_name'] for r in rows_out}),
        'days': len(days),
        'shift_tokens': sorted({r['shift_code'] for r in rows_out}),
        'shift_stat': shift_stat,
        'note': ('营业厅归属以「排班表」为准；班次标记取自「保险完成情况」（休/C/白云/导购/培训/换表）。'
                 '未标记日期视为「全天」。「排班表」覆盖到 %s，「保险完成情况」班次覆盖到 %s，'
                 '之后需由管理员排班或系统预测。'
                 % (days[-1] if days else '-', shift_days[-1] if shift_days else '-')),
        'overrides': override_meta,
        'generated_at': None,
    }
    return rows_out, meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--xlsx', required=True, help='源工作簿绝对路径')
    ap.add_argument('--out', default=os.path.join(ROOT, '_archive', 'schedule_real.json'))
    args = ap.parse_args()

    rows_out, meta = extract(args.xlsx)
    meta['generated_at'] = __import__('datetime').datetime.now().isoformat(timespec='seconds')

    print('=== 真实排班提取 ===')
    print('  行数 %d | 人数 %d | 天数 %d' % (meta['rows'], meta['people'], meta['days']))
    print('  营业厅覆盖: %s ~ %s' % (meta['hall_range'][0], meta['hall_range'][1]))
    print('  班次覆盖  : %s ~ %s' % (meta['shift_range'][0], meta['shift_range'][1]))
    print('  班次词表  : %s' % ', '.join(meta['shift_tokens']))
    print('  班次分布  :')
    for k in sorted(meta['shift_stat'], key=lambda x: -meta['shift_stat'][x]):
        print('    %-8s %d' % (k, meta['shift_stat'][k]))

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with io.open(args.out, 'w', encoding='utf-8') as f:
        json.dump({'meta': meta, 'rows': rows_out}, f, ensure_ascii=False, separators=(',', ':'))
    print('\n已写出 %s (%d bytes)' % (args.out, os.path.getsize(args.out)))

    # 最近 5 天的明细
    print('\n=== 最近 5 天明细 ===')
    by = {}
    for r in rows_out:
        by.setdefault(r['work_date'], []).append(r)
    for day in sorted(by)[-5:]:
        print('  %s:' % day)
        for r in sorted(by[day], key=lambda x: x['person_name']):
            print('    %-6s %-10s %-6s att=%d' % (r['person_name'],
                  r['hall_name'] or '—', r['shift_code'], r['attendance_status']))


if __name__ == '__main__':
    main()
