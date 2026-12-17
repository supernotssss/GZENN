# -*- coding: utf-8 -*-
"""
patch_master6.py —— 母版首页 KPI 改为「全厅 Excel 口径」

背景（2026-12-17 管理员批注）
------------------------------
首页 KPI 前几项原先显示的是**当前业务体系**（默认「仅营业员」）的数字：
  第 1 项 总业绩 = ¥20,688,208（仅营业员）
  第 2 项 指标   = ¥22,301,400（仅营业员的自驱指标）
管理员要求：
  第 1 项 → 显示**整个营业厅 15 个人**的完成情况（源表口径）
  第 2 项 → 显示源工作簿「营业厅个人完成」**D33** 的年度下达指标（2185 万）
并且整个看板的取数改为：Excel「营业厅个人完成」的 2026 年指标 + 相应完成情况。

实现
----
* 「全期」期间启用 Excel 口径（RAW.excelAnnual，由 tools/build_excel_annual.js
  从源工作簿「营业厅个人完成」生成 → tools/refresh_snapshot.py 注入 RAW）：
    - 总业绩 / 指标 / 完成率 / 人均劳效 → Excel 全厅口径（15 人）
    - 人均日劳效 / 当前口径日劳效 → Excel 总业绩 ÷ 全厅出勤人天（日级人天）
* 非全期（日/周/月/季/半年）仍用日级快照口径，不受影响。
* buildPeople 增加 sideFilter 参数，便于取「全厅」人员集合。

幂等：可重复执行（行尾自适应）。
"""

import io
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
MASTER = os.path.join(ROOT, '_archive', '单文件完整版_含双端_2026-12-10.html')


def patch(text, old, new, label):
    """行尾自适应替换（母版可能是 CRLF 或 LF），幂等"""
    if new in text:
        print('SKIP (already applied): ' + label)
        return text
    conv = '\r\n' if '\r\n' in text else '\n'
    o = old.replace('\n', conv)
    n = new.replace('\n', conv)
    if o not in text:
        raise SystemExit('NOT FOUND: ' + label)
    if text.count(o) != 1:
        raise SystemExit('NOT UNIQUE (%d): %s' % (text.count(o), label))
    print('patched: ' + label)
    return text.replace(o, n)


# ---------- A) buildPeople 支持取「全厅」人员集合 ----------
OLD_BUILD = """function buildPeople(){
  const side=state.side, gran=state.gran, period=state.period;
  return RAW.people.filter(p=>p.side===side&&!p.excluded).map(p=>{"""
NEW_BUILD = """function buildPeople(sideFilter){
  const side=sideFilter||state.side, gran=state.gran, period=state.period;
  return RAW.people.filter(p=>!p.excluded&&(sideFilter==="__all__"||p.side===side)).map(p=>{"""

# ---------- B) renderKPI：全期用 Excel 全厅口径 ----------
OLD_KPI = """function renderKPI(){
  const avg=TOTAL/P.length;
  const dayAvg=TOTAL/(DAYS_TOTAL||1);
  const effAvg=SUM(P.map(p=>eff(p)))/P.length;
  const pl=PERIOD_TXT[state.gran];
  /* 全期（ALL）改用 Excel 年度口径：
     权威源＝源工作簿「营业厅个人完成」的 2026 年指标（D33 分解块合计）与相应完成情况 */
  const EA=(RAW.excelAnnual&&RAW.excelAnnual.boards)?RAW.excelAnnual.boards:null;
  const useExcel=!!(EA&&EA.all&&state.gran==='all');
  const eAll=useExcel?EA.all:null;
  const items=[
    useExcel
      ? [pl+"总业绩（Excel 口径 · 全厅）",fmtMoney(eAll.total),"全厅 "+eAll.headcount+" 人 · 源表「营业厅个人完成」","#2563eb"]
      : [pl+"总业绩（全部日期）",fmtMoney(TOTAL),periodLabel()+" · "+state.side+" "+P.length+" 人","#2563eb"],
    useExcel
      ? [pl+"指标（D33 年度下达）",fmtMoney(eAll.target),"源表「营业厅个人完成」D33 合计（2185 万）","#6366f1"]
      : [pl+"指标",fmtMoney(TARGET),"个人目标按期间折算","#6366f1"],
    useExcel
      ? ["完成率",fmtPct(eAll.completion),"Excel 业绩 ÷ D33 年度指标","#10b981"]
      : ["完成率",fmtPct(TARGET?TOTAL/TARGET:0),"业绩 ÷ 指标","#10b981"],
    ["人均劳效",fmtMoney(avg),"总业绩 ÷ "+P.length+" 人","#f59e0b"],
    ["人均日劳效",fmtMoney(dayAvg),"总业绩 ÷ "+DAYS_TOTAL+" 出勤人天","#ec4899"],
    ["当前口径日劳效",fmtMoney(effAvg),MODE_TXT[state.mode]+" ÷ 出勤天数","#8b5cf6"],
    useExcel
      ? ["全厅",eAll.headcount+" 人","Excel「营业厅个人完成」口径","#0ea5e9"]
      : [state.side,P.length+" 人","全部日期统计 · 拆分见上方对比","#0ea5e9"]
  ];"""

