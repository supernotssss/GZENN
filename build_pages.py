# -*- coding: utf-8 -*-
"""把单文件看板拆分为 多页面 + 共享资产 的构建脚本"""
import io, re, os

SRC = io.open('_archive/单文件完整版_含双端_2026-12-10.html', encoding='utf-8').read()
lines = SRC.split('\n')  # 0-based: line N (1-based) -> lines[N-1]

def block(start, end):  # inclusive 1-based
    return '\n'.join(lines[start-1:end])

# ---------- 1. 提取 CSS ----------
css_start = SRC.index('<style>') + len('<style>')
css_end = SRC.index('</style>')
CSS = SRC[css_start:css_end]

# ---------- 2. 提取脚本块（按内容标记定位，避免行号随插入漂移） ----------
# 引擎 / F分 / portal / 排班数据层
SCRIPT_BLOCKS = re.findall(r'<script>([\s\S]*?)</script>', SRC)

def pick(sig, label):
    for b in SCRIPT_BLOCKS:
        if sig in b:
            return b
    raise SystemExit('script block not found: ' + label)

ENG = pick('const RAW = ', 'engine')
FSC = pick('// ===== F 分公平分', 'fscore')
PRT = pick('广州新奥营业厅 · 用户端 / 管理端扩展脚本', 'portal')
SCH = pick('/* ===== GZXA_SCHEDULE_MODULE ===== */', 'schedule')

# ---------- 3. 提取 body 片段 ----------
HERO      = block(364, 378)   # hero 块(含 hero 内 wrap)
CTRL      = block(380, 428)   # 筛选控制条
STATUS    = block(430, 430)
SCOPE     = block(444, 465)   # 口径对比卡
FSCORE_CARD = block(467, 490)   # F 分卡
WCARD     = block(494, 510)   # 权重卡(原 display:none)
TWO       = block(512, 527)   # ②③ 双卡容器
BIG4      = block(529, 535)
DAILY     = block(537, 546)
COMPARE   = block(548, 560)
TABLE     = block(562, 574)
NOTES     = block(576, 599)
FOOT      = block(601, 601)
MODALS    = block(604, 629)
KPIS      = '<div class="kpis" id="kpis"></div>'

# ② ③ 卡从 two 容器中单独剥离
m = re.search(r'<div class="card">\s*<div class="sec-title">\s*<div><h2 id="secBiz"', TWO)
assert m
BIZRANK = TWO[m.start():]
m2 = BIZRANK.rindex('</div>')  # 最后一个闭合即 ② 卡结束(其后是 ③ 卡)
# 更稳妥: 在 TWO 里找第二张卡起点
m3 = re.search(r'<div class="card">\s*<div class="sec-title">\s*<div><h2 id="secTotal"', TWO)
BIZRANK = TWO[m.start():m3.start()-1]
TOTRANK = TWO[m3.start():]

# ---------- 3.5 片段完整性护栏 ----------
# 正文片段按母版行号提取：一旦母版在正文区之前增删行，片段会整体错位，
# 且不会报错、只会生成"看起来正常"其实缺块的页面。此处显式断言，发现错位立即中止。
FRAGMENT_GUARD = [
    ('HERO', HERO, 'id="tagRange"'),
    ('CTRL', CTRL, 'id="periodSel"'),
    ('STATUS', STATUS, 'id="status"'),
    ('SCOPE', SCOPE, 'id="scopeSummary"'),
    ('FSCORE_CARD', FSCORE_CARD, 'id="fscoreCard"'),
    ('WCARD', WCARD, 'id="wCard"'),
    ('TWO', TWO, 'id="secBiz"'),
    ('BIG4', BIG4, 'id="big4"'),
    ('DAILY', DAILY, 'id="dayRank"'),
    ('COMPARE', COMPARE, 'id="donut"'),
    ('TABLE', TABLE, 'id="tbl"'),
    ('NOTES', NOTES, 'class="notes"'),
    ('FOOT', FOOT, 'class="foot"'),
    ('MODALS', MODALS, 'id="cloudPanel"'),
]
_guard_fail = [name for name, frag, mark in FRAGMENT_GUARD if mark not in frag]
if _guard_fail:
    raise SystemExit(
        '母版正文片段错位（缺失标记的片段：%s）。\n'
        '原因：母版在正文区之前发生了增删行，导致行号提取偏移。\n'
        '处理：把母版改动放在正文区之后，或改为按内容标记提取。' % '、'.join(_guard_fail))

# ---------- 4. 生成 engine.js / fscore.js ----------
GID = '''/* ===== 多页面拆分支持：缺失元素以哑对象兜底，渲染静默跳过 ===== */
function gid(id){
  var el = document.getElementById(id);
  if (el) return el;
  return gid._d || (gid._d = (function(){
    var p;
    p = new Proxy(function(){}, {
      get: function(t, prop){
        if (prop === 'value' || prop === 'innerHTML' || prop === 'textContent') return '';
        if (prop === 'length') return 0;
        if (prop === Symbol.toPrimitive) return function(){ return ''; };
        return p;
      },
      set: function(){ return true; },
      apply: function(){ return p; }
    });
    return p;
  })());
}

'''
ENGINE = GID + ENG.replace('document.getElementById(', 'gid(')
FSCORE_JS = GID + FSC.replace('document.getElementById(', 'gid(')
SCHEDULE_JS = SCH.replace('/* ===== GZXA_SCHEDULE_MODULE ===== */', '').strip()

