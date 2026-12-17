#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
tools/daily_fscore.py —— 按「当天」计算公平分（F 分），用于排 C 班人选

口径（与 assets/fscore.js 的 F 公式一致，改成单日口径）
--------------------------------------------------------
  F = 50 × (0.625 × R + 0.375 × C) × K

  单日 R = 当日创值 ÷ 同厅当日「人日创值」中位数
          （含本人；偶数取中间两位均值；样本不足 min_peers 时不参与排名）
  单日 C = clamp(当日创值 ÷ 当日目标, 0.6, 1.5)
          当日目标 = 该人当月目标 ÷ 当月工作日数（按人均折算到单日）
  单日 K = (当日厅的 K 值)，K_h = (I_h ÷ Ī)^0.35 × (N̄ ÷ N_h)^0.20
          I_h = 该厅当日总创值；Ī = 三厅当日均值；N_h = 该厅当日人数；N̄ = 三厅当日人数均值

为什么用单日 F 排 C 班
----------------------
C 班是「当日需要有人顶上」的特殊班次，把 C 班给**当日公平分最低**（即当日相对最吃亏）
的营业员，可以把当日负荷拉平；这与「次日预测排班」的落点不同，故按当天算。

数据源
------
  _archive/schedule_real.json      人日级营业厅归属 + 真实班次
  assets/snapshot.json             人日级业绩（11 项）与年度/月度目标
  源工作簿「营业厅个人完成」      月度目标（H/W/AL… 列）
  源工作簿「营业厅指标分解」      各厅年度目标（用于 I_h 与厅间比较）

输出
----
  data/daily_fscore_<日期>.json   当日逐人 F 分与排名
  stdout                           候选池（按 F 分升序，公平分最低者排第一）

用法
----
  python tools/daily_fscore.py --date 2026-12-17
  python tools/daily_fscore.py --date 2026-12-17 --top 5
