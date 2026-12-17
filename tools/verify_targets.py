#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
tools/verify_targets.py —— 云端「月度指标」与源表权威值的一致性闸门

背景（2026-12-17）
------------------
每日自动化的 gen_cloud_inc.py / build_inc_*.py 会把 dashboard_data.json 的
targets upsert 进云端 hall_monthly_target。曾经因为 build_efficiency_data.py 的
MONTH_COL 列号指向分项列（而非「X月目标」列），把 6~11 月的指标写成了实际业绩，
导致全厅「指标」只剩 1,494 万（正确应为 2,548 万）。

本脚本作为写入前的闸门：
  - 直接从源工作簿「营业厅个人完成」读出每人每月「X月目标」列（权威值）
  - 与云端 hall_monthly_target 逐行比对
  - 不一致时以非零码退出，供自动化链路中断写入

用法：
  python tools/verify_targets.py --xlsx "<源工作簿>"            # 只校验
  python tools/verify_targets.py --xlsx "<源工作簿>" --repair   # 校验并修复云端
"""

import argparse
import io
import json
import os
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
XLSXREAD = os.path.join(ROOT, '_check', 'xlsxread.js')

SHEET = '营业厅个人完成'
FIRST_PERSON = 4
PERSON_ROW_END = 17
MONTH_BASE = 7
MONTH_STRIDE = 15
MONTHS = 12


def _node_dump(dirpath, out_json=None):
    js = r"""
