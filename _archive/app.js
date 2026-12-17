
let RAW = window.__APP_SNAPSHOT__;
const BIG4 = ["燃气具","暗装业务","安防产品","保险产品"];
const ITEMS = RAW.meta.items;                       // 11 项标准名（来自数据）
// 展示名 -> 数据名
const DISP2ITEM = {"生态：美的/净水器/林内":"生态美的","E安卫士/波纹管":"E安卫士","生态：欧派业务":"生态欧派"};
const itemKey = d => DISP2ITEM[d]||d;
const I2B = {};
RAW.meta.big4 && Object.entries(RAW.meta.big4).forEach(([b,ks])=>ks.forEach(k=>{
  const disp=Object.keys(DISP2ITEM).find(d=>DISP2ITEM[d]===k)||k; I2B[disp]=b;
}));
const CLR = {"燃气具":"#f59e0b","暗装业务":"#10b981","安防产品":"#6366f1","保险产品":"#ec4899","总业绩":"#2563eb","营业员端":"#2563eb","导购端":"#8b5cf6"};
const MODE_TXT = {four:"四大类加权",eleven:"十一项加权",none:"总业绩·不加权"};
const SUM = a => a.reduce((x,y)=>x+y,0);

/* ============ 时间粒度聚合引擎 ============ */
// 每个粒度：从某人每日明细中筛出属于该期间的日，聚合成业绩对象
const PERIODS = ["day","week","month","quarter","half","all"];
const PERIOD_TXT = {day:"日",week:"周",month:"月",quarter:"季度",half:"半年",all:"全期"};
function isoWeek(d){ // 返回 YYYY-Www
  const dt=new Date(d+"T00:00:00"); const t=new Date(dt.valueOf());
  const dayn=(dt.getDay()+6)%7; t.setDate(t.getDate()-dayn+3);
  const first=new Date(t.getFullYear(),0,4); const fday=(first.getDay()+6)%7;
  first.setDate(first.getDate()-fday+3);
  const w=1+Math.round((t-first)/604800000);
  return t.getFullYear()+"-W"+String(w).padStart(2,"0");
}
function periodOf(dateStr,gran){
  const y=+dateStr.slice(0,4), m=+dateStr.slice(5,7);
  if(gran==="day") return dateStr;
  if(gran==="week") return isoWeek(dateStr);
  if(gran==="month") return dateStr.slice(0,7);
  if(gran==="quarter") return y+"-Q"+Math.ceil(m/3);
  if(gran==="half") return y+"-H"+(m<=6?1:2);
  return "ALL";
}
// 生成当前粒度下的所有期间 key（按时间升序）
function allPeriods(gran){
  const set=new Set();
  RAW.people.forEach(p=>p.days.forEach(d=>set.add(periodOf(d.d,gran))));
  return [...set].sort();
}
// 目标：把月度目标按期间覆盖的月份求和
function targetFor(name,period,gran){
  const t=RAW.targets[name]||{};
  if(gran==="all") return SUM(Object.values(t));
  if(gran==="month") return t[+period.slice(5,7)]||0;
  if(gran==="quarter"||gran==="half"){
    const q=period.slice(6); let months=[];
    if(gran==="quarter"){ const n=+q; months=[(n-1)*3+1,(n-1)*3+2,(n-1)*3+3]; }
    else { months = q==="H1"?[1,2,3,4,5,6]:[7,8,9,10,11,12]; }
    const y=+period.slice(0,4); if(y!==2026) return 0;
    return SUM(months.map(m=>t[m]||0));
  }
  // week/day：按月目标 × 该期间工作日占该月工作日比例
  const p0=gran==="week"?period:period.slice(0,7);
  const days=allPeriods(gran==="week"?"week":"day").filter(k=>gran==="week"?k===p0:(k.slice(0,7)===p0));
  const month=gran==="week"?(function(){const k=[...new Set(RAW.people.flatMap(p=>p.days.filter(d=>isoWeek(d.d)===p0).map(d=>d.d.slice(0,7))))][0];return k;})():p0;
  const mt=t[+month.slice(5,7)]||0;
  const monthWorkdays=new Set(RAW.people.flatMap(p=>p.days.filter(d=>d.d.slice(0,7)===month).map(d=>d.d))).size||1;
  return mt*days.length/monthWorkdays;
}
// 聚合出当前端、当前粒度、当前期间的人群 P
function buildPeople(){
  const side=state.side, gran=state.gran, period=state.period;
  return RAW.people.filter(p=>p.side===side&&!p.excluded).map(p=>{
    const ds=p.days.filter(d=>periodOf(d.d,gran)===period);
    const items={}; ITEMS.forEach((it,i)=>items[it]=0);
    ds.forEach(d=>d.v.forEach((v,i)=>items[ITEMS[i]]+=v));
    ITEMS.forEach(it=>items[it]=Math.round(items[it]*100)/100);
    const big4={}; BIG4.forEach(b=>big4[b]=Math.round(SUM(RAW.meta.big4[b].map(k=>items[itemKey(k)]||0))*100)/100);
    const total=Math.round(SUM(ITEMS.map(it=>items[it]))*100)/100;
    return { name:p.name, side:p.side, total,
      target:Math.round(targetFor(p.name,period,gran)),
      days:ds.length, big4, items };
  });
}

