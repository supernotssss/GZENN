# -*- coding: utf-8 -*-
"""明日排班自动预测（系统排班 + 管理员调整）。

思路（全部从历史排班统计得出，不硬编码结论）
------------------------------------------------
1) 源数据：`_archive/schedule_real.json`（源工作簿提取，见 tools/build_schedule_source.py）
   字段 work_date / person_name / hall_raw / shift_code / attendance_status，
   覆盖 2026-01-01 ~ 数据截止日，含真实班次（C / 白云 / 导购 / 培训 / 换表 / 休）。
2) 周末规则：历史上周六/周日几乎全员在「曙光路营业厅」（白云班），工作日不在该模式。
3) 工作日规则：对目标日期的每个星期几，取每人**最近 K 个同星期几**样本的众数
   （厅 或 休息）；众数平票取最近一次出现的结果。
4) 容量修正：以**最近一个同星期几**的各厅人数为目标容量，贪心调整
   （超编厅的人改去其第二选择厅，缺编厅从有余量的厅补人），保证分布贴近历史。
5) **C 班**：目标日期若需要 C 班，由「当日公平分最低者」承担（见 tools/daily_fscore.py）。
   公平分按**当天**口径计算（F = 50×(0.625R+0.375C)×K 的单日版），
   目的是把当日相对最吃亏的人放到次日 C 班，拉平负荷。
   C 班人选在历史里轮转（每天 1 人，7 人循环），故从候选池按 F 分升序取，
   并优先避开「最近已上 C 班」的人。

输出
----
* `data/schedule_predicted_<日期>.json`：预测明细（含每人样本、置信度、C 班依据）
* `assets/schedule_predicted.json`：给 build_schedule_seed.js 消费的预测区段
  （**只进 predicted_rows，不进真实排班 rows**；管理员点「回灌云端」时也不会写入）

用法
----
    python tools/predict_schedule.py                 # 预测明天
    python tools/predict_schedule.py --date 2026-12-18
    python tools/predict_schedule.py --date 2026-12-18 --no-seed   # 只出明细
"""
import io, json, os, sys, argparse, collections, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, '_archive', 'schedule_real.json')
PREDICT_OUT = os.path.join(ROOT, 'assets', 'schedule_predicted.json')

# C 班原则池兜底（权威值来自 tools/daily_fscore.py 产出的 c_shift_pool）
C_SHIFT_POOL_FALLBACK = ['刘凤枚', '卢小慧', '姚凯琳', '张婉珊',
                         '张静霞', '谢婉芳', '陈丽花', '范嘉欣']

HALL_MAP = {
    '曙光路营业厅': ('SGL', '曙光路'),
    '狮岭营业厅': ('SL', '狮岭'),
    '凤凰营业厅': ('FHN', '凤凰南'),
    '凤凰南路营业厅': ('FHN', '凤凰南'),
}
GUIDES = ['温静欣', '卢好意']      # 导购端
PAST_WINDOW = 62                  # 站内留存窗口（与 schedule.js 一致）
SPECIAL_SHIFTS = ('C', '白云', '白云C', '导购', '培训', '换表')   # 特殊班次


def parse_args():
    ap = argparse.ArgumentParser(description='明日排班自动预测')
    ap.add_argument('--date', help='目标日期 YYYY-MM-DD（默认：明天）')
    ap.add_argument('--k', type=int, default=8, help='每人参考的同星期几样本数（默认 8）')
    ap.add_argument('--no-seed', action='store_true', help='只生成明细，不写 assets/schedule_predicted.json')
    ap.add_argument('--c-shift-date', help='计算 C 班人选所依据的「当天」日期（默认：目标日期的前一天）')
    return ap.parse_args()


def load_daily_fscore(day):
    """读取 tools/daily_fscore.py 产出的当日公平分结果（若已生成）"""
    p = os.path.join(ROOT, 'data', 'daily_fscore_%s.json' % day)
    if not os.path.isfile(p):
        return None
    try:
        return json.load(io.open(p, encoding='utf-8'))
    except Exception:
        return None