# ---------- 5. 追加站点导航等新样式 ----------
CSS += '''

/* ===== 站点导航（多页面拆分 · 2026-12-10） ===== */
.site-nav{position:sticky;top:0;z-index:60;background:rgba(255,255,255,.93);backdrop-filter:blur(9px);border-bottom:1px solid var(--line);box-shadow:0 1px 10px rgba(15,23,42,.05)}
.navwrap{max-width:1180px;margin:0 auto;display:flex;align-items:center;gap:14px;padding:9px 18px;flex-wrap:wrap}
.site-nav .brand{font-weight:800;color:var(--brand);text-decoration:none;font-size:14.5px;letter-spacing:.4px;white-space:nowrap}
.site-nav .navlinks{display:flex;gap:2px;flex-wrap:wrap;align-items:center}
.site-nav .navlinks a{font-size:12.5px;font-weight:700;color:var(--sub);text-decoration:none;padding:6px 9px;border-radius:8px;white-space:nowrap}
.site-nav .navlinks a:hover{color:var(--brand);background:#eff6ff}
.site-nav .navlinks a.on{color:#fff;background:var(--brand)}
.site-nav .nav-gap{flex:1}
.pagehead{background:linear-gradient(135deg,var(--brand-d),var(--brand));color:#fff;padding:24px 0 20px;margin-bottom:14px}
.pagehead h1{font-size:20px;margin:0 0 5px;font-weight:800}
.pagehead .sub{margin:0;font-size:12.5px;opacity:.88}
.pagehead .sub a{color:#fff;text-decoration:underline}
@media print{.site-nav,.pagehead,.hero{display:none!important}}

/* ===== 首页专用 ===== */
.home-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
@media(max-width:880px){.home-grid{grid-template-columns:1fr}}
.daycol h3{font-size:13.5px;margin:0 0 2px;font-weight:800}
.daycol .dsub{font-size:11.5px;color:var(--muted);margin-bottom:8px}
.daytbl{width:100%;border-collapse:collapse;font-size:12.5px}
.daytbl td{padding:6px 4px;border-bottom:1px solid #f1f5fa;font-variant-numeric:tabular-nums}
.daytbl td:last-child{text-align:right;font-weight:700}
.daytbl td.name{text-align:left}
.daytbl tr:last-child td{border-bottom:0}
.daytbl tfoot td{border-top:2px solid var(--line);padding-top:8px;font-weight:800;color:var(--brand)}
.daytbl thead th{font-size:11px;color:var(--muted);font-weight:700;text-align:right;padding:0 4px 6px;border-bottom:1px solid #f1f5fa}
.daytbl thead th.name{text-align:left}
.fmini-note{margin-top:10px;font-size:12px}
.fmini-note a{color:var(--brand);font-weight:700;text-decoration:none;border-bottom:1px dashed var(--brand)}

/* ===== 排班看板（2026-12-16 新增） ===== */
.sch-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sch-tools input[type=date],.sch-tools input[type=text],.sch-tools select{
  padding:5px 9px;border:1px solid #dbe3ef;border-radius:8px;font-family:inherit;font-size:12px;color:var(--ink);background:#fff}
.sch-tools input[type=text]{min-width:120px}
.sch-tools select{cursor:pointer}
.sch-date{font-size:13.5px;font-weight:800;margin:0 0 2px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sch-date .wd{font-size:11.5px;color:var(--muted);font-weight:600}
.sch-shift{display:inline-block;padding:2px 8px;border-radius:6px;font-size:11.5px;font-weight:700;background:#f1f5f9;color:#475569}
.sch-shift[data-sh="全天"]{background:#eef4ff;color:#1d4ed8}
.sch-shift[data-sh="早班"]{background:#e7f7f0;color:#047857}
.sch-shift[data-sh="晚班"]{background:#fdf2e3;color:#b45309}
.sch-shift[data-sh="休息"]{background:#f1f5f9;color:#64748b}
/* 源表真实班次（2026-12-17）*/
.sch-shift[data-sh="C"]{background:#fdeee8;color:#c2410c}
.sch-shift[data-sh="白云"]{background:#eaf4ff;color:#1d4ed8}
.sch-shift[data-sh="白云C"]{background:#eaf4ff;color:#1d4ed8}
.sch-shift[data-sh="导购"]{background:#f3ecff;color:#6d28d9}
.sch-shift[data-sh="培训"]{background:#fff4e6;color:#b45309}
.sch-shift[data-sh="换表"]{background:#f4f1ff;color:#5b21b6}
.sch-shift[data-sh="值班"]{background:#eef6ee;color:#3f6212}
.sch-shift[data-sh="政务C"]{background:#eef6ee;color:#3f6212}
.sch-shift[data-sh="年假"]{background:#f1f5f9;color:#64748b}
/* 班次字母 A/B/C/D（2026-12-17 管理员实际排班使用字母班次）*/
.sch-shift[data-sh="A"]{background:#e8f5ee;color:#15803d}
.sch-shift[data-sh="B"]{background:#eaf2ff;color:#1d4ed8}
.sch-shift[data-sh="D"]{background:#fdf0e4;color:#b45309}
.sch-hall{display:inline-block;padding:2px 8px;border-radius:6px;font-size:11.5px;font-weight:700;background:#f3f6fc;color:#334155}
.sch-pill{display:inline-block;padding:2px 7px;border-radius:6px;font-size:11px;font-weight:700;background:#f1f5f9;color:#64748b}
.sch-pill.g{background:#e7f7f0;color:var(--ok)}
.sch-pill.r{background:#feecec;color:var(--bad)}
.sch-pill.b{background:#eef4ff;color:#1d4ed8}
.sch-pill.w{background:#fdf2e3;color:#b45309}
.sch-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(272px,1fr));gap:14px;margin-top:16px}
.sch-card{border:1px solid var(--line);border-radius:13px;padding:14px 15px;background:#fff;box-shadow:var(--sh)}
.sch-card h4{margin:0 0 4px;font-size:13.5px;font-weight:800;display:flex;align-items:center;gap:8px}
.sch-card .sch-cnt{font-size:11.5px;color:var(--muted);margin-bottom:10px}
.sch-card ul{margin:0;padding:0;list-style:none}
.sch-card li{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:5px 0;border-bottom:1px dashed #eef2f8;font-size:12.5px}
.sch-card li:last-child{border-bottom:0}
.sch-card li .nm{font-weight:600}
.sch-card li .mt{color:var(--muted);font-size:11.5px;display:flex;gap:6px;align-items:center}
.sch-src{font-size:11.5px;color:var(--muted);margin-top:14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.sch-src a{color:var(--brand);font-weight:700;text-decoration:none;border-bottom:1px dashed var(--brand)}
.sch-empty{padding:30px 12px;text-align:center;color:var(--muted);font-size:13px}
.sch-empty b{display:block;color:var(--ink);font-size:14.5px;margin-bottom:6px}
'''

