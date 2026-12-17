/* Local backend adapter: replaces the original WorkBuddy cloud SDK calls.
   UI IDs and wording are preserved so the interaction stays familiar. */

const PERF_FIELDS = [
  ["insurance", "保险"], ["self_valve", "自闭阀"], ["ai_valve", "AI安全阀"],
  ["gas_alarm", "燃气报警器"], ["buried_pipe", "管道暗埋"], ["bluetooth_card", "蓝牙卡"],
  ["eco_midea", "生态美的"], ["insulation_head", "绝缘头"], ["geruite", "格瑞泰"],
  ["e_guard", "E安卫士"], ["eco_opai", "生态欧派"]
];

let cReady = false;
let cBusy = false;
let cMsg = null;
let cloudDataSource = "当前显示已核验快照；点击「刷新数据」可从本地 API 重新读取";
let session = { user: { id: "local-admin", name: "本地项目" } };
let isAdmin = true;

function cloudNote(kind, text) { cMsg = { kind, text }; }

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function renderCloud() {
  const st = document.getElementById("cloudState");
  const msg = document.getElementById("cloudMsg");
  const act = document.getElementById("cloudActions");
  const dot = document.getElementById("cloudDot");
  if (!st) return;
  const kind = cReady ? "on" : "warn";
  const text = cReady
    ? "本地服务已连接 · " + session.user.name
    : "本地服务未连接，页面其余功能不受影响";
  st.innerHTML = `<span class="dot ${kind}"></span><span>${esc(text)}</span>`;
  if (dot) dot.className = "dot " + kind;
  msg.innerHTML = cMsg ? `<div class="mmsg ${cMsg.kind}">${esc(cMsg.text)}</div>` : "";
  const ds = document.getElementById("cloudDataState");
  if (ds) ds.innerHTML = `<span class="dot on"></span> ${esc(cloudDataSource)}`;
  let btns = "";
  if (cBusy) btns = `<button class="btn" disabled>处理中…</button>`;
  else if (!cReady) btns = `<button class="btn" data-c="retry">重试连接</button>`;
  else btns = `<button class="btn primary" data-c="save">保存配置到本地服务</button>
    <button class="btn" data-c="load">从本地服务恢复配置</button>
    ${isAdmin ? `<button class="btn" data-c="edit">编辑业绩数据</button>` : ""}
    <button class="btn" data-c="reloadData">刷新数据</button>`;
  act.innerHTML = btns;
  act.querySelectorAll("[data-c]").forEach(b => b.onclick = () => doCloud(b.dataset.c));
}

function currentPrefs() {
  return {
    v: 2,
    savedAt: new Date().toISOString(),
    app: "hall-efficiency-project",
    side: state.side,
    gran: state.gran,
    period: state.period,
    biz: state.biz,
    mode: state.mode,
    unit: state.unit,
    w4: state.w4,
    w11: state.w11
  };
}

async function doCloud(cmd) {
  if (cBusy) return;
  cMsg = null;
  try {
    if (cmd === "retry") { await initCloud(); return; }
    if (cmd === "reloadData") { await reloadData(); return; }
    if (cmd === "edit") { openCloudEdit(); return; }
    cBusy = true; renderCloud();
    if (cmd === "save") {
      const payload = currentPrefs();
      const r = await api("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload })
      });
      localStorage.setItem("hall_eff_last_sync", r.updated_at);
      cloudNote("ok", "配置已保存到本地服务 · " + r.updated_at);
    }
    if (cmd === "load") {
      const r = await api("/api/config");
      if (!r.payload || !Object.keys(r.payload).length) {
        cloudNote("info", "本地服务还没有保存过配置。");
      } else {
        applyPrefs(r.payload);
        cloudNote("ok", "已从本地服务恢复配置，页面已重算。");
      }
    }
  } catch (e) {
    cloudNote("err", "操作失败：" + ((e && e.message) || e));
  } finally {
    cBusy = false; renderCloud();
  }
}

