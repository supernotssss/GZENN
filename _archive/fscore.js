// ===== F 分公平分（人日归属） =====
const F = window.__APP_FSCORE__;
(function(){
  const ov = F.overall.map((r,i)=>Object.assign({},r,{rank:i+1}));
  const maxF = Math.max.apply(null, ov.map(r=>r.F||0));
  const num = (v,d)=> (v==null?'\u2014':Number(v).toFixed(d==null?2:d));
  const money = v => (v==null?'\u2014':Math.round(v).toLocaleString('zh-CN'));
  const fRow = r => {
    const pct = r.F ? (r.F/maxF*100).toFixed(0) : 0;
    const multi = Object.keys(r.hall_days||{}).length>1;
    return '<tr><td><span class="rank">'+r.rank+'</span></td><td>'+r.name+'</td>'+
      '<td style="font-size:11.5px;color:var(--muted)">'+r.hall_text+
      (multi?' <span title="跨厅出勤，已按人日归属">跨厅</span>':'')+'</td>'+
      '<td><b>'+num(r.F)+'</b></td><td>'+r.days+'</td>'+
      '<td>'+money(r.sum_v)+'</td>'+
      '<td>'+money(r.avg_v)+'</td>'+
      '<td>'+num(r.R,3)+'</td>'+
      '<td>'+num(r.C,3)+'</td>'+
      '<td>'+num(r.K,3)+'</td>'+
      '<td style="width:110px"><div class="bar"><i style="width:'+pct+'%"></i></div></td></tr>';
  };
  document.getElementById('fscore-board').innerHTML =
    '<table><thead><tr><th>#</th><th>姓名</th><th>各厅出勤天数构成</th><th>F 分</th><th>出勤D</th><th>期间创值V</th>'+
    '<th>日均创值</th><th>R 同侪</th><th>C 完成度</th><th>K 难度</th><th>相对水平</th></tr></thead><tbody>'+
    ov.map(fRow).join('')+'</tbody></table>'+
    '<div class="note" style="margin-top:8px;font-size:12px">整体口径 = 2026-01-01 ~ 2026-12-08 全年；'+
    '目标 T 为 12 个月目标之和；出勤 D 由排班表与全年工作日规则共同决定（1911 个人日）；'+
    '「各厅出勤天数构成」显示每人实际当班分布，跨厅者已按人日归属逐日计算。</div>';

  // ---- 月度走势 ----
  const fMonths = [];
  F.monthly.forEach(r=>{ if(fMonths.indexOf(r.period)<0) fMonths.push(r.period); });
  fMonths.sort();
  const byName = {};
  F.monthly.forEach(r=>{ if(!byName[r.name]) byName[r.name]={}; byName[r.name][r.period]=r.F; });
  let mh = '<table><thead><tr><th>姓名</th>';
  fMonths.forEach(m=>{ mh += '<th>'+m.slice(5)+'月</th>'; });
  mh += '</tr></thead><tbody>';
  Object.keys(byName).forEach(n=>{
    mh += '<tr><td>'+n+'</td>';
    fMonths.forEach(m=>{ const v=byName[n][m]; mh += '<td>'+(v!=null?v.toFixed(1):'\u2014')+'</td>'; });
    mh += '</tr>';
  });
  mh += '</tbody></table>';
  document.getElementById('fscore-month').innerHTML =
    '<h2 style="font-size:15px;margin:8px 0 8px">月度 F 分走势（1–12 月）</h2>'+mh;

  // ---- 新旧口径对比 ----
  if(F.compare && F.compare.length){
    const hs = F.overall_hall_stats || {};
    let ch = '<h2 style="font-size:15px;margin:8px 0 8px">口径修正影响：主厅归属 → 人日归属</h2>'+
      '<table><thead><tr><th>姓名</th><th>旧归属厅</th><th>实际各厅出勤</th>'+
      '<th>旧 F</th><th>新 F</th><th>ΔF</th><th>旧名次</th><th>新名次</th>'+
      '<th>ΔR 贡献</th><th>ΔK 贡献</th></tr></thead><tbody>';
    F.compare.forEach(c=>{
      const up = c.rank_delta>0, dn = c.rank_delta<0;
      const arrow = up?'\u25b2 '+(c.rank_delta):(dn?'\u25bc '+(-c.rank_delta):'\u2014');
      ch += '<tr><td>'+c.name+'</td>'+
        '<td style="color:var(--muted)">'+c.old_hall+'</td>'+
        '<td style="font-size:11.5px;color:var(--muted)">'+c.hall_text+'</td>'+
        '<td>'+num(c.old_f)+'</td><td><b>'+num(c.new_f)+'</b></td>'+
        '<td style="color:'+(c.delta>=0?'#16a34a':'#dc2626')+'">'+(c.delta>=0?'+':'')+c.delta.toFixed(2)+'</td>'+
        '<td>'+c.old_rank+'</td>'+
        '<td>'+c.new_rank+' '+'<span style="font-size:11px;color:'+(up?'#16a34a':(dn?'#dc2626':'var(--muted)'))+'">'+arrow+'</span></td>'+
        '<td>'+num(c.dR_contrib)+'</td><td>'+num(c.dK_contrib)+'</td></tr>';
    });
    ch += '</tbody></table>'+
      '<div class="note" style="margin-top:8px;font-size:12px">'+
      '旧口径「主厅归属」把员工整体归到出勤天数最多的厅，跨厅员工的真实难度被抹平；'+
      '新口径按人日归属：R 的同侪基准由「同厅人均日中位数」改为「同厅人日创值中位数」，'+
      'K 改为按当班厅逐日加权。D、创值 V、目标 T 三项口径未变，因此 ΔF 可完全归因到 R 与 K 的修正。'+
      '<br>三厅人日创值中位数：曙光路 '+money(hs.med&&hs.med['曙光路'])+' / 狮岭 '+money(hs.med&&hs.med['狮岭'])+
      ' / 凤凰南 '+money(hs.med&&hs.med['凤凰南'])+'（元/人日）；'+
      '各厅平均当班人数 N_h：曙光路 '+(hs.N&&hs.N['曙光路']||0).toFixed(2)+' / 狮岭 '+(hs.N&&hs.N['狮岭']||0).toFixed(2)+
      ' / 凤凰南 '+(hs.N&&hs.N['凤凰南']||0).toFixed(2)+' 人。</div>';
    document.getElementById('fscore-compare').innerHTML = ch;
  }

  // ---- 推导链 ----
  let ex = '';
  const md = (hs=>hs&&hs.med?hs:{})(F.overall_hall_stats||{});
  ov.forEach(r=>{
    const hd = r.hall_days||{};
    const parts = Object.keys(hd).map(h=>h+' '+hd[h]+'天').join('、');
    ex += '<div style="border-left:3px solid var(--brand);padding:7px 0 7px 13px;margin-bottom:10px;font-size:12.5px">'+
      '<b>'+r.name+'</b>　F = <b>'+num(r.F)+'</b>'+
      '<div style="color:var(--muted);margin-top:3px">各厅出勤：'+parts+'　·　D='+r.days+'天 · V='+money(r.sum_v)+'元 · '+
      '日均='+money(r.avg_v)+'元/日 · T='+money(r.target)+'元 · '+
      'R=ΣV/Σmed(h_it)='+num(r.R,4)+'（参与R '+r.r_days+' 天'+(r.r_excluded?'，'+r.r_excluded+' 天因同厅人日不足剔除':'')+'）· '+
      'C=clamp(ΣV/T)='+num(r.C,4)+' · K=(1/D)·ΣK(h_it)='+num(r.K,4)+'</div></div>';
  });
  document.getElementById('fscore-explain').innerHTML = ex;
})();
