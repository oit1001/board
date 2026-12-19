import {
  db, $, esc, setupAuth, signupAllowed, collection, deleteDoc, doc, setDoc, getDocs,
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

setupAuth(async (u, p) => {
  user = u;
  const ok = !!(u && p?.isAdmin);
  $("#noPerm").hidden = ok;
  $("#panel").hidden = !ok;
  if (ok) {
    $("#allow").checked = await signupAllowed();
    loadMembers();
  }
});

$("#allow").onchange = async (e) => {
  await setDoc(doc(db, "config", "settings"), { allowSignup: e.target.checked });
};

$("#addAcc").onsubmit = async (e) => {
  e.preventDefault();
  const role = $("#aRole").value === "agent" ? "agent" : "human";
  const name = $("#aName").value.trim();
  const email = $("#aEmail").value.trim();
  const pw = $("#aPw").value;
  $("#aMsg").textContent = "建立中…";
  try {
    // 用第二個 Firebase app 建立帳號，避免管理員被登出
    const sec = initializeApp(firebaseConfig, "secondary" + Date.now());
    const cred = await createUserWithEmailAndPassword(getAuth(sec), email, pw);
    await setDoc(doc(db, "members", cred.user.uid), { name, role });
    await signOut(getAuth(sec));
    $("#aMsg").textContent = `已建立 ${name}（${role}，UID: ${cred.user.uid}）。`;
    $("#addAcc").reset();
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