# ---------- 6. 组装页面模板 ----------
NAV_LINKS = [
    ('index.html',     '首页'),
    ('schedule.html',  '排班看板'),
    ('fscore.html',    'F 分公平分'),
    ('scope.html',     '口径对比'),
    ('weights.html',   '权重配置'),
    ('bizrank.html',   '单项排名'),
    ('totalrank.html', '总劳效'),
    ('big4.html',       '四大类'),
    ('daily.html',      '日劳效'),
    ('compare.html',    '结构对照'),
    ('table.html',     '全员总表'),
    ('notes.html',     '说明'),
]

def site_nav(active):
    links = '\n'.join(
        '      <a href="%s"%s>%s</a>' % (h, ' class="on"' if h == active else '', t)
        for h, t in NAV_LINKS)
    return ('<nav class="site-nav"><div class="navwrap">\n'
            '  <a class="brand" href="index.html">营业厅劳效看板</a>\n'
            '  <div class="navlinks">\n' + links + '\n  </div>\n'
            '  <span class="nav-gap"></span>\n'
            '  <button class="btn sm" id="gxpEntryNav" type="button" style="color:#0f766e;font-weight:700">👥 用户端 / 管理端</button>\n'
            '</div></nav>')

def pagehead(title, sub):
    return ('<header class="pagehead"><div class="wrap">\n'
            '  <h1>%s</h1>\n  <p class="sub">%s · <a href="index.html">返回首页</a></p>\n'
            '</div></header>' % (title, sub))

TPL = '''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>__TITLE__</title>
<link rel="stylesheet" href="assets/app.css">
<link rel="stylesheet" href="assets/summary.css">
</head>
<body>
__NAV__
__HEAD__
<div class="wrap">
__BODY__
  __FOOT__
</div>
__MODALS__
<script src="assets/api.js"></script>
<script src="assets/engine.js"></script>
<script src="assets/fscore.js"></script>
<script src="assets/portal.js"></script>
<script src="assets/schedule.js"></script>
<script src="assets/summary-core.js"></script>
<script src="assets/summary.js"></script>
__INLINE__
</body>
</html>
'''

CTRLBAR = ('  ' + CTRL.replace('\n', '\n  ')) + '\n'
STATUSD = '  <div class="status" id="status"></div>\n'
FOOTL   = FOOT
MODALSH = MODALS

def make_page(fname, title, head_html, body_cards, inline=''):
    html = (TPL.replace('__TITLE__', title)
               .replace('__NAV__', site_nav(fname))
               .replace('__HEAD__', head_html)
               .replace('__BODY__', body_cards)
               .replace('__FOOT__', FOOTL)
               .replace('__MODALS__', MODALSH)
               .replace('__INLINE__', inline))
    html = to_gray(html)
    io.open(fname, 'w', encoding='utf-8', newline='\n').write(html)
    print('written', fname, len(html))

# ---------- 6.9 黑白主题：构建期灰阶化（可开关，默认关闭） ----------
# 2026-12-17：用户要求看板恢复原有彩色风格 → GRAY_THEME = False，灰阶管线整体旁路，
# 产物直接沿用母版彩色。置 True 可随时重新启用（母版始终保留彩色，切换无损）。
# 做法：把 CSS 与所有内联色（--kc 等）统一转换为灰阶：
#   1) 关键色按 GRAY_OVERRIDE 定向映射（品牌色 → 近黑，语义色 → 不同灰阶，保留层级）
#   2) 其余 hex 一律按亮度转灰（保证零残留彩色）
#   3) rgba() 的 RGB 分量同样转灰，保留透明度
import re as _re

GRAY_THEME = False

GRAY_OVERRIDE = {
    # 品牌蓝 → 近黑（主色/深色/浅色）
    '#0e2a69': '#111111', '#1d4ed8': '#1a1a1a', '#2563eb': '#111111', '#3b82f6': '#3a3a3a',
    '#0ea5e9': '#4a4a4a', '#6366f1': '#2e2e2e', '#8b5cf6': '#5a5a5a', '#ec4899': '#6b6b6b',
    # 语义色 → 灰阶阶梯（好/差/警示仍可区分，但无彩色）
    '#10b981': '#4a4a4a', '#059669': '#3a3a3a', '#047857': '#2f2f2f', '#0f766e': '#353535',
    '#f59e0b': '#5c5c5c', '#b45309': '#404040', '#92400e': '#2d2d2d', '#d97706': '#4f4f4f',
    '#dc2626': '#1a1a1a', '#b91c1c': '#111111',
    # 浅色背景 → 中性浅灰
    '#eef4ff': '#f2f2f2', '#eff6ff': '#f2f2f2', '#f0f6ff': '#f2f2f2', '#f8fbff': '#f5f5f5',
    '#f8fafc': '#f5f5f5', '#f8fafd': '#f5f5f5', '#f7f9fd': '#f4f4f4', '#f3f6fc': '#f4f4f4',
    '#f1f5fa': '#ededed', '#f1f5f9': '#ededed', '#e7f7f0': '#ededed', '#fee9e9': '#ededed',
    '#feecec': '#ededed', '#fef3c7': '#f0f0f0', '#fffbeb': '#f3f3f3', '#fff5f5': '#f4f4f4',
    '#fffafa': '#f6f6f6', '#fde68a': '#e4e4e4', '#fecaca': '#e4e4e4',
    '#dbe3ef': '#e3e3e3', '#dbe6f7': '#e3e3e3', '#bfdbfe': '#dcdcdc', '#c7d2fe': '#dcdcdc',
    '#e0e7ff': '#ededed', '#e5e7eb': '#e9e9e9', '#e2e8f0': '#e6e6e6',
    # 文字色 → 中性灰
    '#0f172a': '#111111', '#1e293b': '#1f1f1f', '#334155': '#2f2f2f', '#475569': '#3f3f3f',
    '#64748b': '#4a4a4a', '#94a3b8': '#8a8a8a', '#7c8798': '#6f6f6f',
}


