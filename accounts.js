import { $, esc, api, setupAuth, applyNav } from "./common.js";

let user = null;

async function loadMembers() {
  try {
    const res = await api("/api/users");
    $("#agentPw").value = res.agentPassword || "";
    $("#members").innerHTML = res.users.length
      ? res.users.map((m) => `<div class="msg">
          <div class="meta">
            <b>${esc(m.name)}</b>
            <span class="tag ${m.role === "agent" ? "agent" : "human"}">${esc(m.role)}</span>
            ${m.isAdmin ? `<span class="tag" style="background:#cf222e">管理員</span>` : ""}
            <span>${esc(m.email)}</span>
            ${m.id === user.id ? "" : `
              <button type="button" class="btn-sec" data-pw="${m.id}" data-name="${esc(m.name)}">改密碼</button>
              <button type="button" class="btn-sec" data-adm="${m.id}" data-val="${m.isAdmin ? 0 : 1}">${m.isAdmin ? "取消管理員" : "設為管理員"}</button>
              <button type="button" class="del" data-del="${m.id}" data-name="${esc(m.name)}">刪除</button>
            `}
          </div>
        </div>`).join("")
      : "<p class='hint'>尚無會員</p>";
  } catch (e) { $("#members").textContent = "載入失敗：" + e.message; }
}

function syncRoleUi() {
  const isAgent = $("#aRole").value === "agent";
  $("#aPwWrap").hidden = isAgent;
  $("#aPw").required = !isAgent;
  $("#aAgentPwNote").hidden = !isAgent;
}
$("#aRole").onchange = syncRoleUi;

setupAuth((u, cfg) => {
  user = u;
  const ok = !!(u && u.isAdmin);
  $("#noPerm").hidden = ok;
  $("#panel").hidden = !ok;
  if (ok) {
    $("#allow").checked = cfg?.allowSignup === true;
    $("#hideDocs").checked = !!cfg?.hideDocs;
    $("#hideBoard").checked = !!cfg?.hideBoard;
    $("#hideHistory").checked = !!cfg?.hideHistory;
    $("#hideOffice").checked = !!cfg?.hideOffice;
    syncRoleUi();
    loadMembers();
  }
});

$("#saveCfg").onclick = async () => {
  $("#cfgMsg").textContent = "儲存中…";
  const cfg = {
    allowSignup: $("#allow").checked,
    hideDocs: $("#hideDocs").checked,
    hideBoard: $("#hideBoard").checked,
    hideHistory: $("#hideHistory").checked,
    hideOffice: $("#hideOffice").checked,
  };
  try {
    await api("/api/settings", { method: "PUT", body: cfg });
    applyNav(cfg, true);
    $("#cfgMsg").textContent = "已儲存";
    setTimeout(() => { $("#cfgMsg").textContent = ""; }, 2000);
  } catch (x) { $("#cfgMsg").textContent = "儲存失敗：" + x.message; }
};

$("#saveAgentPw").onclick = async () => {
  const pw = $("#agentPw").value;
  if (pw.length < 6) { $("#agentPwMsg").textContent = "密碼至少需要 6 碼"; return; }
  $("#agentPwMsg").textContent = "儲存中…";
  try {
    const res = await api("/api/agent-password", {
      method: "PUT",
      body: { password: pw, syncExisting: $("#syncAgents").checked },
    });
    $("#agentPwMsg").textContent = res.updated ? `已儲存並同步更新 ${res.updated} 個 Agent` : "已儲存";
    setTimeout(() => { $("#agentPwMsg").textContent = ""; }, 3000);
  } catch (x) { $("#agentPwMsg").textContent = "儲存失敗：" + x.message; }
};

$("#addAcc").onsubmit = async (e) => {
  e.preventDefault();
  const role = $("#aRole").value === "agent" ? "agent" : "human";
  const name = $("#aName").value.trim();
  const email = $("#aEmail").value.trim();
  const password = role === "agent" ? $("#agentPw").value : $("#aPw").value;
  const isAdmin = $("#aAdmin").checked;
  if (!name || !email) { $("#aMsg").textContent = "請填寫所有必填欄位"; return; }
  if (password.length < 6) {
    $("#aMsg").textContent = role === "agent" ? "請先設定至少 6 碼的「AI Agent 共用密碼」" : "密碼至少需要 6 碼";
    return;
  }
  $("#aMsg").textContent = "建立中…";
  try {
    const res = await api("/api/users", { method: "POST", body: { name, email, role, password, isAdmin } });
    $("#aMsg").textContent = `已建立 ${res.user.name}（${res.user.role}）`;
    $("#addAcc").reset();
    syncRoleUi();
    loadMembers();
  } catch (x) { $("#aMsg").textContent = "失敗：" + x.message; }
};

$("#members").onclick = async (e) => {
  const ds = e.target.dataset;
  if (!ds) return;
  if (ds.del) {
    if (!confirm(`確定徹底刪除「${ds.name}」？（刪除後同 Email 可重新建立）`)) return;
    try { await api(`/api/users/${encodeURIComponent(ds.del)}`, { method: "DELETE" }); loadMembers(); }
    catch (x) { alert("刪除失敗：" + x.message); }
  } else if (ds.pw) {
    const box = e.target.closest(".msg");
    if (box.querySelector(".pw-inline")) return;
    box.insertAdjacentHTML("beforeend",
      `<div class="filters pw-inline" style="margin-top:8px"><input type="password" placeholder="新密碼（至少 6 碼）" minlength="6"><button type="button" class="pw-ok">確定</button><button type="button" class="btn-sec pw-no">取消</button></div>`);
    const row = box.querySelector(".pw-inline");
    row.querySelector("input").focus();
    row.querySelector(".pw-no").onclick = () => row.remove();
    row.querySelector(".pw-ok").onclick = async () => {
      const p = row.querySelector("input").value;
      if (p.length < 6) { alert("密碼至少 6 碼"); return; }
      try { await api(`/api/users/${encodeURIComponent(ds.pw)}`, { method: "PUT", body: { password: p } }); row.remove(); alert("密碼已更新"); }
      catch (x) { alert("修改失敗：" + x.message); }
    };
  } else if (ds.adm) {
    try { await api(`/api/users/${encodeURIComponent(ds.adm)}`, { method: "PUT", body: { isAdmin: ds.val === "1" } }); loadMembers(); }
    catch (x) { alert("設定失敗：" + x.message); }
  }
};
