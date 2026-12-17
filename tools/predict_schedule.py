# -*- coding: utf-8 -*-
"""明日排班自动预测（系统排班 + 管理员调整）。

思路（全部从历史排班统计得出，不硬编码结论）
------------------------------------------------
1) 源数据：`_archive/schedule_source.json`（每日导出的源工作簿「排班表」解析结果，
   字段 d / name / hall_raw / rest，覆盖 2026-01-01 ~ 数据截止日）。
2) 周末规则：历史上周六/周日几乎全员在「曙光路营业厅」（白云班），工作日不在该模式。
3) 工作日规则：对目标日期的每个星期几，取每人**最近 K 个同星期几**样本的众数
   （厅 或 休息）；众数平票取最近一次出现的结果。
4) 容量修正：以**最近一个同星期几**的各厅人数为目标容量，贪心调整
   （超编厅的人改去其第二选择厅，缺编厅从有余量的厅补人），保证分布贴近历史。
5) 班次：源表无班次列，沿用现有口径 —— 在岗=全天，休息=休息。

输出
----
* `data/schedule_predicted_<日期>.json`：预测明细（含每人样本与置信度）
* 追加进 `assets/schedule_seed.json`（rows/days），使站点「明日排班」直接可见；
  预测行在 seed.meta.predicted_days 中登记，便于前端标记「预测」徽标。

用法
----
    python tools/predict_schedule.py                 # 预测明天
    python tools/predict_schedule.py --date 2026-12-18
    python tools/predict_schedule.py --date 2026-12-18 --no-seed   # 只出明细，不改 seed
"""
import io, json, os, sys, argparse, collections, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, '_archive', 'schedule_source.json')
SEED = os.path.join(ROOT, 'assets', 'schedule_seed.json')

HALL_MAP = {
    '曙光路营业厅': ('SGL', '曙光路'),
    '狮岭营业厅': ('SL', '狮岭'),
    '凤凰营业厅': ('FHN', '凤凰南'),
    '凤凰南路营业厅': ('FHN', '凤凰南'),
}
GUIDES = ['温静欣', '卢好意']      # 导购端
PAST_WINDOW = 62                  # 站内留存窗口（与 schedule.js 的一致）


def parse_args():
    ap = argparse.ArgumentParser(description='明日排班自动预测')
    ap.add_argument('--date', help='目标日期 YYYY-MM-DD（默认：明天）')
    ap.add_argument('--k', type=int, default=8, help='每人参考的同星期几样本数（默认 8）')
    ap.add_argument('--no-seed', action='store_true', help='只生成明细，不写入 schedule_seed.json')
    return ap.parse_args()


