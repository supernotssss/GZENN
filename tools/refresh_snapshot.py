# -*- coding: utf-8 -*-
"""从 WorkBuddy 云数据库回灌多页面站点的内嵌快照（RAW + snapshot.json）。

背景
----
多页面站点的业绩快照固化在母版 `_archive/单文件完整版_含双端_2026-12-10.html` 的
`const RAW = {...}` 里；每日自动化产出的 `dashboard_data.json` 只覆盖 2026-06-01 起、
且不含范嘉欣，直接替换会丢 1–5 月与该员工。本脚本改为**从云库取全量**
（hall_daily_perf 覆盖 2026-01-01 ~ 最新日，hall_monthly_target 提供月度指标），
再按母版 RAW 的既有结构重建，从而：
  · 保留全年区间与「范嘉欣（排名排除）」的历史行（云库暂无其数据，取旧快照合并）
  · 让线上页面的数据截止日跟上云库

用法
----
    python tools/refresh_snapshot.py            # 仅生成预览并写 assets/snapshot.json（不改母版）
    python tools/refresh_snapshot.py --apply    # 同时改母版 RAW 并重建 12 页
    python tools/refresh_snapshot.py --apply --source auto   # 源文件路径可覆盖

环境变量：WB_ENDPOINT / WB_PUBLISHABLE_KEY
"""
import io, json, os, re, sys, datetime, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MASTER = os.path.join(ROOT, '_archive', '单文件完整版_含双端_2026-12-10.html')
SNAP_OUT = os.path.join(ROOT, 'assets', 'snapshot.json')
# Excel 年度口径（指标/完成情况，源自「营业厅个人完成」）；由 tools/build_excel_annual.js 生成
EXCEL_ANNUAL = os.path.join(ROOT, 'assets', 'excel_annual.json')

ENDPOINT = os.environ.get('WB_ENDPOINT', '').rstrip('/')
KEY = os.environ.get('WB_PUBLISHABLE_KEY', '')
APPLY = '--apply' in sys.argv

ITEMS = ["保险", "自闭阀", "AI安全阀", "燃气报警器", "管道暗埋", "蓝牙卡",
         "生态美的", "绝缘头", "格瑞泰", "E安卫士", "生态欧派"]
ITEM_KEYS = ["insurance", "self_valve", "ai_valve", "gas_alarm", "buried_pipe",
             "bluetooth_card", "eco_midea", "insulation_head", "geruite", "e_guard", "eco_opai"]


def die(msg):
    print('ERROR: ' + msg)
    sys.exit(1)


def rest_get(table, params):
    if not ENDPOINT or not KEY:
        die('缺少 WB_ENDPOINT / WB_PUBLISHABLE_KEY')
    url = ENDPOINT + '/.cloud/database/rest/' + table + '?' + params
    req = urllib.request.Request(url)
    req.add_header('x-wb-webapp-access-key', KEY)
    req.add_header('Accept', 'application/json')
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read().decode('utf-8'))


def fetch_all(table, cols, page=500):
    rows, offset = [], 0
    while True:
        q = 'select=' + cols + '&limit=' + str(page) + '&offset=' + str(offset) + '&order=work_date.asc'
        batch = rest_get(table, q)
        if not batch:
            break
        rows.extend(batch)
        if len(batch) < page:
            break
        offset += page
    return rows


def load_master_raw():
    s = io.open(MASTER, encoding='utf-8').read()
    m = re.search(r'const RAW = (\{.*?\});', s, re.S)
    if not m:
        die('母版里找不到 const RAW')
    return s, m, json.loads(m.group(1))