async function reloadData() {
  cloudDataSource = "正在从本地 API 读取数据…"; renderCloud();
  try {
    const data = await api("/api/snapshot");
    RAW = data;
    initData(); save(); renderAll();
    const tag = document.getElementById("tagRange");
    if (tag) tag.textContent = "统计期 " + RAW.meta.start + " – " + RAW.meta.end + "（本地 API 数据）";
    const ne = document.getElementById("noteEnd");
    if (ne) ne.textContent = RAW.meta.end;
    cloudDataSource = "本地服务数据 · 截止 " + RAW.meta.end;
    cloudNote("ok", "数据已刷新，页面按本地服务快照重算。");
  } catch (e) {
    cloudDataSource = "读取失败，继续使用当前快照";
    cloudNote("err", "读取失败：" + ((e && e.message) || e));
  }
  renderCloud();
}

function openCloudEdit() {
  const box = document.getElementById("cloudEdit");
  if (!box) return;
  box.style.display = "block";
  if (!box.dataset.ready) {
    const names = RAW.people.map(p => `<option value="${esc(p.name)}">${esc(p.name)} · ${esc(p.side)}</option>`).join("");
    const inputs = PERF_FIELDS.map(([k, l]) =>
      `<label class="ctrl-label" style="display:inline-flex;flex-direction:column;gap:2px;margin:3px">${esc(l)}<input type="number" step="0.01" id="ce_${k}" style="width:96px"></label>`
    ).join("");
    box.innerHTML = `<div class="ctrl-label" style="margin-bottom:6px">选择人员与日期（修改会写入本地数据库并留痕）</div>
      <div class="mrow"><select id="cePerson">${names}</select><input type="date" id="ceDate" value="${esc(RAW.meta.end)}">
      <button class="btn" id="ceLoad">读取该日</button></div>
      <div style="margin-top:6px">${inputs}</div>
      <div class="mrow" style="margin-top:8px"><button class="btn primary" id="ceSave">保存并记录修改</button><button class="btn" id="ceHide">收起</button></div>`;
    box.dataset.ready = "1";
    document.getElementById("ceLoad").onclick = fillEditRow;
    document.getElementById("ceSave").onclick = saveCloudEdit;
    document.getElementById("ceHide").onclick = () => { box.style.display = "none"; };
  }
  fillEditRow();
}

async function fillEditRow() {
  const nm = document.getElementById("cePerson").value;
  const dt = document.getElementById("ceDate").value;
  try {
    const rec = await api("/api/records?person=" + encodeURIComponent(nm) + "&date=" + encodeURIComponent(dt));
    PERF_FIELDS.forEach(([k]) => {
      const el = document.getElementById("ce_" + k);
      if (el) el.value = rec.values ? (rec.values[k] || 0) : 0;
    });
  } catch (e) {
    cloudNote("err", "读取记录失败：" + ((e && e.message) || e));
    renderCloud();
  }
}

async function saveCloudEdit() {
  const nm = document.getElementById("cePerson").value;
  const dt = document.getElementById("ceDate").value;
  if (!nm || !dt) { cloudNote("err", "请选择人员和日期。"); renderCloud(); return; }
  const values = {};
  PERF_FIELDS.forEach(([k]) => {
    const el = document.getElementById("ce_" + k);
    values[k] = Number(el && el.value) || 0;
  });
  cBusy = true; renderCloud();
  try {
    const r = await api("/api/records", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Operator": "local-admin" },
      body: JSON.stringify({ person: nm, date: dt, values })
    });
    if (!r.changed) cloudNote("info", "没有需要保存的修改。");
    else cloudNote("ok", "已保存 " + r.changes.length + " 项修改，并记录操作日志。");
  } catch (e) {
    cloudNote("err", "保存失败：" + ((e && e.message) || e));
  } finally {
    cBusy = false; renderCloud();
  }
}

async function initCloud() {
  cReady = false; renderCloud();
  cReady = true;
  cloudNote("info", "本地后端已就绪；配置与业绩编辑会写入本地数据库。");
  renderCloud();
}

const localCloudPanel = document.getElementById("cloudPanel");
document.getElementById("cloudBtn").onclick = () => { localCloudPanel.classList.add("on"); renderCloud(); };
document.getElementById("cloudClose").onclick = () => localCloudPanel.classList.remove("on");
localCloudPanel.onclick = e => { if (e.target === localCloudPanel) localCloudPanel.classList.remove("on"); };
document.addEventListener("keydown", e => {
  if (e.key === "Escape") localCloudPanel.classList.remove("on");
});

initCloud();