/* ---------- 全部日期 / 工作日 / 周六日口径对比 ---------- */
const HOLIDAY_WEEKDAY_DATES = new Set(["2026-01-01", "2026-01-02", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20", "2026-02-23", "2026-04-06", "2026-05-01", "2026-05-04", "2026-05-05", "2026-06-19", "2026-09-25", "2026-10-01", "2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07"]);
const MAKEUP_WORKDATES = new Set(["2026-01-04", "2026-02-14", "2026-02-28", "2026-05-09", "2026-09-20", "2026-10-10"]);
function dateKind(ds){
  if(HOLIDAY_WEEKDAY_DATES.has(ds)) return "holiday";
  if(MAKEUP_WORKDATES.has(ds)) return "work";
  const dow=new Date(ds+"T00:00:00").getDay();
  return (dow===0||dow===6) ? "weekend" : "work";
}
function round2(n){ return Math.round(n*100)/100; }
function emptyScopeBucket(){ return {all:0,work:0,weekend:0,holiday:0,records:0}; }
function scopeAgg(){
  const out={all:0,work:0,weekend:0,holiday:0,records:0,people:[],months:{},
    bySide:{"营业员端":emptyScopeBucket(),"导购端":emptyScopeBucket()}};
  RAW.people.forEach(p=>{
    const side=out.bySide[p.side]||(out.bySide[p.side]=emptyScopeBucket());
    const person={name:p.name,side:p.side,all:0,work:0,weekend:0,holiday:0,records:0,workDays:0,weekendDays:0,holidayDays:0};
    p.days.forEach(d=>{
      if(periodOf(d.d,state.gran)!==state.period) return;
      const v=SUM(d.v), k=dateKind(d.d), m=d.d.slice(0,7);
      person.all+=v; person[k]+=v; person.records++; person[k+"Days"]++;
      side.all+=v; side[k]+=v; side.records++;
      out.all+=v; out[k]+=v; out.records++;
      if(!out.months[m]) out.months[m]=emptyScopeBucket();
      out.months[m].all+=v; out.months[m][k]+=v; out.months[m].records++;
    });
    person.all=round2(person.all); person.work=round2(person.work);
    person.weekend=round2(person.weekend); person.holiday=round2(person.holiday);
    if(p.side===state.side) out.people.push(person);
  });
  Object.keys(out.bySide).forEach(k=>{ const b=out.bySide[k]; b.all=round2(b.all); b.work=round2(b.work); b.weekend=round2(b.weekend); b.holiday=round2(b.holiday); });
  ["all","work","weekend","holiday"].forEach(k=>{
    const sorted=[...out.people].sort((a,b)=>b[k]-a[k]);
    sorted.forEach((p,i)=>{ p[k+"Rank"]=i+1; });
  });
  return out;
}
function scopeTabs(){
  document.querySelectorAll(".scope-tab").forEach(b=>b.classList.toggle("on",b.dataset.scope===scopeView));
  ["summary","monthly","people"].forEach(k=>{
    const el=document.getElementById("scope"+k.charAt(0).toUpperCase()+k.slice(1));
    if(el) el.classList.toggle("on",scopeView===k);
  });
}
function renderScope(){
  const a=scopeAgg(), total=a.all||1;
  const desc=document.getElementById("scopeDesc");
  if(desc) desc.innerHTML="当前业务体系 <b>"+esc(state.side)+"</b>　·　期间 <b>"+esc(periodLabel())+
    "</b>　·　全部人员 <b>"+a.records+"</b> 条人员日记录；下方金额均按当前期间过滤。";
  const boxes=[
    ["全部日期","all","#2563eb","含工作日、周六日、节假日全部业绩"],
    ["仅工作日","work","#10b981","周一至周五 − 节假日 + 调休周末"],
    ["仅周六日","weekend","#f59e0b","日历周六日 − 调休上班 6 天"],
    ["节假日工作日","holiday","#ec4899","落在周一至周五的公共假期"]
  ].map(x=>{
    const v=a[x[1]];
    return '<div class="scope-kpi" style="--sc:'+x[2]+'"><div class="lab">'+x[0]+'</div><div class="val num">'+fmtMoney(v)+
      '</div><div class="sub">占全部日期 '+fmtPct(v/total)+'　·　'+x[3]+'</div></div>';
  }).join("");
  const sideRows=[["双体系合计",a]].concat(Object.keys(a.bySide).map(k=>[k,a.bySide[k]])).map(r=>{
    const b=r[1], t=b.all||1;
    return '<tr><td>'+esc(r[0])+'</td><td class="num">'+fmtMoney(b.all)+'</td><td class="num">'+fmtMoney(b.work)+
      '</td><td class="num">'+fmtMoney(b.weekend)+'</td><td class="num">'+fmtMoney(b.holiday)+
      '</td><td class="num">'+fmtPct(b.work/t)+'</td><td class="num">'+fmtPct(b.weekend/t)+
      '</td><td class="num">'+fmtPct(b.holiday/t)+'</td><td class="num">'+b.records+'</td></tr>';
  }).join("");
  const recon=round2(a.all-a.work-a.weekend-a.holiday);
  document.getElementById("scopeSummary").innerHTML=
    '<div class="scope-kpis">'+boxes+'</div>'+
    '<div class="tscroll" style="max-height:260px"><table class="scope-table"><thead><tr><th>业务体系</th><th>全部日期</th><th>仅工作日</th><th>仅周六日</th><th>节假日工作日</th><th>工作日占比</th><th>周六日占比</th><th>节假日占比</th><th>人员日记录</th></tr></thead><tbody>'+sideRows+'</tbody></table></div>'+
    '<div class="scope-note"><b>勾稽校验</b>：全部日期 − 仅工作日 − 仅周六日 − 节假日工作日 = <b class="num">'+fmtMoney(recon)+'</b>（应为 ¥0）。</div>';

  const months=Object.keys(a.months).sort();
  const monthRows=months.map(m=>{
    const b=a.months[m], t=b.all||1;
    return '<tr><td>'+m+'</td><td class="num">'+fmtMoney(b.all)+'</td><td class="num">'+fmtMoney(b.work)+
      '</td><td class="num">'+fmtMoney(b.weekend)+'</td><td class="num">'+fmtMoney(b.holiday)+
      '</td><td><div class="scope-stack"><i class="s-work" style="width:'+(b.work/t*100).toFixed(2)+'%"></i>'+
      '<i class="s-weekend" style="width:'+(b.weekend/t*100).toFixed(2)+'%"></i>'+
      '<i class="s-holiday" style="width:'+(b.holiday/t*100).toFixed(2)+'%"></i></div></td>'+
      '<td class="num">'+fmtPct(b.weekend/t)+'</td></tr>';
  }).join("");
  document.getElementById("scopeMonthly").innerHTML=
    '<div class="tscroll" style="max-height:420px"><table class="scope-table"><thead><tr><th>月份</th><th>全部日期</th><th>仅工作日</th><th>仅周六日</th><th>节假日工作日</th><th>日期结构</th><th>周六日占比</th></tr></thead><tbody>'+
    (monthRows||'<tr><td colspan="7">当前期间暂无数据</td></tr>')+'</tbody></table></div>'+
    '<div class="scope-note">结构条颜色：绿 = 仅工作日，橙 = 仅周六日，粉 = 节假日工作日；月度表按双体系合计展示，用于比较全年各月结构变化。</div>';

  const people=[...a.people].sort((x,y)=>y.all-x.all);
  const peopleRows=people.map(p=>{
    const t=p.all||1;
    return '<tr><td>'+esc(p.name)+'</td><td class="num">'+fmtMoney(p.all)+'</td><td class="num">'+fmtMoney(p.work)+
      '</td><td class="num">'+fmtMoney(p.weekend)+'</td><td class="num">'+fmtMoney(p.holiday)+
      '</td><td class="num">'+fmtPct(p.weekend/t)+'</td><td><span class="rkcell '+(p.allRank<=3?"top":"")+'">'+p.allRank+'</span></td>'+
      '<td><span class="rkcell '+(p.workRank<=3?"top":"")+'">'+p.workRank+'</span></td></tr>';
  }).join("");
  document.getElementById("scopePeople").innerHTML=
    '<div class="tscroll" style="max-height:460px"><table class="scope-table"><thead><tr><th>姓名</th><th>全部日期</th><th>仅工作日</th><th>仅周六日</th><th>节假日工作日</th><th>周六日占比</th><th>全部排名</th><th>工作日排名</th></tr></thead><tbody>'+
    (peopleRows||'<tr><td colspan="8">当前期间暂无数据</td></tr>')+'</tbody></table></div>'+
    '<div class="scope-note">单人拆分跟随顶部「业务体系」与「统计期间」；金额均为净业绩（含负数退款冲销）。</div>';
  scopeTabs();
}
function setScopeView(v){ scopeView=v; renderScope(); }
document.querySelectorAll(".scope-tab").forEach(b=>b.addEventListener("click",()=>setScopeView(b.dataset.scope)));
document.querySelectorAll("[data-jump]").forEach(b=>b.addEventListener("click",()=>{
  const el=document.querySelector(b.dataset.jump); if(el) el.scrollIntoView({behavior:"smooth",block:"start"});
}));

const LS = "gzxa_eff_v3_full_year";
let state = { side:"营业员端", gran:"all", period:"ALL", biz:"总业绩", mode:"four", unit:"month",
  w4:{}, w11:{}, sortKey:"total", sortDir:-1, q:"", wOpen:false, expand:{}, _wInit:false };
try{ const s=JSON.parse(localStorage.getItem(LS)||"{}"); if(s.w4&&s.w11&&s.ver==="full-year-2026"){ state=Object.assign(state,{w4:s.w4,w11:s.w11,expand:{},wOpen:false}); } }catch(e){}

let P=[], TOTAL=0, TARGET=0, DAYS_TOTAL=0, DW4={}, DW11={};
let scopeView="summary";
function initData(){
  const ps=allPeriods(state.gran);
  if(!state.period||!ps.includes(state.period)) state.period=ps[ps.length-1];
  P=buildPeople();
  TOTAL=SUM(P.map(p=>p.total)); TARGET=SUM(P.map(p=>p.target));
  DAYS_TOTAL=SUM(P.map(p=>p.days));
  // 默认权重按当前端的全期实际业务占比（不随期间变，保持稳定基准）
  DW4=defaultW(BIG4); DW11=defaultW(ITEMS);
  // 首次或权重为空时用默认占比初始化
  if(!state._wInit || !state.w4 || !Object.keys(state.w4).length){ state.w4={...DW4}; state.w11={...DW11}; state._wInit=true; }
}
const bizVal = (p,name) => name==="总业绩" ? p.total : (BIG4.includes(name) ? p.big4[name] : p.items[name]);
const bizTotal = (name) => SUM(P.map(p=>bizVal(p,name)));
function defaultW(keys,force){
  const all=RAW.people.filter(p=>p.side===state.side&&!p.excluded);
  const t=SUM(all.map(p=>SUM(p.days.map(d=>SUM(d.v)))))||1;
  const o={}; keys.forEach(k=>{
    let s=0; all.forEach(p=>p.days.forEach(d=>{
      if(BIG4.includes(k)) s+=SUM(RAW.meta.big4[k].map(x=>d.v[ITEMS.indexOf(itemKey(x))]||0));
      else s+=d.v[ITEMS.indexOf(itemKey(k))]||0;
    })); o[k]=s/t;
  }); return o;
}

function weights(){ return state.mode==="four"?state.w4:(state.mode==="eleven"?state.w11:null); }
function wKeys(){ return state.mode==="four"?BIG4:(state.mode==="eleven"?ITEMS:[]); }
function wSum(){ const w=weights(); if(!w) return 1; return SUM(wKeys().map(k=>+w[k]||0)); }
function score(p,mode){
  const m=mode||state.mode;
  if(m==="none") return p.total;
  const w = m==="four"?state.w4:state.w11;
  const ks = m==="four"?BIG4:ITEMS;
  return SUM(ks.map(k=>(m==="four"?p.big4[k]:p.items[k])*(+w[k]||0)));
}
function ranks(arr,valFn){
  const sorted=[...arr].sort((a,b)=>valFn(b)-valFn(a));
  const m={}; let last=null,rk=0;
  sorted.forEach((x,i)=>{ const v=valFn(x); if(last===null||Math.abs(v-last)>1e-9){rk=i+1;last=v;} m[x.name]=rk; });
  return {sorted,map:m};
}
const fmtInt = n => Math.round(n).toLocaleString("zh-CN");
const fmtMoney = n => "¥"+fmtInt(n);
const fmtPct = (n,d=1) => (n*100).toFixed(d)+"%";
const esc = s => String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* ---------- 业绩 / 劳效折算 ---------- */
const daysOf = p => p.days||1;
const isDay = () => state.unit==="day";
const per = (p,v) => isDay() ? v/daysOf(p) : v;            // 按当前单位折算
const eff = (p,mode) => score(p,mode)/daysOf(p);            // 当前口径「日劳效」
const U = () => isDay() ? "元/天" : "元";
const fmtV = v => isDay()
  ? "¥"+v.toLocaleString("zh-CN",{minimumFractionDigits:0,maximumFractionDigits:1})
  : "¥"+fmtInt(v);
const unitLab = () => isDay() ? "日劳效" : "劳效";

/* ---------- KPI ---------- */
function renderKPI(){
  const avg=TOTAL/P.length;
  const dayAvg=TOTAL/(DAYS_TOTAL||1);
  const effAvg=SUM(P.map(p=>eff(p)))/P.length;
  const pl=PERIOD_TXT[state.gran];
  const items=[
    [pl+"总业绩（全部日期）",fmtMoney(TOTAL),periodLabel()+" · "+state.side+" "+P.length+" 人","#2563eb"],
    [pl+"指标",fmtMoney(TARGET),"个人目标按期间折算","#6366f1"],
    ["完成率",fmtPct(TARGET?TOTAL/TARGET:0),"业绩 ÷ 指标","#10b981"],
    ["人均劳效",fmtMoney(avg),"总业绩 ÷ "+P.length+" 人","#f59e0b"],
    ["人均日劳效",fmtMoney(dayAvg),"总业绩 ÷ "+DAYS_TOTAL+" 出勤人天","#ec4899"],
    ["当前口径日劳效",fmtMoney(effAvg),MODE_TXT[state.mode]+" ÷ 出勤天数","#8b5cf6"],
    [state.side,P.length+" 人","全部日期统计 · 拆分见上方对比","#0ea5e9"]
  ];
  document.getElementById("kpis").innerHTML=items.map(([l,v,s,c])=>
    `<div class="kpi" style="--kc:${c}"><div class="lab">${l}</div><div class="val num">${v}</div><div class="sub">${s}</div></div>`).join("");
}
function periodLabel(){
  const p=state.period, g=state.gran;
  if(g==="day") return p;
  if(g==="week"){ const m=p.slice(0,4); const w=p.slice(6); return m+" 第"+(+w)+"周"; }
  if(g==="month") return p;
  if(g==="quarter") return p.slice(0,4)+" 第"+p.slice(6)+"季度";
  if(g==="half") return p.slice(0,4)+" "+p.slice(5)+"半年";
  return "全期";
}

/* ---------- status ---------- */
function renderStatus(){
  const s=wSum(), ok=Math.abs(s-1)<0.0005, n=state.mode==="four"?4:(state.mode==="eleven"?11:0);
  const base = state.mode==="none" ? "总业绩" : `Σ(各业务业绩 × 权重)，${n} 项`;
  const f = isDay()
    ? `日劳效 = ${state.mode==="none"?"总业绩":"加权劳效"} ÷ 出勤天数`
    : `劳效 = ${base}${state.mode==="none"?"（不使用权重）":""}`;
  const el=document.getElementById("status");
  el.className="status"+(ok?"":" bad");
  el.innerHTML=`
    <div class="st-item"><span class="k">业务体系</span><span class="v" style="color:${state.side==='导购端'?'#8b5cf6':'#2563eb'}">${state.side}</span></div>
    <div class="st-item"><span class="k">统计期间</span><span class="v">${periodLabel()}</span></div>
    <div class="st-item"><span class="k">计算口径</span><span class="v">${MODE_TXT[state.mode]}</span></div>
    <div class="st-item"><span class="k">业务划分</span><span class="v">${n?n+" 项业务":"不划分"}</span></div>
    <div class="st-item"><span class="k">权重合计</span><span class="v num">${(s*100).toFixed(2)}%</span></div>
    <div class="st-item"><span class="k">校验</span><span class="v"><span class="badge ${ok?"ok":"bad"}">${ok?"✓ = 1":"✕ ≠ 1"}</span></span></div>
    <div class="st-item"><span class="k">当前筛选</span><span class="v">${esc(state.biz)}</span></div>
    <div class="formula">${f}</div>`;
  if(!ok) el.insertAdjacentHTML("beforeend",
    `<div class="warnbox" style="width:100%">权重合计为 ${(s*100).toFixed(2)}%，未按 1 归一化，当前排名按现有权重计算。点上方「⚙ 权重配置」→「一键归一化」可自动修正。</div>`);
}

/* ---------- selector ---------- */
function periodOptions(){
  return allPeriods(state.gran).map(k=>{
    let lab=k;
    if(state.gran==="week") lab=k.slice(0,4)+" 第"+(+k.slice(6))+"周";
    else if(state.gran==="quarter") lab=k.slice(0,4)+" 第"+k.slice(6)+"季度";
    else if(state.gran==="half") lab=k.slice(0,4)+" "+k.slice(5)+"半年";
    else if(state.gran==="all"){ const ds=RAW.people.flatMap(p=>p.days.map(d=>d.d)).sort(); lab=ds[0].replace(/-/g,"/")+"–"+ds[ds.length-1].replace(/-/g,"/")+" 全期"; }
    return {k,lab};
  });
}
function renderSelect(){
  const opts=["总业绩",...BIG4,...ITEMS];
  const el=document.getElementById("bizSel");
  el.innerHTML=opts.map(o=>`<option value="${esc(o)}"${o===state.biz?" selected":""}>${esc(o)}</option>`).join("");
  const pes=document.getElementById("periodSel");
  pes.innerHTML=periodOptions().map(o=>`<option value="${o.k}"${o.k===state.period?" selected":""}>${esc(o.lab)}</option>`).join("");
  document.querySelectorAll("#modeSeg button").forEach(b=>b.classList.toggle("on",b.dataset.mode===state.mode));
  document.querySelectorAll("#unitSeg button").forEach(b=>b.classList.toggle("on",b.dataset.unit===state.unit));
  document.querySelectorAll("#sideSeg button").forEach(b=>b.classList.toggle("on",b.dataset.side===state.side));
  document.querySelectorAll("#granSeg button").forEach(b=>b.classList.toggle("on",b.dataset.gran===state.gran));
  if(document.getElementById("tagRange"))
    document.getElementById("tagRange").textContent="统计期 "+RAW.meta.start.replaceAll("-","/")+" – "+RAW.meta.end.replaceAll("-","/")+"（含全部日期）";
}

/* ---------- weights ---------- */
function wboxHTML(id,title,keys,dw,w,keysTotal){
  const s=SUM(keys.map(k=>+w[k]||0)), ok=Math.abs(s-1)<0.0005;
  return `<div class="wh"><span>${title}</span><small>黄色可编辑 · 单位 %</small></div>`+
    keys.map(k=>`<div class="wrow">
      <span class="nm" title="${esc(k)}"><i style="background:${CLR[I2B[k]||k]||"#94a3b8"}"></i>${esc(k)}</span>
      <span class="pct num">占比 ${fmtPct(dw[k],2)}</span>
      <input type="number" step="0.01" min="0" max="100" data-w="${id}" data-k="${esc(k)}" value="${((+w[k]||0)*100).toFixed(2)}" aria-label="${esc(k)}权重">
    </div>`).join("")+
    `<div class="wsum"><span class="t">权重合计</span><span class="r num" id="sum-${id}">${(s*100).toFixed(2)}% <span class="badge ${ok?"ok":"bad"}">${ok?"✓ = 100%":"✕ ≠ 100%"}</span></span></div>`;
}
function updateWSum(){
  [["w4",BIG4,state.w4],["w11",ITEMS,state.w11]].forEach(([id,ks,w])=>{
    const el=document.getElementById("sum-"+id); if(!el) return;
    const s=SUM(ks.map(k=>+w[k]||0)), ok=Math.abs(s-1)<0.0005;
    el.innerHTML=`${(s*100).toFixed(2)}% <span class="badge ${ok?"ok":"bad"}">${ok?"✓ = 100%":"✕ ≠ 100%"}</span>`;
  });
}
function renderWeights(){
  document.getElementById("w4").innerHTML=wboxHTML("w4","模式一 · 四部分业务划分（四大类）",BIG4,DW4,state.w4);
  document.getElementById("w11").innerHTML=wboxHTML("w11","模式二 · 原十一项业务划分",ITEMS,DW11,state.w11);
  document.querySelectorAll("input[data-w]").forEach(inp=>{
    inp.addEventListener("input",e=>{
      const v=parseFloat(e.target.value); const bag=e.target.dataset.w==="w4"?state.w4:state.w11;
      bag[e.target.dataset.k]=isNaN(v)?0:Math.max(0,v)/100;
      save(); updateWSum(); renderAll(true);
    });
  });
}
function save(){ try{ localStorage.setItem(LS,JSON.stringify({ver:"full-year-2026",w4:state.w4,w11:state.w11,_wInit:state._wInit})); }catch(e){} }

/* ---------- rank lists ---------- */
function rankHTML(sorted,valFn,color,total,showPct){
  const max=Math.max(...sorted.map(valFn),1);
  return `<div class="rank-list">`+sorted.map((p,i)=>{
    const v=valFn(p), rk=i+1;
    return `<div class="rrow"><div class="fill" style="width:${(v/max*100).toFixed(1)}%;background:${color}"></div>
      <span class="rk ${rk<=3?"m"+rk:""}">${rk}</span>
      <span class="nm">${esc(p.name)}${showPct?`<small>占 ${fmtPct(v/total,1)}</small>`:""}</span>
      <span class="vv num">${fmtV(v)}</span></div>`;
  }).join("")+`</div>`;
}
function renderBizRank(){
  const b=state.biz, t=bizTotal(b), r=ranks(P,p=>per(p,bizVal(p,b)));
  const subt = isDay() ? `该项日均 <b class="num">${fmtV(t/DAYS_TOTAL)}</b>　·　` : "";
  document.getElementById("bizDesc").innerHTML=
    `${esc(b)}　·　该项合计 <b class="num">${fmtMoney(t)}</b>　·　${subt}共 ${P.length} 人，按${isDay()?"日劳效":"业绩"}降序`;
  document.getElementById("bizRank").innerHTML=rankHTML(r.sorted,p=>per(p,bizVal(p,b)),CLR[b]||"#2563eb",t,true);
}
function renderTotRank(){
  const r=ranks(P,p=>per(p,score(p))), t=SUM(P.map(p=>score(p)));
  const lab = (state.mode==="none"?"总业绩":MODE_TXT[state.mode]+"劳效") + (isDay()?"（日）":"");
  document.getElementById("totDesc").innerHTML=
    `${lab}　·　${isDay()?`日均合计 <b class="num">${fmtV(t/DAYS_TOTAL)}</b>`:`合计 <b class="num">${fmtMoney(t)}</b>`}　·　按当前口径实时计算`;
  document.getElementById("totRank").innerHTML=rankHTML(r.sorted,p=>per(p,score(p)),"#2563eb",t,true);
}
function renderBig4(){
  document.getElementById("big4").innerHTML=BIG4.map(k=>{
    const t=bizTotal(k), r=ranks(P,p=>per(p,p.big4[k])), n=state.expand[k]?P.length:5;
    const list=r.sorted.slice(0,n).map((p,i)=>{
      const v=per(p,p.big4[k]), max=per(r.sorted[0],r.sorted[0].big4[k])||1;
      return `<div class="rrow"><div class="fill" style="width:${(v/max*100).toFixed(1)}%;background:${CLR[k]}"></div>
        <span class="rk ${i<3?"m"+(i+1):""}">${i+1}</span>
        <span class="nm">${esc(p.name)}</span><span class="vv num">${fmtV(v)}</span></div>`;
    }).join("");
    return `<div class="mini"><div class="mh"><span class="t"><i style="background:${CLR[k]}"></i>${k}</span>
      <span class="amt num">${fmtMoney(t)}</span></div>
      <div class="msub">占总业绩 ${fmtPct(t/TOTAL)}　·　日均 ${fmtV(t/DAYS_TOTAL)}　·　默认权重 ${fmtPct(DW4[k],2)}</div>
      ${list}<button class="more" data-exp="${esc(k)}">${state.expand[k]?"收起":"展开全部 "+P.length+" 人 ▾"}</button></div>`;
  }).join("");
  document.querySelectorAll("[data-exp]").forEach(b=>b.onclick=()=>{
    const k=b.dataset.exp; state.expand[k]=!state.expand[k]; renderBig4();
  });
}

/* ---------- 日劳效专榜 ---------- */
function renderDayRank(){
  const r=ranks(P,p=>eff(p)), t=SUM(P.map(p=>eff(p)));
  const avgDays=Math.round(DAYS_TOTAL/P.length);
  document.getElementById("dDesc").innerHTML=
    `日劳效 = 当前口径劳效 ÷ 出勤天数　·　口径 ${MODE_TXT[state.mode]}　·　全员 ${avgDays} 天出勤　·　人均日劳效 <b class="num">${fmtMoney(t/P.length)}</b>`;
  document.getElementById("dayRank").innerHTML=rankHTML(r.sorted,p=>eff(p),"#8b5cf6",t,false);
  document.getElementById("dCmp").innerHTML=
    `<thead><tr><th>姓名</th><th>月劳效</th><th>出勤</th><th>日劳效</th></tr></thead><tbody>`+
    r.sorted.map(p=>`<tr><td>${esc(p.name)}</td>
      <td class="num">${fmtMoney(score(p))}</td>
      <td class="num">${daysOf(p)} 天</td>
      <td class="num"><b>${fmtMoney(eff(p))}</b></td></tr>`).join("")+
    `</tbody>`;
}

/* ---------- charts ---------- */
function renderCharts(){
  const cx=85,cy=85,R=62,r=42; let acc=0; let paths="";
  BIG4.forEach(k=>{
    const frac=bizTotal(k)/TOTAL, a0=acc*2*Math.PI-Math.PI/2, a1=(acc+frac)*2*Math.PI-Math.PI/2;
    acc+=frac;
    const large=frac>0.5?1:0;
    const p=(rad,ang)=>[cx+rad*Math.cos(ang),cy+rad*Math.sin(ang)];
    const [x0,y0]=p(R,a0),[x1,y1]=p(R,a1),[x2,y2]=p(r,a1),[x3,y3]=p(r,a0);
    paths+=`<path d="M${x0} ${y0} A${R} ${R} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r} ${r} 0 ${large} 0 ${x3} ${y3} Z" fill="${CLR[k]}" stroke="#fff" stroke-width="2"/>`;
  });
  document.getElementById("donut").innerHTML=paths+
    `     <text x="85" y="80" text-anchor="middle" font-size="11" fill="#64748b">${periodLabel()}业绩</text>
     <text x="85" y="99" text-anchor="middle" font-size="15" font-weight="700" fill="#0f172a">${(TOTAL/10000).toFixed(1)} 万</text>`;
  document.getElementById("legend").innerHTML=BIG4.map(k=>
    `<div class="li"><i style="background:${CLR[k]}"></i><span class="n">${k}</span>
     <span class="v num">${fmtPct(bizTotal(k)/TOTAL)}</span></div>`).join("");

  const modes=["four","eleven","none"];
  const top=modes.map(m=>ranks(P,p=>per(p,score(p,m))).sorted.slice(0,5));
  document.getElementById("cmp").innerHTML=
    `<thead><tr><th>名次</th>${modes.map(m=>`<th class="${m===state.mode?"on":""}">${MODE_TXT[m]} ${m===state.mode?"（当前）":""}</th>`).join("")}</tr></thead><tbody>`+
    Array.from({length:Math.max(5,...top.map(t=>t.length))},(_,i)=>`<tr><td>${i+1}</td>${modes.map((m,j)=> top[j][i]?
      `<td class="${m===state.mode?"cur":""}">${esc(top[j][i].name)} <span style="color:#94a3b8;font-size:11px" class="num">${fmtV(per(top[j][i],score(top[j][i],m)))}</span></td>`
      :`<td class="${m===state.mode?"cur":""}" style="color:#cbd5e1">—</td>`).join("")}</tr>`).join("")+
    `</tbody>`;
}

/* ---------- table ---------- */
const COLS=[
  {k:"name",t:"姓名",l:true,f:p=>p.name},
  {k:"target",t:"期间指标",f:p=>p.target,money:1},
  {k:"total",t:"总业绩",f:p=>p.total,money:1},
  {k:"rate",t:"完成率",f:p=>p.total/p.target,pct:1},
  {k:"totalRk",t:"总业绩排名",f:p=>rAll.total.map[p.name],rk:1},
  {k:"g",t:"燃气具",f:p=>p.big4["燃气具"],money:1},
  {k:"a",t:"暗装业务",f:p=>p.big4["暗装业务"],money:1},
  {k:"s",t:"安防产品",f:p=>p.big4["安防产品"],money:1},
  {k:"i",t:"保险产品",f:p=>p.big4["保险产品"],money:1},
  {k:"gRk",t:"燃气具排名",f:p=>rAll.g.map[p.name],rk:1},
  {k:"aRk",t:"暗装排名",f:p=>rAll.a.map[p.name],rk:1},
  {k:"sRk",t:"安防排名",f:p=>rAll.s.map[p.name],rk:1},
  {k:"iRk",t:"保险排名",f:p=>rAll.i.map[p.name],rk:1},
  {k:"score4",t:"四大类加权劳效",f:p=>score(p,"four"),money:1},
  {k:"score11",t:"十一项加权劳效",f:p=>score(p,"eleven"),money:1},
  {k:"score",t:"当前口径加权劳效 ★",f:p=>score(p),money:1},
  {k:"scoreRk",t:"当前口径排名",f:p=>rAll.score.map[p.name],rk:1},
  {k:"days",t:"出勤天数",f:p=>p.days},
  {k:"daily",t:"日劳效·总业绩",f:p=>p.total/daysOf(p),money:1},
  {k:"dailyRk",t:"日劳效排名·总业绩",f:p=>rAll.daily.map[p.name],rk:1},
  {k:"effD",t:"日劳效·当前口径 ★",f:p=>eff(p),money:1},
  {k:"effDRk",t:"日劳效排名·当前口径",f:p=>rAll.effD.map[p.name],rk:1}
];
let rAll={};
function cellHTML(c,p){
  const v=c.f(p);
  if(c.rk) return `<span class="rkcell ${v<=3?"top":""}">${v}</span>`;
  if(c.pct){ const good=v>=1; return `<span class="pill ${good?"g":"r"}">${fmtPct(v)}</span>`; }
  if(c.money) return fmtMoney(v);
  if(typeof v==="number") return fmtInt(v);
  return esc(v);
}
function renderTable(){
  rAll={ total:ranks(P,p=>p.total), score:ranks(P,p=>score(p)),
    daily:ranks(P,p=>p.total/daysOf(p)), effD:ranks(P,p=>eff(p)),
    g:ranks(P,p=>p.big4["燃气具"]), a:ranks(P,p=>p.big4["暗装业务"]),
    s:ranks(P,p=>p.big4["安防产品"]), i:ranks(P,p=>p.big4["保险产品"]) };
  const col=COLS.find(c=>c.k===state.sortKey)||COLS[2];
  let rows=P.filter(p=>!state.q||p.name.includes(state.q));
  rows.sort((x,y)=>{ const a=col.f(x),b=col.f(y);
    const r=typeof a==="number"&&typeof b==="number"?a-b:String(a).localeCompare(String(b),"zh-CN");
    return r*state.sortDir; });
  const leader=ranks(P,p=>bizVal(p,state.biz)).sorted[0].name;
  const ar=state.sortDir===-1?"▼":"▲";
  const head=`<thead><tr>${COLS.map(c=>`<th class="${c.l?"l":""}" data-k="${c.k}">${c.t}${c.k===state.sortKey?`<span class="ar">${ar}</span>`:""}</th>`).join("")}</tr></thead>`;
  const body=`<tbody>${rows.map(p=>`<tr class="${p.name===leader?"hl":""}">${COLS.map(c=>
    `<td class="${c.l?"l":""}">${cellHTML(c,p)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  const sum=(f)=>SUM(P.map(f));
  const foot=`<tfoot><tr><td class="l">合计 / 平均</td><td>${fmtMoney(TARGET)}</td><td>${fmtMoney(TOTAL)}</td>
    <td>${fmtPct(TOTAL/TARGET)}</td><td>—</td>
    <td>${fmtMoney(sum(p=>p.big4["燃气具"]))}</td><td>${fmtMoney(sum(p=>p.big4["暗装业务"]))}</td>
    <td>${fmtMoney(sum(p=>p.big4["安防产品"]))}</td><td>${fmtMoney(sum(p=>p.big4["保险产品"]))}</td>
    <td>—</td><td>—</td><td>—</td><td>—</td>
    <td>${fmtMoney(sum(p=>score(p,"four")))}</td><td>${fmtMoney(sum(p=>score(p,"eleven")))}</td>
    <td>${fmtMoney(sum(p=>score(p)))}</td><td>—</td><td>${DAYS_TOTAL}</td>
    <td>${fmtV(TOTAL/DAYS_TOTAL)}</td><td>—</td>
    <td>${fmtV(SUM(P.map(p=>eff(p)))/P.length)}</td><td>—</td></tr></tfoot>`;
  document.getElementById("tbl").innerHTML=head+body+foot;
  document.querySelectorAll("#tbl th[data-k]").forEach(th=>th.onclick=()=>{
    const k=th.dataset.k;
    if(state.sortKey===k) state.sortDir*=-1; else { state.sortKey=k; state.sortDir=-1; }
    renderTable();
  });
  document.getElementById("rowCount").textContent=`显示 ${rows.length} / ${P.length} 人　·　排序：${col.t}`;
}

/* ---------- all ---------- */
function renderAll(skipInputs){
  renderKPI(); renderStatus(); renderSelect(); renderScope();
  if(!skipInputs) renderWeights();
  renderBizRank(); renderTotRank(); renderBig4(); renderDayRank(); renderCharts(); renderTable();
}

/* ---------- events ---------- */
document.getElementById("bizSel").onchange=e=>{ state.biz=e.target.value; save(); renderAll(); };
document.getElementById("periodSel").onchange=e=>{ state.period=e.target.value; initData(); save(); renderAll(); };
document.querySelectorAll("#modeSeg button").forEach(b=>b.onclick=()=>{
  state.mode=b.dataset.mode; save(); renderAll();
});
document.querySelectorAll("#unitSeg button").forEach(b=>b.onclick=()=>{
  state.unit=b.dataset.unit; save(); renderAll();
});
document.querySelectorAll("#sideSeg button").forEach(b=>b.onclick=()=>{
  if(state.side===b.dataset.side) return;
  state.side=b.dataset.side;
  // 切换业务体系 → 权重改为该端实际占比，期间保持
  DW4=defaultW(BIG4); DW11=defaultW(ITEMS);
  state.w4={...DW4}; state.w11={...DW11};
  state.period=""; initData(); save(); renderAll();
});
document.querySelectorAll("#granSeg button").forEach(b=>b.onclick=()=>{
  if(state.gran===b.dataset.gran) return;
  state.gran=b.dataset.gran; state.period=""; initData(); save(); renderAll();
});
document.getElementById("wToggle").onclick=()=>{
  state.wOpen=!state.wOpen;
  document.getElementById("wCard").style.display=state.wOpen?"block":"none";
  if(state.wOpen){ renderWeights(); document.getElementById("wCard").scrollIntoView({behavior:"smooth",block:"nearest"}); }
};
document.getElementById("resetW").onclick=()=>{ state.w4={...DW4}; state.w11={...DW11}; save(); renderAll(); };
document.getElementById("normW").onclick=()=>{
  [["w4",BIG4],["w11",ITEMS]].forEach(([bag,ks])=>{
    const s=SUM(ks.map(k=>+state[bag][k]||0));
    if(s>0) ks.forEach(k=>state[bag][k]=(+state[bag][k]||0)/s);
  });
  save(); renderAll();
};
document.getElementById("q").oninput=e=>{ state.q=e.target.value.trim(); renderTable(); };
document.getElementById("resetSort").onclick=()=>{ state.sortKey="total"; state.sortDir=-1; state.q="";
  document.getElementById("q").value=""; renderTable(); };
document.getElementById("printBtn").onclick=()=>window.print();
document.getElementById("csvBtn").onclick=()=>{
  const cols=COLS; const lines=[cols.map(c=>c.t).join(",")];
  P.forEach(p=>lines.push(cols.map(c=>{
    const v=c.f(p); const s=c.money?Math.round(v):(c.pct?(v*100).toFixed(2)+"%":v);
    return `"${String(s).replace(/"/g,'""')}"`;
  }).join(",")));
  const blob=new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob);
  a.download="营业厅劳效看板_"+state.side+"_"+periodLabel()+".csv"; a.click(); URL.revokeObjectURL(a.href);
};