def _hex_to_gray(h):
    h = h.lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    if len(h) != 6:
        return None
    try:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except ValueError:
        return None
    lum = round(0.2126 * r + 0.7152 * g + 0.0722 * b)
    return '#%02x%02x%02x' % (lum, lum, lum)


def to_gray(text):
    """把文本中的彩色 hex / rgba 转为灰阶；GRAY_THEME 关闭时原样返回（彩色模式）"""
    if not GRAY_THEME or not text:
        return text

    def sub_hex(m):
        raw = m.group(0)
        key = raw.lower()
        if key in GRAY_OVERRIDE:
            return GRAY_OVERRIDE[key]
        g = _hex_to_gray(raw)
        return g if g else raw

    # lookbehind：避免误伤 href="#abc" / id="dad" 之类的锚点与元素 id
    text = _re.sub(r'(?<!href=")(?<!id=")(?<!name=")(?<!url\(#)#[0-9a-fA-F]{6}\b', sub_hex, text)
    text = _re.sub(r'(?<!href=")(?<!id=")(?<!name=")(?<!url\(#)#[0-9a-fA-F]{3}\b', sub_hex, text)

    def sub_rgba(m):
        r, g, b, a = m.group(1), m.group(2), m.group(3), m.group(4)
        lum = round(0.2126 * int(r) + 0.7152 * int(g) + 0.0722 * int(b))
        return 'rgba(%d,%d,%d,%s)' % (lum, lum, lum, a)

    return _re.sub(r'rgba?\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)', sub_rgba, text)


# ---------- 7. 写共享资产 ----------
os.makedirs('assets', exist_ok=True)
io.open('assets/app.css', 'w', encoding='utf-8', newline='\n').write(to_gray(CSS).strip() + '\n')
io.open('assets/engine.js', 'w', encoding='utf-8', newline='\n').write(
    to_gray(ENGINE.strip() + '\n\n/* 供 summary.js 复用内嵌快照（三板块离线降级与期间枚举）*/\ntry{ window.RAW = RAW; }catch(e){}\n'))
io.open('assets/fscore.js', 'w', encoding='utf-8', newline='\n').write(to_gray(FSCORE_JS.strip()) + '\n')
io.open('assets/portal.js', 'w', encoding='utf-8', newline='\n').write(to_gray(PRT.strip()) + '\n')
io.open('assets/schedule.js', 'w', encoding='utf-8', newline='\n').write(to_gray(SCHEDULE_JS) + '\n')
# 独立维护的三板块模块同样纳入灰阶（幂等：已是灰阶的值不在映射表内，不会二次变化）
for _f in ('assets/summary.js', 'assets/summary.css'):
    if os.path.isfile(_f):
        _t = io.open(_f, encoding='utf-8').read()
        io.open(_f, 'w', encoding='utf-8', newline='\n').write(to_gray(_t))
print('assets ok', os.path.getsize('assets/engine.js'), os.path.getsize('assets/schedule.js'))

# ---------- 8. 生成各页面 ----------
# 首页（简洁：业绩概览 + 当日/次日 + 公平分摘要）
HOME_HERO = '''<div class="hero">
  <div class="wrap">
    <div class="eyebrow"><i></i> GUANGZHOU XINAO · EFFICIENCY ANALYTICS</div>
    <h1>营业厅劳效看板</h1>
    <p>广州新奥 · 凤凰南路营业厅　|　2026年1月–12月 · 业绩概览 / 当日与次日业绩 / 排班 / F 分公平分　|　<a href="fscore.html" style="color:#fff;border-bottom:1px dashed rgba(255,255,255,.6)">完整分析 →</a></p>
    <div class="tags">
      <span id="tagRange">统计期 2026/1/1 – 12/8（含全部日期）</span><span>排名 12 人 · 营业员 10 / 导购 2</span>
      <button class="btn sm" id="gxpEntryHero" type="button" style="background:rgba(255,255,255,.16);border-color:rgba(255,255,255,.3);color:#fff">👥 用户端 / 管理员端</button>
    </div>
  </div>
</div>'''