NEW_KPI = """function renderKPI(){
  const avg=TOTAL/P.length;
  const dayAvg=TOTAL/(DAYS_TOTAL||1);
  const effAvg=SUM(P.map(p=>eff(p)))/P.length;
  const pl=PERIOD_TXT[state.gran];
  /* 全期（ALL）改用 Excel 年度口径：
     权威源＝源工作簿「营业厅个人完成」的 2026 年指标（D33 分解块合计）与相应完成情况 */
  const EA=(RAW.excelAnnual&&RAW.excelAnnual.boards)?RAW.excelAnnual.boards:null;
  const useExcel=!!(EA&&EA.all&&state.gran==='all');
  const eAll=useExcel?EA.all:null;
  /* 全厅人员集合（仅 Excel 口径时用到）：出勤人天与加权日劳效都按全厅算 */
  const AP=useExcel?buildPeople("__all__"):null;
  const xDays=AP?SUM(AP.map(p=>p.days)):0;
  const xEff=AP&&AP.length?SUM(AP.map(p=>eff(p)))/AP.length:0;
  const items=[
    useExcel
      ? [pl+"总业绩（Excel 口径 · 全厅）",fmtMoney(eAll.total),"全厅 "+eAll.headcount+" 人 · 源表「营业厅个人完成」","#2563eb"]
      : [pl+"总业绩（全部日期）",fmtMoney(TOTAL),periodLabel()+" · "+state.side+" "+P.length+" 人","#2563eb"],
    useExcel
      ? [pl+"指标（D33 年度下达）",fmtMoney(eAll.target),"源表「营业厅个人完成」D33 合计（2185 万）","#6366f1"]
      : [pl+"指标",fmtMoney(TARGET),"个人目标按期间折算","#6366f1"],
    useExcel
      ? ["完成率",fmtPct(eAll.completion),"Excel 业绩 ÷ D33 年度指标","#10b981"]
      : ["完成率",fmtPct(TARGET?TOTAL/TARGET:0),"业绩 ÷ 指标","#10b981"],
    useExcel
      ? ["人均劳效",fmtMoney(eAll.total/eAll.headcount),"Excel 总业绩 ÷ "+eAll.headcount+" 人","#f59e0b"]
      : ["人均劳效",fmtMoney(avg),"总业绩 ÷ "+P.length+" 人","#f59e0b"],
    useExcel
      ? ["人均日劳效",fmtMoney(eAll.total/xDays),"Excel 总业绩 ÷ "+xDays+" 出勤人天","#ec4899"]
      : ["人均日劳效",fmtMoney(dayAvg),"总业绩 ÷ "+DAYS_TOTAL+" 出勤人天","#ec4899"],
    useExcel
      ? ["当前口径日劳效",fmtMoney(xEff),MODE_TXT[state.mode]+" ÷ 全厅出勤天数","#8b5cf6"]
      : ["当前口径日劳效",fmtMoney(effAvg),MODE_TXT[state.mode]+" ÷ 出勤天数","#8b5cf6"],
    useExcel
      ? ["全厅",eAll.headcount+" 人","Excel「营业厅个人完成」口径","#0ea5e9"]
      : [state.side,P.length+" 人","全部日期统计 · 拆分见上方对比","#0ea5e9"]
  ];"""


def main():
    if not os.path.isfile(MASTER):
        raise SystemExit('母版不存在: ' + MASTER)
    text = io.open(MASTER, encoding='utf-8', newline='').read()
    text = patch(text, OLD_BUILD, NEW_BUILD, 'buildPeople 支持取全厅人员集合')
    text = patch(text, OLD_KPI, NEW_KPI, '首页 KPI 全期改为全厅 Excel 口径（含人均类指标）')
    io.open(MASTER, 'w', encoding='utf-8', newline='').write(text)
    print('母版已更新: ' + MASTER)


if __name__ == '__main__':
    main()
