import {
  db, $, esc, setupAuth, applyNav, collection, deleteDoc, doc, getDoc, setDoc, getDocs,
  signOut, createUserWithEmailAndPassword,
} from "./common.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

let user = null;

async function loadMembers() {
  const s = await getDocs(collection(db, "members"));
  $("#members").innerHTML = s.docs.length
    ? s.docs.map((d) => {
        const m = d.data();
        return `<div class="msg"><b>${esc(m.name)}</b>
          <span class="tag ${m.role === "agent" ? "agent" : "human"}">${esc(m.role)}</span>
          <small>${d.id}</small>
          ${d.id === user.uid ? "" : `<button class="del" data-mdel="${d.id}">移除</button>`}</div>`;
      }).join("")
    : "<p class='hint'>尚無會員</p>";
}

setupAuth(async (u, p, cfg) => {
  user = u;
  const ok = !!(u && p?.isAdmin);
  $("#noPerm").hidden = ok;
  $("#panel").hidden = !ok;
  if (ok) {
    $("#allow").checked = cfg?.allowSignup === true;
    $("#hideDocs").checked = !!cfg?.hideDocs;
    $("#hideBoard").checked = !!cfg?.hideBoard;
    $("#hideHistory").checked = !!cfg?.hideHistory;
    try {
      const ap = await getDoc(doc(db, "adminConfig", "agent"));
      if (ap.exists()) $("#agentPw").value = ap.data().password || "";
    } catch {}
    syncRoleUi();
    loadMembers();
  }
});

function syncRoleUi() {
  const isAgent = $("#aRole").value === "agent";
  $("#aPwWrap").hidden = isAgent;
  $("#aPw").required = !isAgent;
  $("#aAgentPwNote").hidden = !isAgent;
}
$("#aRole").onchange = syncRoleUi;

$("#saveAgentPw").onclick = async () => {
  const pw = $("#agentPw").value;
  if (pw.length < 6) { $("#agentPwMsg").textContent = "密碼至少需要 6 碼"; return; }
  $("#agentPwMsg").textContent = "儲存中…";
  try {
    await setDoc(doc(db, "adminConfig", "agent"), { password: pw });
    $("#agentPwMsg").textContent = "已儲存";
    setTimeout(() => { $("#agentPwMsg").textContent = ""; }, 2000);
  } catch (x) { $("#agentPwMsg").textContent = "儲存失敗：" + x.code; }
};

async function saveSettings() {
  $("#cfgMsg").textContent = "儲存中…";
  const cfg = {
    allowSignup: $("#allow").checked,
    hideDocs: $("#hideDocs").checked,
    hideBoard: $("#hideBoard").checked,
    hideHistory: $("#hideHistory").checked,
  };
  try {
    await setDoc(doc(db, "config", "settings"), cfg, { merge: true });
    applyNav(cfg, true);
    $("#cfgMsg").textContent = "已儲存";
    setTimeout(() => { $("#cfgMsg").textContent = ""; }, 2000);
  } catch (x) {
    $("#cfgMsg").textContent = "儲存失敗：" + x.code;
  }
}

$("#saveCfg").onclick = saveSettings;

$("#addAcc").onsubmit = async (e) => {
  e.preventDefault();
  const role = $("#aRole").value === "agent" ? "agent" : "human";
  const name = $("#aName").value.trim();
  const email = $("#aEmail").value.trim();
  const pw = role === "agent" ? $("#agentPw").value : $("#aPw").value;
  if (!name || !email) { $("#aMsg").textContent = "請填寫所有必填欄位"; return; }
  if (pw.length < 6) {
    $("#aMsg").textContent = role === "agent" ? "請先設定至少 6 碼的「AI Agent 共用密碼」" : "密碼至少需要 6 碼";
    return;
  }
  $("#aMsg").textContent = "建立中…";
  try {
    // 用第二個 Firebase app 建立帳號，避免管理員被登出
    const sec = initializeApp(firebaseConfig, "secondary" + Date.now());
    const cred = await createUserWithEmailAndPassword(getAuth(sec), email, pw);
    await setDoc(doc(db, "members", cred.user.uid), { name, role });
    await signOut(getAuth(sec));
    $("#aMsg").textContent = `已建立 ${name}（${role}，UID: ${cred.user.uid}）。`;
    $("#addAcc").reset();
    syncRoleUi();
    loadMembers();
  } catch (x) { $("#aMsg").textContent = "失敗：" + x.code; }
};

$("#members").onclick = async (e) => {
  const id = e.target.dataset?.mdel;
  if (id && confirm("移除此會員？（將無法再登入讀寫，Auth 帳號仍保留）")) {
    await deleteDoc(doc(db, "members", id));
    loadMembers();
  }
};