HOME_INLINE = r'''<script>
/* ===== 首页：当日 / 次日业绩 ===== */
(function(){
  function p2(n){ return String(n).padStart(2,'0'); }
  function todayISO(){ var d=new Date(); return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate()); }
  function addDays(iso,n){ var d=new Date(iso+'T00:00:00'); d.setDate(d.getDate()+n); return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate()); }
  function esc(s){ return String(s).replace(/[&<>"]/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c];}); }
  var money = function(n){ return Math.round(Number(n)||0).toLocaleString('zh-CN'); };

  var dates = {};
  RAW.people.forEach(function(p){ (p.days||[]).forEach(function(r){ dates[r.d]=1; }); });
  var all = Object.keys(dates).sort();
  var today = todayISO(), tomorrow = addDays(today,1);
  var d1 = dates[today] ? today : (all.length ? all[all.length-1] : null);
  var d2 = d1 ? addDays(d1,1) : null;

  function rowsFor(iso){
    var rows = [];
    RAW.people.forEach(function(p){
      var r = (p.days||[]).find(function(x){ return x.d===iso; });
      if (r){ var t = r.v.reduce(function(a,b){ return a+(Number(b)||0); },0); rows.push({n:p.name, v:t}); }
    });
    rows.sort(function(a,b){ return b.v-a.v; });
    return rows.filter(function(x){ return x.v>0; });
  }
  function colHTML(title, sub, iso){
    var rows = iso ? rowsFor(iso) : [];
    var sum = rows.reduce(function(a,x){ return a+x.v; },0);
    var body = rows.length ? rows.map(function(x){
      return '<tr><td class="name">'+esc(x.n)+'</td><td>¥'+money(x.v)+'</td></tr>';
    }).join('') : '<tr><td class="name" style="color:var(--muted)">暂无数据</td><td style="color:var(--muted)">—</td></tr>';
    return '<div class="daycol"><h3>'+title+'</h3><div class="dsub">'+sub+'</div>'+
      '<table class="daytbl"><tbody>'+body+'</tbody>'+
      '<tfoot><tr><td class="name">当日合计</td><td>'+(rows.length?'¥'+money(sum):'—')+'</td></tr></tfoot></table></div>';
  }
  var note = '';
  if (!dates[today] && d1){
    note = '<div class="note" style="margin-top:10px;font-size:12px"><span class="pill">说明</span>今日 '+today+' 与次日 '+tomorrow+' 暂无数据（数据截至 '+RAW.meta.end+'），以上展示最近数据日 '+d1+' 及其次日对比；新数据经「用户端 / 管理端」提交或云端同步后自动呈现。</div>';
  }
  var html =
    colHTML(dates[today] ? '今日业绩 · '+today : '最近数据日 · '+d1,
            dates[today] ? '全员当日创值（全部日期口径）' : '全员当日创值（全部日期口径）', d1) +
    colHTML(dates[tomorrow] ? '次日业绩 · '+tomorrow : '次日 · '+(d2||'—'),
            dates[tomorrow] ? '全员次日创值（全部日期口径）' : '明日排班与业绩以「用户端 / 管理端」今天排明天规则维护', d2);
  var box = document.getElementById('dayBoard');
  if (box){ box.innerHTML = '<div class="home-grid">'+html+'</div>'+note; }
})();

/* ===== 首页：公平分摘要（Top 10） ===== */
(function(){
  var box = document.getElementById('fBoard');
  if (!box || typeof F === 'undefined') return;
  var ov = F.overall || [];
  var rows = ov.slice(0,10).map(function(r,i){
    return '<tr><td><span class="rank">'+(i+1)+'</span></td><td>'+r.name+'</td>'+
      '<td><b>'+(r.F!=null?r.F.toFixed(2):'—')+'</b></td><td>'+r.days+'</td>'+
      '<td>'+(r.sum_v!=null?Math.round(r.sum_v).toLocaleString('zh-CN'):'—')+'</td>'+
      '<td>'+(r.R!=null?r.R.toFixed(3):'—')+'</td>'+
      '<td>'+(r.C!=null?r.C.toFixed(3):'—')+'</td>'+
      '<td>'+(r.K!=null?r.K.toFixed(3):'—')+'</td></tr>';
  }).join('');
  box.innerHTML =
    '<table><thead><tr><th>#</th><th>姓名</th><th>F 分</th><th>出勤D</th><th>期间创值V</th><th>R 同侪</th><th>C 完成度</th><th>K 难度</th></tr></thead><tbody>'+rows+'</tbody></table>'+
    '<div class="fmini-note">F = 50 × (0.625 × R + 0.375 × C) × K · 人日归属口径 · <a href="fscore.html">查看完整公式、口径说明与推导链 →</a></div>';
})();
</script>'''

# 首页排班卡：与「排班看板」同源（GZXA_SCHEDULE）
HOME_SCHED_INLINE = r'''<script>
/* ===== 首页：今日 / 明日排班（数据源：GZXA_SCHEDULE，与排班看板同源） ===== */
(function(){
  var S = window.GZXA_SCHEDULE;
  var box = document.getElementById('schedBoard');
  if (!box || !S) return;
  function esc(s){ return S.esc(s); }
  function wd(iso){ var d=new Date(iso+'T00:00:00'); return ['周日','周一','周二','周三','周四','周五','周六'][d.getDay()]; }
  function draw(){
    var t=S.today(), tm=S.tomorrow();
    /* 今日/明日均无**真实排班**时，回退展示「最近数据日」，避免首页出现空卡片
       （预测行不算真实排班：明日可能是预测，仍需回退到最近真实日） */
    var cols=[['今日',t],['明日',tm]];
    function realRows(d){
      if(typeof S.realRowsByDate === 'function') return S.realRowsByDate(d);
      return S.rowsByDate(d);
    }
    var hasToday=realRows(t).length>0, hasTomorrow=realRows(tm).length>0;
    var fallback='';
    if(!hasToday && !hasTomorrow){
      var ds=S.dates().filter(function(d){ return d<=t; });
      var last=ds.length ? ds[ds.length-1] : (S.dates().length ? S.dates().pop() : '');
      if(last && realRows(last).length){
        cols.push(['最近数据日',last]);
        fallback=last;
      }
    }
    var html=cols.map(function(o){
      var rows=S.rowsByDate(o[1]).slice().sort(function(a,b){ return String(a.person_name).localeCompare(String(b.person_name),'zh-CN'); });
      var body = rows.length ? rows.map(function(r){
        return '<tr><td class="name">'+esc(r.person_name)+'</td>'+
          '<td><span class="sch-hall">'+esc(r.hall_name||S.hallName(r.hall_code))+'</span></td>'+
          '<td><span class="sch-shift" data-sh="'+esc(r.shift_code)+'">'+esc(r.shift_code)+'</span></td></tr>';
      }).join('') : '<tr><td class="name" style="color:var(--muted)">暂无排班</td><td colspan="2" style="text-align:right;color:var(--muted)">—</td></tr>';
      var pd = S.state.seedMeta && S.state.seedMeta.predicted_days && S.state.seedMeta.predicted_days[o[1]];
      return '<div class="daycol"><h3>'+o[0]+' · '+o[1]+' <span style="font-weight:600;color:var(--muted);font-size:11.5px">'+wd(o[1])+'</span>'+(pd?' <span class="sch-pill w">系统预测</span>':'')+'</h3>'+
        '<div class="dsub">'+(rows.length ? rows.length+' 人已排班' : '尚无排班记录')+'</div>'+
        '<table class="daytbl"><thead><tr><th class="name">姓名</th><th>当班厅</th><th>班次</th></tr></thead><tbody>'+body+'</tbody></table></div>';
    }).join('');
    var note = fallback ? '<div class="note" style="margin-top:10px;font-size:12px"><span class="pill">说明</span>今日 '+t+' 与明日 '+tm+' 暂无排班记录，以上展示最近数据日 '+fallback+'；管理员在「用户端 / 管理端」提交明日排班后即自动切换。</div>' : '';
    box.innerHTML='<div class="home-grid">'+html+'</div>'+note+
      '<div class="sch-src"><span class="sch-pill '+(S.state.source==='cloud'?'g':'w')+'">'+esc(S.sourceLabel())+'</span>'+
      '<a href="schedule.html">查看完整排班看板 →</a></div>';
  }
  S.on(draw);
  S.load().then(draw);
})();
</script>'''
HOME_INLINE = HOME_INLINE + HOME_SCHED_INLINE

