// 拉取后端权威排班表 hall_schedule_2026（全年，含真实班次）
// 输出：_archive/backend_schedule_2026.json
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

const src = fs.readFileSync(path.join(ROOT, 'sdk.js'), 'utf8');
const WBC = new Function(src + '\n;return WorkBuddyCloud;')();
const cloud = WBC.createWorkBuddyCloud({
  endpoint: 'https://wbapp-nsiy9rtoyypi0fd5r9q1kj.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_NSIy9rtoYyPI0fD5r9q1kj_c2njuCtbP1Tuq9VjP5SJImRKyr0XqHQP',
});

(async () => {
  let all = [], from = 0, err = null;
  for (;;) {
    const r = await cloud.database.from('hall_schedule_2026')
      .select('id,source_sheet,work_date,weekday,seq_no,position,person_name,shift,remark')
      .order('id', { ascending: true }).range(from, from + 999);
    if (r && r.error) { err = r.error; break; }
    const d = (r && r.data) || [];
    all = all.concat(d);
    if (d.length < 1000) break;
    from += 1000;
  }
  console.log('hall_schedule_2026 rows =', all.length, err ? ('| ERR ' + JSON.stringify(err).slice(0, 300)) : '');
  if (all.length) {
    const out = path.join(ROOT, '_archive', 'backend_schedule_2026.json');
    fs.writeFileSync(out, JSON.stringify(all));
    console.log('WROTE', out, fs.statSync(out).size);
  }
})();
