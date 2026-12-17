#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
tools/fix_monthly_target.py —— 从源工作簿重建「个人月度指标」并回灌云端

背景（2026-12-17 定位的 P0 数据缺陷）
--------------------------------------
云端表 hall_monthly_target 的 target 列，本应存「营业厅个人完成」工作表里
每个月的「X月目标」列（H / W / AL / BA / BP / CE / CT / DI / DX / EM / FB / FY
每格 15 列：目标 + 12 项分项 + 合计 + 完成率）。

但每日自动化的 gen_cloud_inc.py / build_inc_*.py 会把 dashboard_data.json 的
targets 原样 upsert 进来 —— 而那个 targets 是「当月实际业绩」形态（例如
高韵甜 9 月存 264,825 实际业绩，源表 9 月目标是 250,000），于是 6~11 月的
指标被写成了实际业绩，全员全年指标只剩 1,494 万（正确应为 2,548 万）。

本工具：
  1. 直接解析源工作簿「营业厅个人完成」，取每人每月「X月目标」列（真实指标）
  2. 打印新旧对照（确认修复效果）
  3. --apply 时 upsert 到云端 hall_monthly_target

用法
----
  python tools/fix_monthly_target.py --xlsx "<源工作簿绝对路径>" --dry-run
  python tools/fix_monthly_target.py --xlsx "<源工作簿绝对路径>" --apply

鉴权：写云端需要 WB_ACCESS_TOKEN（管理员 token）；缺失时只做 dry-run 并提示。
"""

import argparse
import io
import json
import os
import subprocess
import sys
import tempfile
import zipfile
import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
XLSXREAD = os.path.join(ROOT, '_check', 'xlsxread.js')

# 源表：营业厅个人完成
SHEET = '营业厅个人完成'
# 表头行号（1-based）：第 2 行是分组表头，第 3 行是列名，第 4 行起是人员
HDR_ROW = 2          # 索引 1
NAME_ROW = 3         # 索引 2
FIRST_PERSON = 4     # 索引 3
# 月份块：每月 15 列（目标 + 12 分项 + 合计 + 完成率），起始列索引 7
MONTH_BASE = 7
MONTH_STRIDE = 15
MONTHS = 12
# 年度指标列（索引 2，列 C「2026年指标」）
COL_ANNUAL_TARGET = 2
# 月目标列在块内的偏移
OFF_MONTH_TARGET = 0

# 人员行：源表 r4..r17（14 人，含无指标的范嘉欣/庾婉文）
PERSON_ROW_END = 17


# ---------------------------------------------------------------- Excel 读取
def _node_dump(dirpath, sheet, first_person, person_end, out_json):
    """借助项目自带的 xlsxread.js 解析（与其它工具保持同一套解析逻辑）"""
    js = r"""