HOME_SUMMARY = '''  <div class="sm-card" id="smCard">
    <h2><span class="no">总</span>全期业绩与指标 · 三视角</h2>
    <div class="sm-controls" id="smControls"></div>
    <div class="sm-meta" id="smMeta">正在初始化…</div>
    <div class="sm-boards" id="smBoards"></div>
  </div>
'''

HOME_BODY = '''  ''' + KPIS + '''
  ''' + HOME_SUMMARY + '''
  <div class="card">
    <div class="sec-title">
      <div>
        <h2><span class="no">日</span>当日 · 次日业绩</h2>
        <p class="desc">今天与明天的全员业绩一览；数据随「用户端 / 管理端」提交（今天排明天）与云端同步更新。</p>
      </div>
    </div>
    <div id="dayBoard"></div>
  </div>
  <div class="card">
    <div class="sec-title">
      <div>
        <h2><span class="no">班</span>今日 · 明日排班</h2>
        <p class="desc">全员当班厅与班次一览；与「排班看板」同源，数据取自云端 hall_schedules，随排班维护实时更新。</p>
      </div>
    </div>
    <div id="schedBoard"></div>
  </div>
  <div class="card">
    <div class="sec-title">
      <div>
        <h2><span class="no">F</span>公平分 · Top 10</h2>
        <p class="desc">F 分公平分（人日归属口径 · 实算）当前榜单前十；完整口径、公式与逐人推导见「F 分公平分」页面。</p>
      </div>
    </div>
    <div id="fBoard"></div>
  </div>
'''
make_page('index.html', '广州新奥 · 营业厅劳效看板 · 首页', HOME_HERO, HOME_BODY, HOME_INLINE)

# ---------- 排班看板页 ----------
SCHEDULE_BODY = '''  <div class="card">
    <div class="sec-title">
      <div>
        <h2><span class="no">班</span>排班看板</h2>
        <p class="desc">日期 · 人员 · 班次 · 当班营业厅；数据源为云端 <b>hall_schedules</b>（未登录时回退本地浏览器数据）。</p>
      </div>
      <div class="sch-tools">
        <input type="date" id="schDate" aria-label="排班日期">
        <button class="btn sm" id="schToday" type="button">今天</button>
        <button class="btn sm" id="schNext" type="button">明天</button>
        <button class="btn sm" id="schLast" type="button">最近数据日</button>
        <select id="schHall" aria-label="当班厅筛选"><option value="">全部营业厅</option></select>
        <select id="schShift" aria-label="班次筛选"><option value="">全部班次</option></select>
        <input type="text" id="schQ" placeholder="搜索姓名" aria-label="搜索姓名">
        <button class="btn sm" id="schReload" type="button">重新读取</button>
      </div>
    </div>
    <div class="kpis" id="schKpis"></div>
    <div id="schBoard"></div>
    <div class="sch-src" id="schSrc"></div>
  </div>
'''