def main():
    master_text, raw_match, old = load_master_raw()
    old_meta = dict(old['meta'])
    old_people = {p['name']: p for p in old['people']}

    print('拉取云库业绩…')
    perf = fetch_all('hall_daily_perf', 'work_date,person_name,side,' + ','.join(ITEM_KEYS) + ',raw_total')
    print('  hall_daily_perf:', len(perf), '行')
    print('拉取云库月度指标…')
    tgt_rows = rest_get('hall_monthly_target', 'select=person_name,year,month,target')
    print('  hall_monthly_target:', len(tgt_rows), '行')

    if not perf:
        die('云库业绩为空，拒绝生成空快照')

    # ---- 按人分组（口径与母版一致：保留周末；云库无记录的日期用旧快照补齐）----
    by_person = {}
    all_dates = set()
    for r in perf:
        d = str(r['work_date'])[:10]
        name = r['person_name']
        p = by_person.setdefault(name, {'name': name, 'side': r.get('side') or '营业员端', 'days': {}})
        p['days'][d] = [float(r.get(k) or 0) for k in ITEM_KEYS]
        all_dates.add(d)

    # 云库只增量写工作日，周末行只存在于旧快照 → 用旧快照补齐同一人同一天的缺口，
    # 否则全期业绩会比旧快照少掉周末部分（约占 24%）。
    filled = 0
    for name, op in old_people.items():
        p = by_person.setdefault(name, {'name': name, 'side': op.get('side') or '营业员端', 'days': {}})
        for d in op.get('days', []):
            if d['d'] not in p['days']:
                p['days'][d['d']] = list(d['v'])
                all_dates.add(d['d'])
                filled += 1

    # ---- 合并云库没有、但旧快照有且仍需保留的人（如范嘉欣，排名排除）----
    merged_extras = []
    for name, op in old_people.items():
        if name in (old_meta.get('excluded_people') or []):
            days = {d['d']: list(d['v']) for d in op.get('days', [])}
            by_person[name] = {'name': name, 'side': op.get('side') or '营业员端', 'days': days}
            merged_extras.append((name, len(days)))

    # ---- 月度指标映射 ----
    targets = {}
    for t in tgt_rows:
        nm = t.get('person_name')
        if not nm:
            continue
        targets.setdefault(nm, {})[str(t.get('month'))] = float(t.get('target') or 0)

    # ---- 年度指标映射（源表「营业厅个人完成」C 列「2026年指标」+ 季度分解）----
    annual_rows = rest_get('hall_annual_target',
                            'select=person_name,year,annual_target,q1_target,q2_target,q3_target,q4_target')
    print('  hall_annual_target:', len(annual_rows), '行')
    annual_targets = {}
    for a in annual_rows:
        nm = a.get('person_name')
        if not nm:
            continue
        annual_targets[nm] = {
            'year': float(a.get('annual_target') or 0),
            'q': {
                'Q1': float(a.get('q1_target') or 0),
                'Q2': float(a.get('q2_target') or 0),
                'Q3': float(a.get('q3_target') or 0),
                'Q4': float(a.get('q4_target') or 0),
            },
        }

    start, end = min(all_dates), max(all_dates)
    # workdays 仅用于说明文案（engine.js:660），口径 = 有记录的工作日日期数
    workdays = len([d for d in all_dates if datetime.date.fromisoformat(d).weekday() < 5])

    # ---- 组装 RAW（沿用母版的 meta 字段，仅刷新区间与指标）----
    meta = {
        'start': start,
        'end': end,
        'requestedEnd': end,
        'workdays': workdays,
        'store': old_meta.get('store', '广州新奥 · 凤凰南路营业厅'),
        'items': old_meta.get('items', ITEMS),
        'big4': old_meta.get('big4', {}),
        'sides': old_meta.get('sides', ['营业员端', '导购端']),
    }
    if old_meta.get('excluded_people'):
        meta['excluded_people'] = old_meta['excluded_people']

    # 人员顺序：沿用旧快照顺序，新出现的人追加到末尾
    order = [p['name'] for p in old['people']]
    for name in by_person:
        if name not in order:
            order.append(name)
    people = []
    for name in order:
        p = by_person.get(name)
        if not p:
            continue
        days = [{'d': d, 'v': p['days'][d]} for d in sorted(p['days'])]
        if not days:
            continue
        people.append({'name': name, 'side': p['side'], 'days': days})

    # ---- Excel 年度口径（指标 + 完成情况，权威源＝「营业厅个人完成」）----
    excel_annual = None
    if os.path.isfile(EXCEL_ANNUAL):
        try:
            excel_annual = json.load(io.open(EXCEL_ANNUAL, encoding='utf-8'))
        except Exception as e:
            print('WARN 读取 assets/excel_annual.json 失败：%s' % e)

    new_raw = {'meta': meta, 'targets': targets, 'annualTargets': annual_targets,
               'excelAnnual': excel_annual, 'people': people}

    print('')
    print('新快照：%s ~ %s | 工作日 %d | 人数 %d | 月度指标人数 %d | 年度指标人数 %d'
          % (meta['start'], meta['end'], meta['workdays'], len(people), len(targets), len(annual_targets)))
    print('  旧快照：%s ~ %s | 工作日 %d | 人数 %d'
          % (old_meta.get('start'), old_meta.get('end'), old_meta.get('workdays'), len(old['people'])))
    if merged_extras:
        print('  云库缺失、沿用旧快照的人：', ', '.join('%s(%d天)' % x for x in merged_extras))
    print('  用旧快照补齐的缺口行：', filled)
    tot = sum(sum(d['v']) for p in people for d in p['days'])
    tot_old = sum(sum(d['v']) for p in old['people'] for d in p['days'])
    print('  全期业绩合计：新 %.2f / 旧 %.2f（差 %.2f）' % (tot, tot_old, tot - tot_old))
    print('  年度指标（2026年指标）合计：%.2f 元 = %.1f 万'
          % (sum(a['year'] for a in annual_targets.values()),
             sum(a['year'] for a in annual_targets.values()) / 10000))
    print('  自驱指标（12个月目标之和）合计：%.2f 元 = %.1f 万'
          % (sum(sum(v.values()) for v in targets.values()),
             sum(sum(v.values()) for v in targets.values()) / 10000))
    if excel_annual:
        b = excel_annual['boards']['all']
        print('  Excel 年度口径：全厅 %d 人 · 完成情况 %.2f · 指标 %.2f（%s）· 完成率 %.1f%%'
              % (b['headcount'], b['total'], b['target'],
                 excel_annual['meta']['indicator_source'], b['completion'] * 100))

    if not APPLY:
        print('')
        print('DRY-RUN：未改母版。加 --apply 才写入母版并重建页面。')
        return

    # ---- 写 assets/snapshot.json（紧凑）----
    os.makedirs(os.path.dirname(SNAP_OUT), exist_ok=True)
    io.open(SNAP_OUT, 'w', encoding='utf-8', newline='\n').write(
        json.dumps(new_raw, ensure_ascii=False, separators=(',', ':')))
    print('已写 assets/snapshot.json (%d bytes)' % os.path.getsize(SNAP_OUT))

    # ---- 改母版 const RAW（保留 CRLF）----
    blob = json.dumps(new_raw, ensure_ascii=False, separators=(',', ':')).replace('\n', '')
    new_master = master_text[:raw_match.start(1)] + blob + master_text[raw_match.end(1):]
    io.open(MASTER, 'w', encoding='utf-8', newline='').write(new_master)
    print('已更新母版 const RAW（%d -> %d bytes）' % (len(master_text), len(new_master)))


if __name__ == '__main__':
    main()