const path=require('path');
const {loadSheet,loadSharedStrings,sheetMap}=require(process.argv[2]);
const DIR=process.argv[3], SHEET=process.argv[4];
const first=parseInt(process.argv[5],10), last=parseInt(process.argv[6],10);
const shared=loadSharedStrings(DIR), map=sheetMap(DIR);
if(!map[SHEET]){ console.error('SHEET NOT FOUND: '+SHEET); process.exit(3); }
const rows=loadSheet(DIR,map[SHEET],shared);
const out=[];
for(let i=first-1;i<last;i++){
  const r=rows[i]||[];
  out.push(r.map(v=> (typeof v==='number')?v:(v==null?null:String(v))));
}
require('fs').writeFileSync(process.argv[7], JSON.stringify(out));
console.log('dumped rows='+out.length);
"""
    js_path = os.path.join(tempfile.gettempdir(), 'wb_fix_target_dump.js')
    io.open(js_path, 'w', encoding='utf-8', newline='\n').write(js)
    cmd = ['node', js_path, XLSXREAD, dirpath, SHEET, str(FIRST_PERSON), str(PERSON_ROW_END), out_json]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit('解析失败: ' + (p.stderr or p.stdout))
    with io.open(out_json, encoding='utf-8') as f:
        return json.load(f)


def extract_xlsx(xlsx_path):
    """解包 xlsx 到临时目录并返回每人的 {name, annual, months[12]}"""
    if not os.path.isfile(xlsx_path):
        raise SystemExit('源工作簿不存在: ' + xlsx_path)
    d = os.path.join(tempfile.gettempdir(), 'wb_fix_target_dump')
    if os.path.exists(d):
        import shutil
        shutil.rmtree(d)
    os.makedirs(d)
    with zipfile.ZipFile(xlsx_path) as z:
        z.extractall(d)

    out_json = os.path.join(tempfile.gettempdir(), 'wb_fix_target_rows.json')
    rows = _node_dump(d, SHEET, FIRST_PERSON, PERSON_ROW_END, out_json)

    people = []
    for r in rows:
        name = (r[0] or '').strip() if r else ''
        if not name:
            continue

        def num(i):
            v = r[i] if i < len(r) else None
            return float(v) if isinstance(v, (int, float)) else 0.0

        months = []
        for m in range(MONTHS):
            base = MONTH_BASE + m * MONTH_STRIDE
            months.append(num(base + OFF_MONTH_TARGET))
        people.append({
            'name': name,
            'annual': num(COL_ANNUAL_TARGET),
            'months': months,
        })
    return people


# ---------------------------------------------------------------- 云端读写
def read_cloud_rows():
    """从云端读回现有 (person, month, target)"""
    import urllib.request
    ep = os.environ.get('WB_ENDPOINT', '').rstrip('/')
    pk = os.environ.get('WB_PUBLISHABLE_KEY', '')
    if not ep or not pk:
        return None
    url = ep + '/.cloud/database/rest/hall_monthly_target?select=person_name,year,month,target'
    req = urllib.request.Request(url)
    req.add_header('x-wb-webapp-access-key', pk)
    req.add_header('Accept', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            data = json.loads(r.read().decode('utf-8'))
    except Exception as e:
        print('  读云端失败(忽略): %s' % e)
        return None
    return data


def apply_cloud(rows):
    """用管理员 token upsert 到云端"""
    import base64
    import urllib.request
    ep = os.environ.get('WB_ENDPOINT', '').rstrip('/')
    pk = os.environ.get('WB_PUBLISHABLE_KEY', '')
    tok = os.environ.get('WB_ACCESS_TOKEN', '')
    if not (ep and pk and tok):
        raise SystemExit('缺少 WB_ENDPOINT / WB_PUBLISHABLE_KEY / WB_ACCESS_TOKEN，无法写入云端')

    vals = []
    for p in rows:
        for m, t in enumerate(p['months'], start=1):
            if t <= 0:
                continue
            vals.append("(%d,%d,%s,%.2f)" % (2026, m, "'" + p['name'].replace("'", "''") + "'", t))
    if not vals:
        raise SystemExit('没有可写入的指标行')

    sql = ("INSERT INTO public.hall_monthly_target (year, month, person_name, target) VALUES\n"
           + ",\n".join(vals) +
           "\nON CONFLICT (person_name, year, month) DO UPDATE SET target = EXCLUDED.target, updated_at = now();")
    print('  待写入 %d 行，SQL %d 字节' % (len(vals), len(sql)))

    url = ep + '/.cloud/database/rest/rpc/exec_sql'
    payload = json.dumps({'sql': sql}).encode('utf-8')
    req = urllib.request.Request(url, data=payload, method='POST')
    req.add_header('x-wb-webapp-access-key', pk)
    req.add_header('Authorization', 'Bearer ' + tok)
    req.add_header('Content-Type', 'application/json')
    req.add_header('Accept', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            body = r.read().decode('utf-8')
            print('  云端写入 HTTP', r.status)
            print('  响应:', body[:400])
            return True
    except urllib.error.HTTPError as e:
        print('  云端写入失败 HTTP %s: %s' % (e.code, e.read().decode('utf-8')[:400]))
        return False
    except Exception as e:
        print('  云端写入异常: %s' % e)
        return False


# ---------------------------------------------------------------- 主流程
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--xlsx', required=True, help='源工作簿绝对路径（kdocs_latest_export.xlsx）')
    ap.add_argument('--apply', action='store_true', help='真正写入云端（默认 dry-run）')
    args = ap.parse_args()

    people = extract_xlsx(args.xlsx)
    print('=== 源表「%s」解析结果（%d 人）===' % (SHEET, len(people)))
    print('  姓名      年度指标(C列)   1月      2月      3月      4月      5月      6月      7月      8月      9月      10月     11月     12月     12月和')
    tot_annual = 0.0
    tot_self = 0.0
    for p in people:
        ms = p['months']
        s = sum(ms)
        tot_annual += p['annual']
        tot_self += s
        print('  %-8s %-14.0f %s  %9.0f' % (
            p['name'], p['annual'],
            ' '.join('%8.0f' % v for v in ms), s))

    print('')
    print('>>> 口径A「年度指标」(源表 C 列合计)      = %.2f 元 = %.1f 万' % (tot_annual, tot_annual / 10000))
    print('>>> 口径B「自驱指标」(12个月目标之和)     = %.2f 元 = %.1f 万' % (tot_self, tot_self / 10000))

    cloud = read_cloud_rows()
    if cloud:
        cur = {}
        for c in cloud:
            cur[(c['person_name'], int(c['month']))] = float(c['target'] or 0)
        cur_sum = sum(cur.values())
        print('')
        print('=== 云端现状 ===')
        print('  现有行数 %d，全员 12 个月求和 = %.2f 元 = %.1f 万' % (len(cloud), cur_sum, cur_sum / 10000))
        diff = []
        for p in people:
            for m, t in enumerate(p['months'], start=1):
                if t <= 0:
                    continue
                old = cur.get((p['name'], m))
                if old is None or abs(old - t) > 1:
                    diff.append((p['name'], m, old, t))
        print('  需要修正的行: %d' % len(diff))
        for nm, m, old, t in diff[:24]:
            print('    %-6s %2d月  现有=%-12s 应为=%-12s' % (nm, m,
                  ('%.2f' % old) if old is not None else '(缺)', '%.2f' % t))
        if len(diff) > 24:
            print('    ... 其余 %d 行省略' % (len(diff) - 24))
        new_sum = sum(v for k, v in cur.items() if v > 0) - sum(d[3] - (d[2] or 0) for d in diff) + 0
        print('  修正后应约 = %.1f 万' % ((cur_sum - sum((d[2] or 0) - d[3] for d in diff)) / 10000))

    print('')
    if not args.apply:
        print('DRY-RUN：未写云端。加 --apply 才写入。')
        return
    ok = apply_cloud(people)
    if ok:
        print('完成：云端 hall_monthly_target 已按源表「X月目标」列修正。')
    else:
        sys.exit(1)


if __name__ == '__main__':
    main()