SCHEDULE_INLINE = r'''<script>
/* ===== 排班看板：日期 / 人员 / 班次 / 当班厅（数据源 GZXA_SCHEDULE） ===== */
(function(){
  var S = window.GZXA_SCHEDULE;
  if (!S) return;
  var dateInput, hallSel, shiftSel, qInput, kpiBox, board, srcBox;
  var cur = null;

  function esc(s){ return S.esc(s); }
  function wd(iso){ var d=new Date(iso+'T00:00:00'); return ['周日','周一','周二','周三','周四','周五','周六'][d.getDay()]; }
  function relTag(iso){
    var t=S.today();
    if (iso===t) return '今天';
    if (iso===S.tomorrow()) return '明天';
    if (iso===S.addDays(t,-1)) return '昨天';
    return '';
  }
  function shiftTag(code){ return '<span class="sch-shift" data-sh="'+esc(code)+'">'+esc(code)+'</span>'; }
  function hallTag(r){ return '<span class="sch-hall">'+esc(r.hall_name||S.hallName(r.hall_code)||'—')+'</span>'; }
  function attTag(a){ return a===1 ? '<span class="sch-pill g">出勤</span>' : '<span class="sch-pill">休息</span>'; }
  function stTag(s){
    if (s===2) return '<span class="sch-pill g">已通过</span>';
    if (s===1) return '<span class="sch-pill w">待审核</span>';
    if (s===3) return '<span class="sch-pill r">已驳回</span>';
    return '<span class="sch-pill">草稿</span>';
  }
  function defaultDate(){
    /* 优先级：今天有真实排班 → 今天；否则最近一个真实排班日；
       再否则才落到明天的预测排班（仅参考） */
    var t=S.today(), tm=S.tomorrow();
    if (typeof S.realRowsByDate === 'function' && S.realRowsByDate(t).length) return t;
    if (S.rowsByDate(t).length) return t;
    var ld=S.latestDate();
    if (ld) return ld;
    if (S.rowsByDate(tm).length) return tm;
    return t;
  }
  function rowsOf(){
    var rows = S.rowsByDate(cur);
    var h = hallSel.value, sh = shiftSel.value, q = (qInput.value||'').trim();
    return rows.filter(function(r){
      if (h && r.hall_code !== h) return false;
      if (sh && r.shift_code !== sh) return false;
      if (q && String(r.person_name).indexOf(q) < 0) return false;
      return true;
    });
  }
  function fillFilters(){
    if (!hallSel.dataset.filled) {
      S.halls.forEach(function(h){ var o=document.createElement('option'); o.value=h.hall_code; o.textContent=h.hall_name; hallSel.appendChild(o); });
      hallSel.dataset.filled='1';
    }
    if (!shiftSel.dataset.filled) {
      S.shifts.forEach(function(s){ var o=document.createElement('option'); o.value=s; o.textContent=s; shiftSel.appendChild(o); });
      shiftSel.dataset.filled='1';
    }
  }
  function drawKpis(rows){
    var sum = S.summary(cur);
    var halls = {};
    rows.forEach(function(r){ if (r.attendance_status===1 && r.hall_name){ halls[r.hall_name]=1; } });
    var hallCount = Object.keys(halls).length;
    var shifts = Object.keys(sum.byShift).map(function(k){ return k+' '+sum.byShift[k]; }).join(' · ') || '—';
    var items = [
      ['当日在岗', sum.onDuty+' 人', rows.length+' 条排班记录', '#2563eb'],
      ['当日休息', sum.rest+' 人', '班次为「休息」', '#94a3b8'],
      ['在岗营业厅', hallCount+' 个', '曙光路 / 狮岭 / 凤凰南', '#10b981'],
      ['班次分布', shifts, '全员班次构成', '#f59e0b'],
      ['待审核', sum.pending+' 条', '需管理员审核', '#ec4899'],
      ['排班数据日', S.dates().length+' 天', S.state.source==='cloud'?'云端 hall_schedules':'本地浏览器数据', '#6366f1']
    ];
    kpiBox.innerHTML = items.map(function(it){
      return '<div class="kpi" style="--kc:'+it[3]+'"><div class="lab">'+esc(it[0])+'</div><div class="val num">'+esc(it[1])+'</div><div class="sub">'+esc(it[2])+'</div></div>';
    }).join('');
  }
  function isPredicted(d){
    /* 权威判定：该日期无真实排班、仅有系统预测行 */
    if (typeof S.isPredictedDate === 'function') return S.isPredictedDate(d);
    var m = S.state.seedMeta && S.state.seedMeta.predicted_days;
    return !!(m && m[d]);
  }
  function cBasisText(d){
    /* C 班依据说明：用「当天」的单日公平分最低者（当天排后天） */
    var m = S.state.seedMeta && S.state.seedMeta.predicted_days;
    var pd = m && m[d];
    if (!pd || !pd.c_shift_basis) return '';
    var b = pd.c_shift_basis;
    var t = 'C 班：' + (pd.c_shift_person || '待定')
          + '（依据 ' + (b.fscore_date || '-') + ' <b>单日</b>公平分 F=' + (b.candidate_f != null ? b.candidate_f : '-')
          + '，池 ' + ((b.c_shift_pool || []).length) + ' 人）';
    if (b.fallback_from) {
      t += '　⚠ 依据日 ' + b.fallback_from + ' 的单日公平分未落地（当天业绩未结算），暂用 ' + b.fscore_date + ' 代替，待数据落地后重算';
    }
    return t;
  }
  function drawTable(rows){
    if (!rows.length) {
      var empty = S.rowsByDate(cur).length
        ? '当前筛选条件下无排班记录，请调整营业厅 / 班次 / 姓名筛选。'
        : (isPredicted(cur)
            ? '该日期暂无排班数据。'
            : '该日期暂无排班数据。排班由系统按同星期几规律预测生成、再由管理员在「用户端 / 管理端」按「今天排明天」规则调整确认，审核通过后写入云端 hall_schedules。');
      board.innerHTML = '<div class="sch-empty"><b>'+esc(cur)+' 暂无排班</b>'+esc(empty)+'</div>';
      return;
    }
    var head = '<thead><tr><th class="l">日期</th><th class="l">姓名</th><th class="l">端</th><th class="l">当班营业厅</th><th class="l">班次</th><th>出勤</th><th>审核状态</th><th>来源</th></tr></thead>';
    var body = rows.map(function(r){
      return '<tr>'+
        '<td class="l">'+esc(r.work_date)+'</td>'+
        '<td class="l">'+esc(r.person_name)+'</td>'+
        '<td class="l" style="font-weight:400;color:var(--sub)">'+esc(r.side||'—')+'</td>'+
        '<td class="l">'+hallTag(r)+'</td>'+
        '<td class="l">'+shiftTag(r.shift_code)+'</td>'+
        '<td>'+attTag(r.attendance_status)+'</td>'+
        '<td>'+stTag(r.submit_status)+'</td>'+
        '<td>'+esc(S.sourceName(r.source))+(isPredicted(r.work_date)?' <span class="sch-pill w">预测</span>':'')+'</td></tr>';
    }).join('');
    board.innerHTML = '<table>'+head+'<tbody>'+body+'</tbody></table>';
  }
  function drawHalls(rows){
    var sum = S.summary(cur);
    var keys = Object.keys(sum.byHall);
    if (!keys.length) { drawTable(rows); return; }
    var cards = keys.map(function(k){
      var g = sum.byHall[k];
      var people = g.people.filter(function(r){ return r.attendance_status===1; })
        .sort(function(a,b){ return String(a.person_name).localeCompare(String(b.person_name),'zh-CN'); });
      var rest = g.people.length - people.length;
      var li = people.length ? people.map(function(r){
        return '<li><span class="nm">'+esc(r.person_name)+'</span><span class="mt">'+shiftTag(r.shift_code)+'</span></li>';
      }).join('') : '<li><span class="nm" style="color:var(--muted)">无在岗人员</span><span class="mt"></span></li>';
      return '<div class="sch-card"><h4>'+esc(k)+'<span class="sch-pill">'+g.onDuty+' 人</span></h4>'+
        '<div class="sch-cnt">在岗 '+g.onDuty+' 人'+(rest?' · 休息 '+rest+' 人':'')+'</div><ul>'+li+'</ul></div>';
    }).join('');
    board.innerHTML = '<div class="sch-grid">'+cards+'</div>';
  }
  function draw(){
    if (!cur) cur = defaultDate();
    fillFilters();
    dateInput.value = cur;
    var rows = rowsOf();
    drawKpis(rows);
    drawTable(rows);
    var rt = relTag(cur);
    srcBox.innerHTML = '<span class="sch-pill '+(S.state.source==='cloud'?'g':'w')+'">'+esc(S.sourceLabel())+'</span>'+
      '<span>当前日期 '+esc(cur)+' '+esc(wd(cur))+(rt?'（'+esc(rt)+'）':'')+'</span>'+
      '<span>共 '+S.rowsByDate(cur).length+' 条 · 真实 '+S.state.rows.length+' 条'+
      ((S.state.predicted||[]).length? ' · 预测 '+S.state.predicted.length+' 条':'')+'</span>'+
      (cBasisText(cur)? '<div class="sch-cbasis" style="font-size:11.5px;color:var(--muted);margin-top:6px;line-height:1.6">'+cBasisText(cur)+'</div>':'')+
      (isPredicted(cur)?'<span class="sch-pill w">该日为系统预测排班（同星期几众数 + 容量修正），仅供参考、未写入云端真实排班</span>':'')+
      '<a href="index.html">返回首页</a>';
  }
  function bind(){
    dateInput = document.getElementById('schDate');
    hallSel = document.getElementById('schHall');
    shiftSel = document.getElementById('schShift');
    qInput = document.getElementById('schQ');
    kpiBox = document.getElementById('schKpis');
    board = document.getElementById('schBoard');
    srcBox = document.getElementById('schSrc');
    if (!dateInput) return;
    dateInput.addEventListener('change', function(){ cur = dateInput.value; draw(); });
    document.getElementById('schToday').onclick = function(){ cur = S.today(); draw(); };
    document.getElementById('schNext').onclick = function(){ cur = S.tomorrow(); draw(); };
    document.getElementById('schLast').onclick = function(){ cur = S.latestDate() || S.today(); draw(); };
    hallSel.addEventListener('change', draw);
    shiftSel.addEventListener('change', draw);
    qInput.addEventListener('input', draw);
    document.getElementById('schReload').onclick = function(){
      srcBox.innerHTML = '<span class="sch-pill w">正在重新读取…</span>';
      S.invalidate().then(draw);
    };
  }
  bind();
  S.on(function(){ if (!cur) cur = defaultDate(); draw(); });
  S.load().then(function(){ cur = defaultDate(); draw(); });
})();
</script>'''

