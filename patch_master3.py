# -*- coding: utf-8 -*-
"""对母版 HTML 做幂等补丁（保留 CRLF 行尾）。

补丁内容：
  1) 把脚本块中的 `cloud.database.from(` 统一改为 `DBFROM(`，
     并在每个含数据库调用的脚本块顶部注入 DBFROM 访问入口：
       - 优先走 window.GZXA_API（后端 /api/v1/db 代理）
       - 无后端时降级为直连云 SDK，行为与改造前一致
  2) 移除第三方统计 CDN 脚本（禁止清单项）

用法：python patch_master3.py   （可重复执行，已应用则 SKIP）
"""
import io, re, sys

MASTER = r"C:/Users/gzxa/WorkBuddy/spaces/2026_12_10_09-44-54/_archive/单文件完整版_含双端_2026-12-10.html"

HELPER = """/* ===== 数据库访问入口：优先走后端 API（window.GZXA_API），无后端时直连云 SDK ===== */
var DBFROM = (function () {
  function from(table) {
    var A = (typeof window !== 'undefined') ? window.GZXA_API : null;
    return (A && typeof A.from === 'function') ? A.from(table) : cloud.database.from(table);
  }
  return from;
})();
"""

ANALYTICS = '<script async src="https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-analytics@latest/lib/analytics.global.js"></script>'
# 等行数替换：删除第三方统计 CDN 的同时保留一行注释，避免母版行号整体偏移
ANALYTICS_TO = '<!-- 第三方统计 CDN 已移除（合规：WorkBuddy 依赖禁止清单） -->'

# ---- 云 SDK 加载顺序：本地优先，第三方 CDN 兜底 ----
SDK_OLD = """async function ensureSdk(){
  if(window.WorkBuddyCloud) return true;
  try{ await loadScript(CLOUD_SDK_CDN); }catch(e){}
  if(window.WorkBuddyCloud) return true;
  try{ await loadScript(CLOUD_SDK_LOCAL); }catch(e){}
  return !!window.WorkBuddyCloud;
}"""
SDK_NEW = """async function ensureSdk(){
  if(window.WorkBuddyCloud) return true;
  /* 优先加载仓库内置的同版本 SDK（去掉第三方 CDN 依赖与 @dev 通道的版本漂移） */
  try{ await loadScript(CLOUD_SDK_LOCAL); }catch(e){}
  if(window.WorkBuddyCloud) return true;
  try{ await loadScript(CLOUD_SDK_CDN); }catch(e){}
  return !!window.WorkBuddyCloud;
}"""


def patch_crlf(text, old, new, label):
    """行尾自适应（母版 CRLF/LF 均可），按实际行尾做精确替换，幂等。"""
    conv = '\r\n' if '\r\n' in text else '\n'
    o = old.replace('\n', conv)
    n = new.replace('\n', conv)
    if o not in text:
        if n in text:
            print('SKIP (already applied): ' + label)
            return text
        raise SystemExit('NOT FOUND: ' + label)
    if text.count(o) != 1:
        raise SystemExit('NOT UNIQUE (%d): %s' % (text.count(o), label))
    return text.replace(o, n)



def main() -> int:
    text = io.open(MASTER, encoding='utf-8', newline='').read()
    orig = text

    # ---- 1. 脚本块内的数据库访问入口 ----
    blocks = re.findall(r'<script>([\s\S]*?)</script>', text)
    hits = [b for b in blocks if 'cloud.database.from(' in b]
    if hits:
        print("script blocks with cloud.database.from: %d" % len(hits))
    else:
        print("SKIP (already applied): DBFROM")

    def fix_block(m):
        body = m.group(1)
        if 'cloud.database.from(' not in body:
            return m.group(0)
        if 'DBFROM(' in body:          # 已打过补丁
            return m.group(0)
        body = body.replace('cloud.database.from(', 'DBFROM(')
        body = HELPER.replace('\n', '\r\n') + body
        return '<script>' + body + '</script>'

    text = re.sub(r'<script>([\s\S]*?)</script>', fix_block, text)

    # ---- 2. 移除第三方统计 CDN ----
    if ANALYTICS in text:
        eol = '\r\n' if '\r\n' in text else '\n'
        text = text.replace(ANALYTICS, ANALYTICS_TO + eol)
        print("removed: analytics CDN script tag (line-count neutral)")
    elif 'workbuddy-analytics' not in text:
        print("SKIP (already applied): analytics CDN removed")
    else:
        print("WARN: analytics tag pattern changed, please inspect manually")

    # ---- 3. 云 SDK 本地优先 ----
    text = patch_crlf(text, SDK_OLD, SDK_NEW, 'SDK local-first')

    if text == orig:
        print("NO CHANGE")
        return 0

    io.open(MASTER, 'w', encoding='utf-8', newline='').write(text)
    print("PATCHED master (%d -> %d bytes)" % (len(orig), len(text)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