def recent_c_shift_people(rows, target_date, lookback=7):
    """目标日期前 lookback 天内已上过 C 班的人（用于轮转回避）

    lookback 默认 7 天：C 班池 7 人、每天 1 人 → 轮转周期约 7 天。
    若用 14 天，窗口会把整池人全部覆盖，回避规则永远退化（free 恒为空），
    实际等价于"纯 F 分最低"。7 天才能真正起到"避开刚上过的人"的作用。
    """
    td = datetime.date.fromisoformat(target_date)
    lo = (td - datetime.timedelta(days=lookback)).isoformat()
    out = set()
    for r in rows:
        if lo <= r['work_date'] < target_date and r.get('shift_code') in ('C', '白云C'):
            out.add(r['person_name'])
    # 已生成的**预测**排班里的 C 班也要计入回避（否则连续两天可能派同一人）
    pj = os.path.join(ROOT, 'assets', 'schedule_predicted.json')
    if os.path.isfile(pj):
        try:
            pred = json.load(io.open(pj, encoding='utf-8'))
            for pr in pred.get('rows') or []:
                if pr.get('shift_code') != 'C':
                    continue
                d = str(pr.get('work_date') or '')
                if lo <= d < target_date:
                    out.add(str(pr.get('person_name') or '').strip())
        except Exception:
            pass
    out.discard('')
    return out