"""

import argparse
import collections
import datetime
import io
import json
import os
import statistics
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHEDULE = os.path.join(ROOT, '_archive', 'schedule_real.json')
SNAPSHOT = os.path.join(ROOT, 'assets', 'snapshot.json')
FSCORE = os.path.join(ROOT, 'assets', 'fscore.js')
OUT_DIR = os.path.join(ROOT, 'data')

HALL_TARGETS = {'曙光路': 30000.0, '狮岭': 15000.0, '凤凰南': 17000.0}
MIN_PEERS = 2       # 同厅当日最少样本数（狮岭厅常只有 2 人在岗，用 3 会全部排除）
GUIDES = ['卢好意', '温静欣']          # 导购端不参与 F 分（与 fscore.js 一致）
# 全期 F 分榜展示排除：入职晚、有效出勤仅 13 天，跨期不可比
# 但他**参与 C 班候选的 F 分计算**（2026-12-17 用户确认 C 班池含他）
RANKING_EXCLUDED = ['范嘉欣']
# C 班原则池 = 8 人（2026-12-17 用户确认：13 人 − 陈嘉文/高韵甜/郑珊 − 导购端 2 人）
# 源表佐证：全年 273 条 C 班记录，历史上过 C 班的恰为这 8 人（范嘉欣 1 次 = 12-16）
C_SHIFT_POOL = ['刘凤枚', '卢小慧', '姚凯琳', '张婉珊',
                 '张静霞', '谢婉芳', '陈丽花', '范嘉欣']
# C 班候选池排除（用户明确指定三人不承担 C 班；源表佐证其全年 C 班记录均为 0 次）
C_SHIFT_EXCLUDED = ['郑珊', '高韵甜', '陈嘉文']
# 保留旧名兼容
EXCLUDED = RANKING_EXCLUDED
WEIGHT_R = 0.625
WEIGHT_C = 0.375
C_CLAMP = (0.6, 1.5)


def load_json(path):
    with io.open(path, encoding='utf-8') as f:
        return json.load(f)


def parse_args():
    ap = argparse.ArgumentParser(description='按天计算公平分（F 分）')
    ap.add_argument('--date', help='目标日期 YYYY-MM-DD（默认：今天）')
    ap.add_argument('--top', type=int, default=0, help='只打印前 N 名')
    ap.add_argument('--json', action='store_true', help='仅输出 JSON')
    return ap.parse_args()


def median(vals):
    """中位数（含本人；偶数取中间两位均值）"""
    if not vals:
        return None
    s = sorted(vals)
    n = len(s)
    if n % 2:
        return s[n // 2]
    return (s[n // 2 - 1] + s[n // 2]) / 2.0


def workdays_in_month(year, month):
    d = datetime.date(year, month, 1)
    n = 0
    while d.month == month:
        if d.weekday() < 5:
            n += 1
        d += datetime.timedelta(days=1)
    return n


def monthly_targets():
    """从 assets/snapshot.json 的 targets 汇总每人月度目标（12 个月合计 = 全年）"""
    snap = load_json(SNAPSHOT)
    out = {}
    for nm, months in (snap.get('targets') or {}).items():
        out[nm] = {int(k): float(v) for k, v in months.items()}
    return out, snap


def main():
    args = parse_args()
    target = args.date or datetime.date.today().isoformat()
    td = datetime.date.fromisoformat(target)

    if not os.path.exists(SCHEDULE):
        print('缺少 %s，请先运行 tools/build_schedule_source.py' % SCHEDULE)
        sys.exit(2)

    sched = load_json(SCHEDULE)
    snap = load_json(SNAPSHOT)
    mt = monthly_targets()[0]

    # ---- 当日人日级：营业厅归属 + 业绩 ----
    day_rows = [r for r in sched['rows'] if r['work_date'] == target]
    perf = {}
    for p in snap.get('people', []):
        for d in p.get('days', []):
            if d['d'] == target:
                perf[p['name']] = sum(float(x) for x in d.get('v', []))
                break

    # ---- 当日各厅统计：I_h（厅创值）、N_h（人数）----
    hall_I, hall_N = collections.defaultdict(float), collections.defaultdict(int)
    for r in day_rows:
        if r['attendance_status'] != 1:
            continue
        hall = r['hall_name']
        if not hall:
            continue
        hall_N[hall] += 1
        hall_I[hall] += perf.get(r['person_name'], 0.0)

    halls = [h for h in HALL_TARGETS if hall_N.get(h, 0) > 0]
    if not halls:
        print('%s 无营业厅在岗人员，无法计算当日 F 分' % target)
        sys.exit(3)
    Ibar = sum(hall_I[h] for h in halls) / len(halls)
    Nbar = sum(hall_N[h] for h in halls) / len(halls)

    def K_of(hall):
        if Ibar <= 0 or Nbar <= 0 or hall_N.get(hall, 0) <= 0:
            return 1.0
        k_h = ((hall_I[hall] / Ibar) ** 0.35) * ((Nbar / hall_N[hall]) ** 0.20)
        return k_h

    # ---- 逐人计算 ----
    people = []
    for r in day_rows:
        nm = r['person_name']
        if nm in GUIDES:
            continue
        # 当日已在执行特殊任务（白云 / 后台 / 培训 / 换表 / 导购）→ 不参与 C 班候选
        if r['shift_code'] and r['shift_code'] not in ('全天', '休息'):
            people.append({'name': nm, 'hall': r['hall_name'], 'v': perf.get(nm, 0.0), 'F': None,
                           'note': '当日班次为「%s」，已在执行特殊任务，不参与 C 班候选' % r['shift_code']})
            continue
        hall = r['hall_name']
        if not hall:
            continue                       # 无营业厅归属 → 不参与
        v = perf.get(nm, 0.0)
        peers = [perf.get(x['person_name'], 0.0) for x in day_rows
                 if x['hall_name'] == hall and x['attendance_status'] == 1
                 and x['person_name'] not in GUIDES
                 and (not x['shift_code'] or x['shift_code'] in ('全天', '休息'))]
        if len(peers) < MIN_PEERS:
            people.append({'name': nm, 'hall': hall, 'v': v, 'F': None,
                           'note': '同厅样本不足 %d 人，不参与排名' % MIN_PEERS})
            continue
        med = median(peers)
        R = (v / med) if med else 0.0

        # 当日目标 = 当月目标 ÷ 当月工作日数
        m_t = mt.get(nm, {}).get(td.month, 0.0)
        wd = workdays_in_month(td.year, td.month)
        day_target = (m_t / wd) if wd else 0.0
        C = 0.0
        if day_target > 0:
            C = min(max(v / day_target, C_CLAMP[0]), C_CLAMP[1])

        K = K_of(hall)
        F = 50.0 * (WEIGHT_R * R + WEIGHT_C * C) * K
        people.append({
            'name': nm, 'hall': hall, 'v': round(v, 2),
            'median': round(med, 2), 'R': round(R, 4),
            'day_target': round(day_target, 2), 'C': round(C, 4),
            'K': round(K, 4), 'F': round(F, 2),
        })

    # 展示榜资格 / C 班候选资格
    for p in people:
        p['rank_display'] = (p['name'] not in RANKING_EXCLUDED)
        p['c_shift_eligible'] = (p['name'] in C_SHIFT_POOL)

    # F 分展示榜（不含 RANKING_EXCLUDED）
    ranked = [p for p in people if p['F'] is not None and p.get('rank_display', True)]
    ranked.sort(key=lambda p: p['F'])
    for i, p in enumerate(ranked, 1):
        p['rank'] = i

    # C 班候选 = 池内 且 当日有有效 F 分（与展示榜无关，池外一律排除）
    c_cands = sorted([p for p in people if p['F'] is not None and p.get('c_shift_eligible')],
                      key=lambda p: p['F'])
    for i, p in enumerate(c_cands, 1):
        p['c_rank'] = i

    result = {
        'date': target,
        'weekday': '一二三四五六日'[td.weekday()],
        'generated_at': datetime.datetime.now().isoformat(timespec='seconds'),
        'formula': 'F = 50 × (0.625×R + 0.375×C) × K（单日口径）',
        'R_def': 'R = 当日创值 ÷ 同厅当日人日创值中位数',
        'C_def': 'C = clamp(当日创值 ÷ (当月目标 ÷ 当月工作日数), 0.6, 1.5)',
        'K_def': 'K = (I_h ÷ Ī)^0.35 × (N̄ ÷ N_h)^0.20',
        'min_peers': MIN_PEERS,
        'excluded': EXCLUDED + GUIDES,
        'c_shift_excluded': C_SHIFT_EXCLUDED,
        'c_shift_pool': C_SHIFT_POOL,
        'ranking_excluded': RANKING_EXCLUDED,
        'hall_stats': {h: {'I': round(hall_I[h], 2), 'N': hall_N[h], 'K': round(K_of(h), 4)}
                       for h in halls},
        'people': people,
        'ranking': [{'rank': p['rank'], 'name': p['name'], 'F': p['F'], 'hall': p['hall'], 'v': p['v'],
                     'c_shift_eligible': p.get('c_shift_eligible', True)}
                    for p in ranked],
        'c_candidates': [{'c_rank': p['c_rank'], 'name': p['name'], 'F': p['F'],
                          'hall': p['hall'], 'v': p['v']}
                         for p in c_cands],
        'c_pool_missing_f': [p['name'] for p in people
                              if p.get('c_shift_eligible') and p['F'] is None],
    }

    os.makedirs(OUT_DIR, exist_ok=True)
    out_file = os.path.join(OUT_DIR, 'daily_fscore_%s.json' % target)
    io.open(out_file, 'w', encoding='utf-8', newline='\n').write(
        json.dumps(result, ensure_ascii=False, indent=1))

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=1))
        return

    print('=== %s（周%s）当日公平分 ===' % (target, result['weekday']))
    print('  各厅统计:')
    for h in halls:
        s = result['hall_stats'][h]
        print('    %-8s I=%-12s N=%-3d K=%.4f' % (h, s['I'], s['N'], s['K']))
    print('')
    print('  %-4s %-8s %-8s %-10s %-8s %-8s %-8s %-6s' % ('名次', '姓名', '厅', '创值', '中位数', 'R', 'C', 'F'))
    for p in ranked:
        print('  %-4d %-8s %-8s %-10s %-8s %-8s %-8s %-6s'
              % (p['rank'], p['name'], p['hall'], p['v'], p['median'], p['R'], p['C'], p['F']))
    skipped = [p for p in people if p['F'] is None]
    if skipped:
        print('\n  未参与排名: %s' % ', '.join('%s(%s)' % (p['name'], p['note']) for p in skipped))
    blocked = [p for p in people if p['F'] is not None and not p.get('c_shift_eligible')]
    if blocked:
        print('\n  不在 C 班池（池外）: %s'
              % ', '.join('%s(F=%s)' % (p['name'], p['F']) for p in blocked))
    miss = [p for p in people if p.get('c_shift_eligible') and p['F'] is None]
    if miss:
        print('\n  C 班池内但当日无有效 F 分: %s'
              % ', '.join('%s(%s)' % (p['name'], p['note']) for p in miss))
    print('\n=== C 班候选（公平分最低优先，已排除指定人员）===')
    for i, p in enumerate(c_cands[: (args.top or 5)], 1):
        print('  %d. %-8s F=%-7s 厅=%-8s 当日创值=%s' % (i, p['name'], p['F'], p['hall'], p['v']))
    print('\n已写 ' + os.path.relpath(out_file, ROOT).replace('\\', '/'))


if __name__ == '__main__':
    main()
