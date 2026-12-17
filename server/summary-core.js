/* ============================================================
 * summary-core.js —— 三板块 KPI 计算核心（Node / 浏览器同构）
 * ------------------------------------------------------------
 * 口径与 assets/engine.js 完全一致，供：
 *   - server/server.js 的 /api/v1/summary 后端计算（读 snapshot.json）
 *   - 浏览器离线降级（构建脚本把本文件注入 assets/summary-core.js，
 *     前端 window.GZXA_SUMMARY 使用同一份实现）
 * 七项指标：总业绩 / 指标 / 自驱指标 / 完成率 / 人均劳效 / 人均日劳效 / 当前口径日劳效
 * 三板块：全厅（营业员端+导购端）/ 仅营业员 / 导购
 *
 * 两套指标口径（2026-12-17 修正）：
 *   target      「指标」    = 源表「营业厅个人完成」C 列「2026年指标」（公司下达年度指标）
 *                           全厅合计 22,870,000 元 = 2287 万（源表小计行自标「合计（2185）」）
 *   selfTarget  「自驱指标」= 12 个月「X月目标」列之和（团队自行分解的月度目标累加）
 *                           全厅合计 25,484,200 元 = 2548 万
 *   历史错误：RAW.targets 的 6~11 月曾被日更脚本写成实际业绩，导致「指标」只剩 1495 万；
 *   现已修正为源表 X月目标列，并新增 annualTargets 承载年度指标。
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GZXA_SUMMARY_CORE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function SUM(a) { return a.reduce((s, x) => s + (Number(x) || 0), 0); }
  function p2(n) { return String(n).padStart(2, '0'); }

  function isoWeek(d) {
    const dt = new Date(d + 'T00:00:00');
    const t = new Date(dt.valueOf());
    const dayn = (dt.getDay() + 6) % 7;
    t.setDate(t.getDate() - dayn + 3);
    const first = new Date(t.getFullYear(), 0, 4);
    const fday = (first.getDay() + 6) % 7;
    first.setDate(first.getDate() - fday + 3);
    const w = 1 + Math.round((t - first) / 604800000);
    return t.getFullYear() + '-W' + p2(w);
  }

  function periodOf(dateStr, gran) {
    const y = +dateStr.slice(0, 4), m = +dateStr.slice(5, 7);
    if (gran === 'day') return dateStr;
    if (gran === 'week') return isoWeek(dateStr);
    if (gran === 'month') return dateStr.slice(0, 7);
    if (gran === 'quarter') return y + '-Q' + Math.ceil(m / 3);
    if (gran === 'half') return y + '-H' + (m <= 6 ? 1 : 2);
    return 'ALL';
  }

  function allPeriods(RAW, gran) {
    const set = new Set();
    RAW.people.forEach(p => (p.days || []).forEach(d => set.add(periodOf(d.d, gran))));
    return [...set].sort();
  }

  function targetFor(RAW, name, period, gran) {
    const t = RAW.targets[name] || {};
    if (gran === 'all') return SUM(Object.values(t));
    if (gran === 'month') return t[+period.slice(5, 7)] || 0;
    if (gran === 'quarter' || gran === 'half') {
      // 期间标识形如 '2026-Q1' / '2026-H1'：季度取 'Q' + 数字，半年度取 'H1'/'H2'
      const tail = period.slice(5);          // 'Q1' / 'H1' / 'H2'
      let months = [];
      if (gran === 'quarter') { const n = +tail.slice(1); months = [(n - 1) * 3 + 1, (n - 1) * 3 + 2, (n - 1) * 3 + 3]; }
      else { months = tail === 'H1' ? [1, 2, 3, 4, 5, 6] : [7, 8, 9, 10, 11, 12]; }
      const y = +period.slice(0, 4);
      if (y !== 2026) return 0;
      return SUM(months.map(m => t[m] || 0));
    }    const p0 = gran === 'week' ? period : period.slice(0, 7);
    const days = allPeriods(RAW, gran === 'week' ? 'week' : 'day')
      .filter(k => gran === 'week' ? k === p0 : (k.slice(0, 7) === p0));
    const month = gran === 'week'
      ? (function () {
          const k = [...new Set(RAW.people.flatMap(p => (p.days || []).filter(d => isoWeek(d.d) === p0).map(d => d.d.slice(0, 7))))][0];
          return k;
        })()
      : p0;
    const mt = t[+month.slice(5, 7)] || 0;
    const monthWorkdays = new Set(RAW.people.flatMap(p => (p.days || []).filter(d => d.d.slice(0, 7) === month).map(d => d.d))).size || 1;
    return mt * days.length / monthWorkdays;
  }

  function defaultWeights(RAW, keys, side) {
    const all = RAW.people.filter(p => p.side === side && !p.excluded);
    const total = SUM(all.map(p => SUM((p.days || []).map(d => SUM(d.v))))) || 1;
    const big4 = RAW.meta.big4;
    const items = RAW.meta.items;
    const o = {};
    keys.forEach(k => {
      let s = 0;
      if (big4[k]) {
        big4[k].forEach(x => { const idx = items.indexOf(x); if (idx >= 0) all.forEach(p => (p.days || []).forEach(d => { s += d.v[idx] || 0; })); });
      } else {
        const idx = items.indexOf(k);
        if (idx >= 0) all.forEach(p => (p.days || []).forEach(d => { s += d.v[idx] || 0; }));
      }
      o[k] = s / total;
    });
    return o;
  }

  /**
   * 「指标」口径（源表「营业厅个人完成」）
   *   RAW.annualTargets[name] = { year: <2026年指标>, q: {Q1..Q4} }
   *   - 全期（gran='all'）→ 年度指标：公司/厅里下达的「2026年指标」
   *     全厅合计 22,870,000 元 = 2287 万（源表小计行 C18）
   *   - 季度/半年 → 该期对应的年度指标季度分解之和
   *   - 月/周/日 → 该期对应的月度目标（源表「X月目标」列）折算
   * 「自驱指标」= 12 个月「X月目标」列之和（团队自行分解后累加），全厅 25,484,200 元 = 2548 万
   */
  function annualTargetFor(RAW, name, period, gran) {
    const a = (RAW.annualTargets || {})[name];
    if (!a) return 0;
    if (gran === 'all') return Number(a.year) || 0;
    if (gran === 'quarter' || gran === 'half') {
      // 期间标识形如 '2026-Q1' / '2026-H1'：季度取 'Q' + 数字，半年度取 'H1'/'H2'
      const tail = period.slice(5);          // 'Q1' / 'H1' / 'H2'
      let qs;
      if (gran === 'quarter') qs = [tail];
      else qs = (tail === 'H1') ? ['Q1', 'Q2'] : ['Q3', 'Q4'];
      return SUM(qs.map(k => Number((a.q || {})[k]) || 0));
    }
    // 月/周/日：回落到月度目标口径
    return targetFor(RAW, name, period, gran);
  }

  /** 「自驱指标」：12 个月月度目标之和（全期），子期间按月度目标折算 */
  function selfTargetFor(RAW, name, period, gran) {
    const t = RAW.targets[name] || {};
    if (gran === 'all') return SUM(Object.values(t));
    return targetFor(RAW, name, period, gran);
  }

  function buildPeople(RAW, side, gran, period) {
    const items = RAW.meta.items, big4 = RAW.meta.big4;
    return RAW.people
      .filter(p => p.side === side && !p.excluded)
      .map(p => {
        const ds = (p.days || []).filter(d => periodOf(d.d, gran) === period);
        const it = {}; items.forEach((k, i) => { it[k] = 0; });
        ds.forEach(d => d.v.forEach((v, i) => { it[items[i]] += Number(v) || 0; }));
        items.forEach(k => { it[k] = Math.round(it[k] * 100) / 100; });
        const b4 = {};
        Object.keys(big4).forEach(b => { b4[b] = Math.round(SUM(big4[b].map(k => it[k] || 0)) * 100) / 100; });
        const total = Math.round(SUM(items.map(k => it[k])) * 100) / 100;
        return {
          name: p.name, side: p.side, total,
          target: Math.round(annualTargetFor(RAW, p.name, period, gran)),
          selfTarget: Math.round(selfTargetFor(RAW, p.name, period, gran)),
          days: ds.length, big4: b4, items: it
        };
      });
  }

  function scoreOf(p, mode, weights) {
    if (mode === 'none') return p.total;
    const w = weights || {};
    const keys = mode === 'four' ? Object.keys(p.big4) : Object.keys(p.items);
    const src = mode === 'four' ? p.big4 : p.items;
    return SUM(keys.map(k => src[k] * (+w[k] || 0)));
  }

  // 计算单个体系（或全厅）的六项指标
  function computeSide(RAW, side, gran, period, mode, weightsOverride) {
    const P = buildPeople(RAW, side, gran, period);
    const TOTAL = SUM(P.map(p => p.total));
    const TARGET = SUM(P.map(p => p.target));
    const SELF_TARGET = SUM(P.map(p => p.selfTarget));
    const DAYS = SUM(P.map(p => p.days));
    const n = P.length;
    const effAvg = n ? SUM(P.map(p => scoreOf(p, mode, weightsOverride) / (p.days || 1))) / n : 0;
    return {
      scope: side,
      headcount: n,
      total: Math.round(TOTAL * 100) / 100,
      target: Math.round(TARGET * 100) / 100,
      selfTarget: Math.round(SELF_TARGET * 100) / 100,
      completion: TARGET ? Math.round(TOTAL / TARGET * 10000) / 10000 : 0,
      selfCompletion: SELF_TARGET ? Math.round(TOTAL / SELF_TARGET * 10000) / 10000 : 0,
      avgPerf: n ? Math.round(TOTAL / n * 100) / 100 : 0,
      avgDaily: DAYS ? Math.round(TOTAL / DAYS * 100) / 100 : 0,
      effDaily: Math.round(effAvg * 100) / 100,
      attendDays: DAYS
    };
  }

  /**
   * 主入口：compute(RAW, {gran, period, mode, weights})
   * 返回 { meta, boards: { all, clerk, guide }, periods }
   */
  function compute(RAW, opts) {
    opts = opts || {};
    const gran = opts.gran || 'all';
    const mode = opts.mode || 'four';
    const periods = allPeriods(RAW, gran);
    const period = opts.period && periods.includes(opts.period) ? opts.period : periods[periods.length - 1];
    const w4 = opts.weights && opts.weights.four ? opts.weights.four : defaultWeights(RAW, Object.keys(RAW.meta.big4), '营业员端');
    const w11 = opts.weights && opts.weights.eleven ? opts.weights.eleven : defaultWeights(RAW, RAW.meta.items, '营业员端');
    const weights = mode === 'four' ? w4 : (mode === 'eleven' ? w11 : null);

    const clerk = computeSide(RAW, '营业员端', gran, period, mode, weights);
    const guide = computeSide(RAW, '导购端', gran, period, mode, weights);
    // 全厅 = 两端合并（重算，避免加权平均带来的误差）
    const allP = buildPeople(RAW, '营业员端', gran, period)
      .concat(buildPeople(RAW, '导购端', gran, period));
    const allTotal = SUM(allP.map(p => p.total));
    const allTarget = SUM(allP.map(p => p.target));
    const allSelfTarget = SUM(allP.map(p => p.selfTarget));
    const allDays = SUM(allP.map(p => p.days));
    const allEff = allP.length ? SUM(allP.map(p => scoreOf(p, mode, weights) / (p.days || 1))) / allP.length : 0;
    const all = {
      scope: '全厅',
      headcount: allP.length,
      total: Math.round(allTotal * 100) / 100,
      target: Math.round(allTarget * 100) / 100,
      selfTarget: Math.round(allSelfTarget * 100) / 100,
      completion: allTarget ? Math.round(allTotal / allTarget * 10000) / 10000 : 0,
      selfCompletion: allSelfTarget ? Math.round(allTotal / allSelfTarget * 10000) / 10000 : 0,
      avgPerf: allP.length ? Math.round(allTotal / allP.length * 100) / 100 : 0,
      avgDaily: allDays ? Math.round(allTotal / allDays * 100) / 100 : 0,
      effDaily: Math.round(allEff * 100) / 100,
      attendDays: allDays
    };

    // ---- 全期（ALL）改用 Excel 年度口径 ----
    // 权威源：源工作簿「营业厅个人完成」的 2026 年指标（D33 分解块合计）
    //        与相应完成情况（每人 12 个月「X月合计」之和）。
    // 非全期（日/周/月/季/半年）仍用日级快照 + Excel 月度/季度指标分解。
    const EA = (RAW.excelAnnual && RAW.excelAnnual.boards) || null;
    if (gran === 'all' && EA && EA.all) {
      const mk = (key, scope, base) => {
        const b = EA[key] || {};
        const days = base.attendDays || 0;
        return Object.assign({}, base, {
          scope: scope,
          headcount: b.headcount != null ? b.headcount : base.headcount,
          total: b.total != null ? b.total : base.total,
          target: b.target != null ? b.target : base.target,
          selfTarget: b.selfTarget != null ? b.selfTarget : base.selfTarget,
          completion: b.completion != null ? b.completion : base.completion,
          selfCompletion: b.selfCompletion != null ? b.selfCompletion : base.selfCompletion,
          avgPerf: (b.headcount && b.total != null) ? Math.round(b.total / b.headcount * 100) / 100 : base.avgPerf,
          avgDaily: days ? Math.round((b.total != null ? b.total : base.total) / days * 100) / 100 : base.avgDaily,
          excelBased: true,
        });
      };
      const allX = mk('all', '全厅', all);
      const clerkX = mk('clerk', '仅营业员', clerk);
      const guideX = mk('guide', '导购', guide);
      return {
        meta: {
          period, gran, mode,
          periodLabel: '全期',
          dataStart: RAW.meta.start,
          dataEnd: RAW.meta.end,
          generatedAt: new Date().toISOString(),
          dataSource: 'excel',
          excelIndicatorSource: (RAW.excelAnnual.meta || {}).indicator_source || '',
          note: '全期口径取自源工作簿「营业厅个人完成」：指标＝D33 年度下达（2185 万），完成情况＝12 个月「X月合计」之和',
        },
        boards: { all: allX, clerk: clerkX, guide: guideX },
        periods,
        checksum: Math.round((allX.total - clerkX.total - guideX.total) * 100) / 100
      };
    }

    return {
      meta: {
        period, gran, mode,
        periodLabel: gran === 'all' ? '全期' : period,
        dataStart: RAW.meta.start,
        dataEnd: RAW.meta.end,
        generatedAt: new Date().toISOString()
      },
      boards: {
        all: all,
        clerk: Object.assign({}, clerk, { scope: '仅营业员' }),
        guide: Object.assign({}, guide, { scope: '导购' })
      },
      periods,
      checksum: Math.round((all.total - clerk.total - guide.total) * 100) / 100
    };
  }

  return { compute, computeSide, buildPeople, defaultWeights, periodOf, allPeriods, targetFor, annualTargetFor, selfTargetFor, isoWeek, SUM };
});
