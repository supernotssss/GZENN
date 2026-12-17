# -*- coding: utf-8 -*-
"""对母版 HTML 做幂等补丁（保留 CRLF 行尾）—— 账号锚点绑定前端接入。

补丁内容：
  1) engine.js 脚本块：新增 bindAdminAccount()，登录恢复后自动调用
     （服务端用权威 user/me 校验身份，前端不能自报账号）。
  2) portal.js 脚本块：账户行显示绑定状态（已绑定 / 未绑定）。

用法：python patch_master4.py   （可重复执行，已应用则 SKIP）
"""
import io, re, sys

MASTER = r"C:/Users/gzxa/WorkBuddy/spaces/2026_12_10_09-44-54/_archive/单文件完整版_含双端_2026-12-10.html"

ENGINE_ANCHOR = """  const r=await cloud.auth.getSession();
  session = (r && !r.error && r.data) ? r.data : null;
  cReady=true;
  await checkAdmin();
}"""

ENGINE_NEW = """  const r=await cloud.auth.getSession();
  session = (r && !r.error && r.data) ? r.data : null;
  cReady=true;
  await checkAdmin();
  await bindAdminAccount();
}

/* ===== 账号锚点绑定：首次登录自动登记管理员 =====
   服务端用本用户自己的 access_token 调 /.cloud/auth/v1/user/me 取权威身份，
   与云端 hall_admin_accounts 锚点表比对；命中即写 hall_admin_bindings，
   该 uid 自此自动具备写权限（不再需要人工补 hall_admin 行）。
   绑定失败不影响登录流程。 */
async function bindAdminAccount(){
  try{
    if(!cloud||!session||!session.user) return;
    const tok=await cloud.auth.getAccessToken();
    if(!tok) return;
    const r=await fetch('/api/v1/auth/bind-admin',{
      method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin',
      body:JSON.stringify({access_token:tok})
    });
    if(!r.ok) return;
    const j=await r.json();
    if(window.GZXA_PORTAL){ window.GZXA_PORTAL.bindInfo = j; }
    if(j && j.bound){ await checkAdmin(); renderCloud(); }
    if(window.GZXA_PORTAL && typeof window.GZXA_PORTAL.refreshIdentity === 'function'){
      window.GZXA_PORTAL.refreshIdentity();
    }
  }catch(e){ /* 绑定失败不阻塞登录 */ }
}"""

PORTAL_ANCHOR = """    document.getElementById('gxpIdentity').textContent = u ? (u.person_name || u.user_id) + ' · ' + (u.role === 2 ? '管理员' : '用户') : '未登录 · 只读预览';
    if (UI.portal === 'admin' && !isMgr())"""

PORTAL_NEW = """    document.getElementById('gxpIdentity').textContent = u ? (u.person_name || u.user_id) + ' · ' + (u.role === 2 ? '管理员' : '用户') : '未登录 · 只读预览';
    var bi = window.GZXA_PORTAL && window.GZXA_PORTAL.bindInfo;
    if (bi) {
      var biTxt = bi.bound ? ('账号已绑定管理员锚点：' + (bi.account_key || '—')) : '尚未绑定管理员账号锚点（需管理员在 hall_admin_accounts 登记账号后重登）';
      document.getElementById('gxpIdentity').textContent += ' · ' + biTxt;
    }
    if (UI.portal === 'admin' && !isMgr())"""


def patch_crlf(text, old, new, label):
    """行尾自适应：母版可能是 CRLF 或 LF，按文件实际行尾匹配。"""
    crlf = '\r\n' in text
    conv = '\r\n' if crlf else '\n'
    o = old.replace('\n', conv)
    n = new.replace('\n', conv)
    if o not in text:
        if n in text:
            print('SKIP (already applied): ' + label)
            return text
        raise SystemExit('NOT FOUND: ' + label)
    if text.count(o) != 1:
        raise SystemExit('NOT UNIQUE (%d): %s' % (text.count(o), label))
    print('patched: %s (行尾 %s)' % (label, 'CRLF' if crlf else 'LF'))
    return text.replace(o, n)


def main() -> int:
    text = io.open(MASTER, encoding='utf-8', newline='').read()
    orig = text
    text = patch_crlf(text, ENGINE_ANCHOR, ENGINE_NEW, 'engine: bindAdminAccount')
    text = patch_crlf(text, PORTAL_ANCHOR, PORTAL_NEW, 'portal: 绑定状态展示')
    if text == orig:
        print('NO CHANGE')
        return 0
    io.open(MASTER, 'w', encoding='utf-8', newline='').write(text)
    print('PATCHED master (%d -> %d bytes)' % (len(orig), len(text)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