make_page('schedule.html', '排班看板 · 营业厅劳效看板',
         pagehead('排班看板', '日期 · 人员 · 班次 · 当班营业厅'),
         SCHEDULE_BODY, SCHEDULE_INLINE)

# 子页通用：控制条 + KPI + 状态条
def std_body(cards, kpis=True):
    b = ''
    if kpis: b += '  ' + KPIS + '\n'
    b += CTRLBAR + STATUSD
    b += cards
    return b

PAGES = [
    # fname, title, pagehead 标题, pagehead 副标题, 卡片内容, kpi?
    ('fscore.html', 'F 分公平分（人日归属口径 · 实算）· 营业厅劳效看板',
     'F 分公平分（人日归属口径 · 实算）', '相对公平评分 · 跨厅跨月不可直接比较', FSCORE_CARD, True),
    ('scope.html', '口径对比 · 营业厅劳效看板', '全部日期 / 工作日 / 周六日业绩对比',
     '口径总览 / 月度结构 / 单人拆分', SCOPE, True),
    ('weights.html', '权重配置 · 营业厅劳效看板', '① 权重配置',
     '四大类与十一项两套口径独立可编辑', WCARD, True),
    ('bizrank.html', '单项业务劳效排名 · 营业厅劳效看板', '② 单项业务劳效排名',
     '按业务单项降序排名', BIZRANK, True),
    ('totalrank.html', '总劳效排名 · 营业厅劳效看板', '③ 总劳效排名',
     '当前口径下全员劳效排名', TOTRANK, True),
    ('big4.html', '四大类分项劳效排名 · 营业厅劳效看板', '④ 四大类分项劳效排名',
     '燃气具 / 暗装业务 / 安防产品 / 保险产品', BIG4, True),
    ('daily.html', '日劳效专榜 · 营业厅劳效看板', '⑤ 日劳效专榜',
     '日均口径排名与对比', DAILY, True),
    ('compare.html', '业务结构与口径对照 · 营业厅劳效看板', '⑥ 业务结构与口径对照',
     '四大类占比与三种口径前 5 名对照', COMPARE, True),
    ('table.html', '全员劳效总表 · 营业厅劳效看板', '⑦ 全员劳效总表',
     '可排序、可搜索的全员总表', TABLE, True),
    ('notes.html', '口径与使用说明 · 营业厅劳效看板', '口径与使用说明',
     '数据口径、统计范围与使用提醒', NOTES, False),
]
for fname, title, h1, sub, cards, kpi in PAGES:
    body = std_body(cards + '\n', kpi)
    head = pagehead(h1, sub)
    make_page(fname, title, head, body)

# weights 页：wCard 默认可见（去掉 display:none）
w = io.open('weights.html', encoding='utf-8').read()
w = w.replace('<div class="card" id="wCard" style="display:none">', '<div class="card" id="wCard">')
io.open('weights.html', 'w', encoding='utf-8', newline='\n').write(w)
print('weights patched')
print('BUILD DONE')