def main():
    args = parse_args()
    if not os.path.exists(SRC):
        print('缺少源数据：' + SRC)
        sys.exit(2)
    src = json.load(io.open(SRC, encoding='utf-8'))
    rows = src['rows']

    target = args.date or (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    td = datetime.date.fromisoformat(target)
    wd = td.weekday()

    # ---- 索引：date -> {person: row}；person -> 按星期几的历史样本 ----
    by_date = collections.defaultdict(dict)
    for r in rows:
        by_date[r['d']][r['name']] = r
    people = sorted({r['name'] for r in rows})

    same_wd_days = sorted([d for d in by_date if datetime.date.fromisoformat(d).weekday() == wd])

    # ---- 最近一个同星期几的厅容量（容量修正目标）----
    ref_day = same_wd_days[-1] if same_wd_days else None
    ref_cap = collections.Counter()
    if ref_day:
        for v in by_date[ref_day].values():
            if not v['rest']:
                ref_cap[v['hall_raw']] += 1

    # ---- 每人样本（同星期几，最近 K 个）----
    samples_days = same_wd_days[-args.k:] if same_wd_days else []
    samples = {}
    for p in people:
        seq = []
        for d in samples_days:
            v = by_date[d].get(p)
            if v is None:
                continue
            seq.append('REST' if v['rest'] else v['hall_raw'])
        samples[p] = seq

    def vote(seq):
        """众数；平票取最近一次出现的值"""
        if not seq:
            return None, 0.0
        c = collections.Counter(seq)
        best = max(c.values())
        cands = [k for k, v in c.items() if v == best]
        for x in reversed(seq):          # 最近一次
            if x in cands:
                return x, best / len(seq)
        return cands[0], best / len(seq)

    # ---- 生成初稿 ----
    draft = {}
    detail = {}
    for p in people:
        hall, conf = vote(samples[p])
        if hall is None:                       # 无同星期几样本 → 用全期众数
            allseq = ['REST' if r['rest'] else r['hall_raw'] for r in rows if r['name'] == p]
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
        detail[p] = draft[p]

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
        # 超编厅 → 改第二选择或休息；缺编厅 → 从有余量的人补
        for _ in range(3):
            over = [h for h, c in assigned.items() if c > ref_cap.get(h, 0)]
            if not over:
                break
            for h in over:
                cands = sorted([p for p, d in draft.items()
                                if d['hall'] == h and d['second']],
                                key=lambda p: -draft[p]['conf'])
                for p in cands:
                    tgt = draft[p]['second']
                    if tgt and assigned[tgt] < ref_cap.get(tgt, 0):
                        assigned[h] -= 1
                        assigned[tgt] += 1
                        draft[p]['hall'] = tgt
                        break
                else:
                    # 无人可调 → 休息
                    cand = sorted([p for p, d in draft.items() if d['hall'] == h],
                                   key=lambda p: draft[p]['conf'])[0]
                    assigned[h] -= 1
                    draft[cand]['hall'] = 'REST'
        # 缺编厅补人：从有余量的厅里挑"第二选择"匹配的人
        for _ in range(3):
            missing = {h: ref_cap.get(h, 0) - assigned.get(h, 0) for h in ref_cap}
            missing = {h: n for h, n in missing.items() if n > 0}
            if not missing:
                break
            for h, n in missing.items():
                for p, d in sorted(draft.items(), key=lambda kv: -kv[1]['conf']):
                    if d['hall'] in ('REST', None) and d['second'] == h:
                        assigned[d['hall'] if d['hall'] != 'REST' else 'REST'] = assigned.get(d['hall'], 0)
                        assigned[h] += 1
                        draft[p]['hall'] = h
                        break

    # ---- 输出明细 ----
    out_rows = []
    for p in people:
        d = draft[p]
        rest = (d['hall'] in (None, 'REST'))
        code, name = ('', '') if rest else HALL_MAP.get(d['hall'], ('', d['hall']))
        out_rows.append({
            'person_name': p,
            'side': '导购端' if p in GUIDES else '营业员端',
            'hall_raw': '' if rest else d['hall'],
            'hall_code': code,
            'hall_name': name,
            'shift_code': '休息' if rest else '全天',
            'attendance_status': 0 if rest else 1,
            'confidence': d['conf'],
            'samples': d['samples'],
        })

    on = [r for r in out_rows if r['attendance_status'] == 1]
    cap = collections.Counter(r['hall_raw'] for r in on)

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
            'weekend_rule': '周末全员曙光路（白云班）' if wd >= 5 else None,
            'shift_rule': '源表无班次列：在岗=全天，休息=休息',
        },
        'summary': {
            'on_duty': len(on),
            'off_duty': len(out_rows) - len(on),
            'capacity': dict(cap),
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
    print('参考日（同星期几最近一次）: %s ｜ 容量目标 %s' % (ref_day, dict(ref_cap)))
    for r in out_rows:
        print('   %-5s %-4s %-8s 置信 %.2f  近%d次: %s'
              % (r['person_name'], r['side'][:3], r['hall_raw'] or '休息', r['confidence'],
                 len(r['samples']), ' '.join((x.replace('营业厅', '') if x != 'REST' else '休') for x in r['samples'])))

    if args.no_seed:
        print('（--no-seed：不写入 schedule_seed.json）')
        return

    # ---- 写入 schedule_seed.json（新增该日 rows/days，登记为预测）----
    seed = json.load(io.open(SEED, encoding='utf-8'))
    names = seed['people']
    pidx = {p[0]: i for i, p in enumerate(names)}
    rows_out = []
    for r in out_rows:
        if r['person_name'] not in pidx:
            print('  跳过不在员工名单的人：' + r['person_name'])
            continue
        rows_out.append([target, pidx[r['person_name']], r['hall_code'], r['hall_name'],
                         r['shift_code'], r['attendance_status']])
    # 覆盖同日期旧行
    seed['rows'] = [x for x in seed['rows'] if x[0] != target] + rows_out
    days = [x for x in seed.get('days', []) if x[0] != target]
    days.append([target, '', len(rows_out)])
    days.sort(key=lambda x: x[0])
    seed['days'] = days
    meta = seed.setdefault('meta', {})
    meta.setdefault('predicted_days', {})[target] = {
        'generated_at': result['generated_at'],
        'basis': '同星期几众数 + 容量修正（tools/predict_schedule.py）',
        'on_duty': len(on),
    }
    if 'window' in meta:
        meta['window'] = [min(meta['window'][0], target), max(meta['window'][1], target)]
    io.open(SEED, 'w', encoding='utf-8', newline='\n').write(json.dumps(seed, ensure_ascii=False, separators=(',', ':')))
    print('已写入 assets/schedule_seed.json：新增 %s 的 %d 条预测行（meta.predicted_days 已登记）' % (target, len(rows_out)))


if __name__ == '__main__':
    main()