const path=require('path');
const {loadSheet,loadSharedStrings,sheetMap}=require(process.argv[2]);
const DIR=process.argv[3], SHEET=process.argv[4];
const first=parseInt(process.argv[5],10), last=parseInt(process.argv[6],10);
const shared=loadSharedStrings(DIR), map=sheetMap(DIR);
if(!map[SHEET]){ console.error('SHEET NOT FOUND'); process.exit(3); }
const rows=loadSheet(DIR,map[SHEET],shared);
const out=[];
for(let i=first-1;i<last;i++){
  const r=rows[i]||[];
  out.push(r.map(v=> (typeof v==='number')?v:(v==null?null:String(v))));
}
require('fs').writeFileSync(process.argv[7], JSON.stringify(out));
"""
    js_path = os.path.join(tempfile.gettempdir(), 'wb_verify_target_dump.js')
    io.open(js_path, 'w', encoding='utf-8', newline='\n').write(js)
    out_json = out_json or os.path.join(tempfile.gettempdir(), 'wb_verify_target_rows.json')
    cmd = ['node', js_path, XLSXREAD, dirpath, SHEET, str(FIRST_PERSON), str(PERSON_ROW_END), out_json]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit('解析失败: ' + (p.stderr or p.stdout))
    with io.open(out_json, encoding='utf-8') as f:
        return json.load(f)


def load_source_targets(xlsx_path):
    if not os.path.isfile(xlsx_path):
        raise SystemExit('源工作簿不存在: ' + xlsx_path)
    d = os.path.join(tempfile.gettempdir(), 'wb_verify_target_dump')
    if os.path.exists(d):
        import shutil
        shutil.rmtree(d)
    os.makedirs(d)
    with zipfile.ZipFile(xlsx_path) as z:
        z.extractall(d)
    rows = _node_dump(d)
    out = {}
    for r in rows:
        name = (r[0] or '').strip() if r else ''
        if not name:
            continue
        months = {}
        for m in range(MONTHS):
            base = MONTH_BASE + m * MONTH_STRIDE
            v = r[base] if base < len(r) else None
            if isinstance(v, (int, float)) and v > 0:
                months[m + 1] = float(v)
        if months:
            out[name] = months
    return out


def read_cloud():
    import urllib.request
    ep = os.environ.get('WB_ENDPOINT', '').rstrip('/')
    pk = os.environ.get('WB_PUBLISHABLE_KEY', '')
    if not ep or not pk:
        return None
    url = ep + '/.cloud/database/rest/hall_monthly_target?select=person_name,year,month,target'
    req = urllib.request.Request(url)
    req.add_header('x-wb-webapp-access-key', pk)
    req.add_header('Accept', 'application/json')
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read().decode('utf-8'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--xlsx', required=True)
    ap.add_argument('--repair', action='store_true', help='不一致时自动修复云端')
    args = ap.parse_args()

    src = load_source_targets(args.xlsx)
    src_sum = sum(sum(v.values()) for v in src.values())
    print('=== 源表权威值（「营业厅个人完成」X月目标列）===')
    print('  人数 %d，全年合计 %.2f 元 = %.1f 万' % (len(src), src_sum, src_sum / 10000))

    cloud = read_cloud()
    if cloud is None:
        print('  [跳过] 未配置 WB_ENDPOINT / WB_PUBLISHABLE_KEY，无法比对云端')
        return 0

    cur = {}
    for c in cloud:
        cur[(c['person_name'], int(c['month']))] = float(c['target'] or 0)
    cur_sum = sum(cur.values())
    print('=== 云端现状 ===')
    print('  行数 %d，全年合计 %.2f 元 = %.1f 万' % (len(cur), cur_sum, cur_sum / 10000))

    bad = []
    for nm, months in src.items():
        for m, v in months.items():
            got = cur.get((nm, m))
            if got is None or abs(got - v) > 1:
                bad.append((nm, m, got, v))
    # 云端多出的行（源表没有的）
    extra = [k for k, v in cur.items() if v > 0 and k[1] not in src.get(k[0], {})]

    print('')
    if not bad and not extra:
        print('✅ 一致：云端月度指标与源表逐行相符（全年 %.1f 万）' % (cur_sum / 10000))
        return 0

    print('❌ 不一致：%d 行需修正，%d 行为源表多余行' % (len(bad), len(extra)))
    for nm, m, got, v in bad[:20]:
        print('    %-6s %2d月  云端=%-12s 源表=%-12s' % (nm, m,
              ('%.2f' % got) if got is not None else '(缺)', '%.2f' % v))
    if len(bad) > 20:
        print('    ... 其余 %d 行省略' % (len(bad) - 20))
    for nm, m in extra[:10]:
        print('    [多余] %s %d月 = %.2f' % (nm, m, cur[(nm, m)]))

    if not args.repair:
        print('')
        print('闸门：未写云端（加 --repair 可自动修复）。自动化链路应据此中止写入。')
        return 2

    vals = []
    for nm, months in src.items():
        for m, v in months.items():
            vals.append("(%d,%d,'%s',%.2f)" % (2026, m, nm.replace("'", "''"), v))
    sql = ("INSERT INTO public.hall_monthly_target (year, month, person_name, target) VALUES\n"
           + ",\n".join(vals) +
           "\nON CONFLICT (person_name, year, month) DO UPDATE SET target = EXCLUDED.target, updated_at = now();")
    import urllib.request
    ep = os.environ.get('WB_ENDPOINT', '').rstrip('/')
    pk = os.environ.get('WB_PUBLISHABLE_KEY', '')
    tok = os.environ.get('WB_ACCESS_TOKEN', '')
    if not (ep and pk and tok):
        print('缺少 WB_ACCESS_TOKEN，无法自动修复')
        return 3
    req = urllib.request.Request(ep + '/.cloud/database/rest/rpc/exec_sql',
                                 data=json.dumps({'sql': sql}).encode('utf-8'), method='POST')
    req.add_header('x-wb-webapp-access-key', pk)
    req.add_header('Authorization', 'Bearer ' + tok)
    req.add_header('Content-Type', 'application/json')
    with urllib.request.urlopen(req, timeout=180) as r:
        print('修复写入 HTTP', r.status, r.read().decode('utf-8')[:200])
    print('✅ 已按源表修复 %d 行' % len(vals))
    return 0


if __name__ == '__main__':
    sys.exit(main())