/* ---------- 版本更新记录 ---------- */
const VERSIONS = [
  {v:"v2.5", date:"2026-12-10", tag:"当前版本", items:[
    "F 分口径由「主厅归属」升级为「人日归属」：员工每天所在营业厅可能不同，一律按人日归属，不再归到出勤天数最多的厅。R = ΣV_it ÷ Σmed(h_it)（med 取同厅同期人日创值中位数）、C = clamp(ΣV_it ÷ T_i, 0.6, 1.5)、K = (1÷D_i)·ΣK(h_it) 按当班厅逐日加权。",
    "F 分新增「口径修正影响」对照表：ΔF 主要来自 R 修正（同侪基准由人均日中位数改为人日创值中位数），K 修正反映跨厅员工真实厅难度；D、创值、目标三项口径未变，ΔF 可完全归因。",
    "逐日厅别取自 13 张营业员个人每日表第 65 列「当班营业厅」，与「排班表」交叉验证 4062 人日 0 冲突；有效出勤人日 1911 个，两套来源逐日一致。",
    "F 分计算经 Python 与 Node（laoxiao_fair_score.js 原版）双实现交叉校验：月度 120 人次 + 整体 10 人全部一致。",
    "延续 v2.4：全年数据重读与指标分解逐月逐品 0 差异、全部日期/仅工作日/仅周六日/节假日对比面板、默认内嵌快照不自动云端覆盖。"
  ]},
  {v:"v2.4", date:"2026-12-09", tag:"", items:[
    "按 20261208 版工作簿全量重读全年数据（2026-01-01 ~ 12-08）：非保险取个人每日表、保险按保险订单结算日归属，合计 23,418,538.79 元，与「营业厅指标分解」逐月逐品核对一致。",
    "范嘉欣（11 月起、业绩 13,626 元）计入总额但不参与排名与 F 分；排名人群与默认权重人群已同步排除。",
    "F 分按新数据重算（laoxiao 实算），覆盖区间延至 12-08。",
    "延续 v2.3：全部日期 / 仅工作日 / 仅周六日 / 节假日对比面板、分区导航、默认内嵌快照不自动云端覆盖。"
  ]},
  {v:"v2.3", date:"2026-12-09", tag:"", items:[
    "新增「全部日期 / 仅工作日 / 仅周六日 / 节假日工作日」口径对比面板，支持总览、月度结构、单人拆分三个视图，并做勾稽校验。",
    "页面重新整理：增加分区导航，将 F 分移到筛选区之后，清理重复口径说明，保留原 7 大分析板块。",
    "明确核心 KPI 与排名默认使用全部日期业绩；F 分仍使用有效出勤日创值，两者口径分开标注。",
    "恢复「期间业绩 / 日劳效」显式切换；localStorage 仅记忆带版本号的权重，避免旧期间缓存污染。",
    "打开页面默认使用已核验的内嵌全年快照，不再自动用云端数据覆盖页面；如需对账可在云端同步面板手动刷新。"
  ]},
  {v:"v2.2", date:"2026-11-16", tag:"", items:[
    "业绩数据迁入云数据库：2026/6/1–11/13 共 1150 条人员日记录与 72 条月度指标已灌入，打开页面按需拉取。",
    "读取改为分页拉取全部记录（绕过单次 1000 行上限），截止日与人数以云端数据为准。",
    "负责人白名单账号可在云端同步面板直接修改业绩，所有修改自动留痕；未登录用户仍可只读查看。",
    "每日 12 点定时任务在同步工作台后，将当日新增数据写入云数据库并自检记录数。"
  ]},
  {v:"v2.1", date:"2026-11-16", tag:"", items:[
    "数据同步至 2026/11/15：补齐 11/3–11/13 的个人每日明细；周末业绩仍不计入，最后有业绩工作日为 11/13。",
    "应用更名为「营业厅劳效看板」，线上分享链接与 appId 保持不变。",
    "口径说明中的统计截止日与工作日天数改为随数据自动更新。"
  ]},
  {v:"v2.0", date:"2026-11-16", tag:"", items:[
    "统计范围扩展为 2026年6月–11月，按工作日统计，周六周日业绩与出勤均不计入。",
    "新增「业务体系」切换：营业员端（10人）与导购端（温静欣、卢好意）两套独立体系，分别聚合、排名、配置权重。",
    "新增「统计粒度」：日 / 周 / 月 / 季度 / 半年 / 全期，可选具体期间，指标按覆盖月份折算。",
    "新增「版本更新记录」，页面内可随时查看历次改动。",
    "云端配置同步范围扩展到业务体系、统计粒度与所选期间。"
  ]},
  {v:"v1.2", date:"2026-11-16", tag:"", items:[
    "新增「日劳效」专榜与月度／日劳效切换，全部排名、卡片、表格同步。",
    "接入 WorkBuddy 云服务：账号登录 + 权重/口径配置云端保存与跨设备恢复。"
  ]},
  {v:"v1.1", date:"2026-11-16", tag:"", items:[
    "由 Excel 看板改为纯浏览器网页版，无需 Excel、可离线打开。",
    "支持单项业务筛选排名、总业绩劳效排名、四大类分项排名。"
  ]},
  {v:"v1.0", date:"2026-11-16", tag:"", items:[
    "九月劳效看板初版：四大类加权 / 十一项加权 / 不加权三种口径。",
    "两套权重可配置并校验合计为 1。"
  ]}
];
function renderVersion(){
  const el=document.getElementById("verList"); if(!el) return;
  el.innerHTML=`<div class="vlog">`+VERSIONS.map((x,i)=>
    `<div class="vitem ${i===0?"cur":""}"><div class="vhead"><b>${esc(x.v)}</b>
      <span class="vdate">${esc(x.date)}</span>${x.tag?`<span class="vtag">${esc(x.tag)}</span>`:""}</div>
      <ul>${x.items.map(t=>`<li>${esc(t)}</li>`).join("")}</ul></div>`).join("")+`</div>`;
}
const verPanel=document.getElementById("verPanel");
document.getElementById("verBtn").onclick=()=>{ renderVersion(); verPanel.classList.add("on"); };
document.getElementById("verClose").onclick=()=>verPanel.classList.remove("on");
verPanel.onclick=e=>{ if(e.target===verPanel) verPanel.classList.remove("on"); };
if(document.getElementById("noteEnd")) document.getElementById("noteEnd").textContent=RAW.meta.end.replaceAll("-","/");
if(document.getElementById("noteWorkdays")) document.getElementById("noteWorkdays").textContent=RAW.meta.workdays+" 个";

initData();
renderAll();
renderVersion();