def main():
    args = parse_args()
    if not os.path.exists(SRC):
        print('缺少源数据：' + SRC + '（请先运行 tools/build_schedule_source.py）')
        sys.exit(2)
    src = json.load(io.open(SRC, encoding='utf-8'))
    rows = src['rows']

    target = args.date or (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    td = datetime.date.fromisoformat(target)
    wd = td.weekday()

    # ---- 索引：date -> {person: row} ----
    by_date = collections.defaultdict(dict)
    for r in rows:
        by_date[r['work_date']][r['person_name']] = r
    people = sorted({r['person_name'] for r in rows})

    same_wd_days = sorted([d for d in by_date if datetime.date.fromisoformat(d).weekday() == wd])

    # ---- 最近一个同星期几的厅容量（容量修正目标）----
    ref_day = same_wd_days[-1] if same_wd_days else None
    ref_cap = collections.Counter()
    if ref_day:
        for v in by_date[ref_day].values():
            if v['attendance_status'] == 1 and v['hall_raw']:
                ref_cap[v['hall_raw']] += 1

    # ---- 该日历史上有几人上 C 班（目标日期需要几人上 C）----
    ref_c_count = 0
    if ref_day:
        ref_c_count = sum(1 for v in by_date[ref_day].values()
                          if v.get('shift_code') in ('C', '白云C'))

    # ---- 每人样本（同星期几，最近 K 个）----
    samples_days = same_wd_days[-args.k:] if same_wd_days else []
    samples = {}
    for p in people:
        seq = []
        for d in samples_days:
            v = by_date[d].get(p)
            if v is None:
                continue
            seq.append('REST' if v['attendance_status'] == 0 else v['hall_raw'])
        samples[p] = seq

    def vote(seq):
        """众数；平票取最近一次出现的值"""
        if not seq:
            return None, 0.0
        c = collections.Counter(seq)
        best = max(c.values())
        cands = [k for k, v in c.items() if v == best]
        for x in reversed(seq):
            if x in cands:
                return x, best / len(seq)
        return cands[0], best / len(seq)

    # ---- 生成初稿 ----
    draft = {}
    for p in people:
        hall, conf = vote(samples[p])
        if hall is None:                       # 无同星期几样本 → 用全期众数
            allseq = ['REST' if r['attendance_status'] == 0 else r['hall_raw']
                      for r in rows if r['person_name'] == p]
            hall, conf = vote(allseq)
        second = None
        seq = samples[p]
        if seq:
            cands = collections.Counter([x for x in seq if x != 'REST'])
            if cands:
                ranked = sorted(cands.items(), key=lambda kv: -kv[1])
                if len(ranked) > 1 and ranked[0][0] != hall:
                    second = ranked[0][0]
                elif len(ranked) > 1 and ranked[0][0] == hall:
                    second = ranked[1][0]
        draft[p] = {'hall': hall, 'conf': round(conf, 2), 'second': second,
                    'samples': seq[-args.k:]}

    # ---- 周末：全员曙光路 ----
    if wd >= 5:
        for p in people:
            draft[p] = {'hall': '曙光路营业厅', 'conf': 1.0, 'second': None,
                         'samples': draft[p]['samples']}

    # ---- 容量修正（工作日）----
    if wd < 5 and ref_cap:
        assigned = collections.Counter()
        for p, d in draft.items():
            if d['hall'] and d['hall'] != 'REST':
                assigned[d['hall']] += 1
        for _ in range(3):
            over = [h for h, c in assigned.items() if c > ref_cap.get(h, 0)]
            if not over:
                break
            for h in over:
                cands = sorted([p for p, d in draft.items()
                                if d['hall'] == h and d['second']],
                               key=lambda p: draft[p]['conf'])
                for p in cands:
                    tgt = draft[p]['second']
                    if assigned.get(tgt, 0) < ref_cap.get(tgt, 0):
                        assigned[h] -= 1
                        assigned[tgt] += 1
                        draft[p]['hall'] = tgt
                        break
                else:
                    cand = sorted([p for p, d in draft.items() if d['hall'] == h],
                                   key=lambda p: draft[p]['conf'])[0]
                    assigned[h] -= 1
                    draft[cand]['hall'] = 'REST'
        for _ in range(3):
            missing = {h: ref_cap.get(h, 0) - assigned.get(h, 0) for h in ref_cap}
            missing = {h: n for h, n in missing.items() if n > 0}
            if not missing:
                break
            for h, n in missing.items():
                for p, d in sorted(draft.items(), key=lambda kv: -kv[1]['conf']):
                    if d['hall'] in ('REST', None) and d['second'] == h:
                        assigned[h] += 1
                        draft[p]['hall'] = h
                        break

    # ---- C 班人选：按「当天的单日公平分」最低者 ----
    # 规则（2026-12-17 用户确认）：用当天的公平分去排**后天**的 C 班，
    #   公平分是**单日口径**（不是月度、不是多日平均）。
    #   → 目标日 D 的 C 班，依据日 = D − 2 天（即"当天排后天"）。
    # 依据日的单日公平分尚未生成时（当天业绩未落地），回退到最近可用的单日，
    #   并在 c_basis 中显式标注回退，供人工复核。
    want_fs_day = args.c_shift_date or (td - datetime.timedelta(days=2)).isoformat()
    fs = load_daily_fscore(want_fs_day)
    fs_day = want_fs_day
    fallback_from = None
    if not fs:
        # 回退：向前找最近一个有单日公平分结果的日期
        for back in range(1, 15):
            cand = (datetime.date.fromisoformat(want_fs_day)
                    - datetime.timedelta(days=back)).isoformat()
            fs = load_daily_fscore(cand)
            if fs:
                fs_day = cand
                fallback_from = want_fs_day
                break
    c_pick = None
    c_basis = None
    recent_c = recent_c_shift_people(rows, target)
    if ref_c_count > 0:
        # 候选池 = C 班原则池（8 人）内且当日有有效 F 分者
        cands = list(fs.get('c_candidates') or []) if fs else []
        if cands:
            # 优先避开最近已上 C 班的人；若所有人都上过，则按 F 分最低
            free = [p for p in cands if p['name'] not in recent_c]
            pick = (free or cands)[0]
            c_pick = pick['name']
            rule = ('用当天的**单日**公平分最低者上 C 班（当天排后天）；'
                    '优先避开最近 7 天已上过 C 班的人')
            if fallback_from:
                rule += '｜⚠ 依据日 %s 的单日公平分未生成（业绩未落地），已回退到 %s' % (
                    fallback_from, fs_day)
            c_basis = {
                'fscore_date': fs_day,
                'requested_fscore_date': want_fs_day,
                'fallback_from': fallback_from,
                'rule': rule,
                'formula': fs['formula'],
                'granularity': '单日（不使用月度/多日平均）',
                'candidate_f': pick['F'],
                'rank': pick.get('c_rank'),
                'c_shift_pool': fs.get('c_shift_pool') or [],
                'c_shift_excluded': fs.get('c_shift_excluded') or [],
                'candidates': [{'name': p['name'], 'F': p['F'], 'hall': p.get('hall')}
                               for p in cands[:8]],
                'recent_c_shift': sorted(recent_c),
                'recent_c_shift_lookback_days': 7,
            }
        else:
            c_basis = {'fscore_date': fs_day, 'requested_fscore_date': want_fs_day,
                       'fallback_from': fallback_from,
                       'rule': '缺当日单日公平分数据，未指定 C 班人选',
                       'note': '请先运行 python tools/daily_fscore.py --date ' + want_fs_day}

    # ---- 输出明细 ----
    out_rows = []
    for p in people:
        d = draft[p]
        rest = (d['hall'] in (None, 'REST'))
        code, name = ('', '') if rest else HALL_MAP.get(d['hall'], ('', d['hall']))
        shift = '休息' if rest else '全天'
        if c_pick and p == c_pick and not rest:
            shift = 'C'
        out_rows.append({
            'work_date': target,
            'person_name': p,
            'side': '导购端' if p in GUIDES else '营业员端',
            'hall_raw': '' if rest else d['hall'],
            'hall_code': code,
            'hall_name': name,
            'shift_code': shift,
            'attendance_status': 0 if rest else 1,
            'confidence': d['conf'],
            'samples': d['samples'],
        })

    on = [r for r in out_rows if r['attendance_status'] == 1]
    cap = collections.Counter(r['hall_raw'] for r in on)
    shift_stat = collections.Counter(r['shift_code'] for r in out_rows)

    result = {
        'target_date': target,
        'weekday': wd,
        'generated_at': datetime.datetime.now().isoformat(timespec='seconds'),
        'source': os.path.relpath(SRC, ROOT).replace('\\', '/'),
        'basis': {
            'same_weekday_samples': samples_days,
            'sample_k': args.k,
            'reference_day': ref_day,
            'reference_capacity': dict(ref_cap),
            'reference_c_shift_count': ref_c_count,
            'weekend_rule': '周末全员曙光路（白云班）' if wd >= 5 else None,
            'c_shift_rule': 'C 班由当日公平分最低者承担（tools/daily_fscore.py）',
            'c_shift_basis': c_basis,
        },
        'summary': {
            'on_duty': len(on),
            'off_duty': len(out_rows) - len(on),
            'capacity': dict(cap),
            'shift_stat': dict(shift_stat),
        },
        'rows': out_rows,
    }

    out_dir = os.path.join(ROOT, 'data')
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, 'schedule_predicted_%s.json' % target)
    io.open(out_file, 'w', encoding='utf-8', newline='\n').write(
        json.dumps(result, ensure_ascii=False, indent=1))
    print('预测明细已写：' + os.path.relpath(out_file, ROOT).replace('\\', '/'))
    print('目标日期 %s（周%s）｜在岗 %d 人 / 休息 %d 人｜厅分布 %s'
          % (target, '一二三四五六日'[wd], len(on), len(out_rows) - len(on), dict(cap)))
    print('参考日（同星期几最近一次）: %s ｜ 容量目标 %s ｜ 该日 C 班人数 %d'
          % (ref_day, dict(ref_cap), ref_c_count))
    if c_basis:
        if c_pick:
            print('C 班人选: %s（%s 公平分 %s，依据 %s）'
                  % (c_pick, c_basis['fscore_date'], c_basis['candidate_f'], c_basis['rule']))
        else:
            print('C 班: %s' % c_basis.get('note', ''))
    for r in out_rows:
        print('   %-5s %-4s %-8s %-4s 置信 %.2f  近%d次: %s'
              % (r['person_name'], r['side'][:3], r['hall_raw'] or '休息', r['shift_code'],
                 r['confidence'], len(r['samples']),
                 ' '.join((x.replace('营业厅', '') if x != 'REST' else '休') for x in r['samples'])))

    if args.no_seed:
        print('（--no-seed：不写 assets/schedule_predicted.json）')
        return

    # ---- 写入独立的预测区段文件（build_schedule_seed.js 只把它放进 predicted_rows）----
    # 多天合并：同一天重复生成时以本次为准；其它日期的既有结果保留
    prev = {}
    if os.path.isfile(PREDICT_OUT):
        try:
            prev = json.load(io.open(PREDICT_OUT, encoding='utf-8'))
        except Exception:
            prev = {}
    prev_rows = [r for r in (prev.get('rows') or []) if str(r.get('work_date')) != target]
    all_rows = prev_rows + out_rows
    all_rows.sort(key=lambda r: (str(r.get('work_date')), str(r.get('person_name'))))
    prev_days = (prev.get('meta') or {}).get('predicted_days') or {}
    prev_days[target] = {
        'generated_at': result['generated_at'],
        'basis': '同星期几众数 + 容量修正；C 班用「当天」的单日公平分最低者（当天排后天）',
        'on_duty': len(on),
        'c_shift_person': c_pick,
        'c_shift_basis': c_basis,
    }
    payload = {
        'meta': {
            'source': '系统预测（tools/predict_schedule.py）',
            'generated_at': result['generated_at'],
            'target_date': target,
            'predicted_days': prev_days,
            'c_shift_pool': (fs.get('c_shift_pool') if fs else None) or C_SHIFT_POOL_FALLBACK,
            'note': '预测区段：仅供「明日排班」参考展示，不写入云端 hall_schedules。'
                    'C 班规则：用当天的**单日**公平分最低者（当天排后天），池 = 8 人。',
        },
        'rows': all_rows,
    }
    io.open(PREDICT_OUT, 'w', encoding='utf-8', newline='\n').write(
        json.dumps(payload, ensure_ascii=False, separators=(',', ':')))
    print('已写入 %s（预测区段，供 build_schedule_seed.js 合并到 predicted_rows）'
          % os.path.relpath(PREDICT_OUT, ROOT).replace('\\', '/'))


if __name__ == '__main__':
    main()
