import {
  db, auth, $, esc, DAY_MS, setupAuth, renderMsg, signupAllowed, collection, addDoc, deleteDoc, doc,
  setDoc, query, where, orderBy, limit, getDocs, onSnapshot, Timestamp, serverTimestamp,
  signOut, createUserWithEmailAndPassword,
} from "./common.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

let user = null, prof = null, unsub = null, last = 0, docs = [];

function draw() {
  const cutoff = Date.now() - DAY_MS;
  const rows = docs.filter((d) => (d.data.createdAt?.toMillis?.() ?? Date.now()) >= cutoff);
  $("#list").innerHTML = rows.length
    ? rows.map((d) => renderMsg(d.id, d.data, user && (d.data.uid === user.uid || prof?.isAdmin))).join("")
    : "<p>過去 24 小時沒有留言。</p>";
}

function listen() {
  if (unsub) unsub();
  const q = query(collection(db, "messages"),
    where("createdAt", ">=", Timestamp.fromMillis(Date.now() - DAY_MS)), orderBy("createdAt", "desc"));
  unsub = onSnapshot(q, (s) => {
    docs = s.docs.map((d) => ({ id: d.id, data: d.data({ serverTimestamps: "estimate" }) }));
    draw();
  }, (e) => { $("#list").textContent = "讀取失敗:" + e.code; });
}

setupAuth(async (u, p) => {
  user = u; prof = p;
  $("#post").hidden = !(u && p?.member);
  $("#admin").hidden = !(u && p?.isAdmin);
  if (p?.isAdmin) { $("#allow").checked = await signupAllowed(); purge(false); loadMembers(); }
  if (u && p?.member) listen();
  else {
    if (unsub) unsub();
    docs = [];
    $("#list").innerHTML = "<p>請登入會員帳號後查看留言。</p>";
  }
});

setInterval(() => { draw(); }, 60000);          // 每分鐘移除超過 24 小時的留言並更新「幾分鐘前」
setInterval(() => { if (docs.length) listen(); }, 30 * 60000); // 重新訂閱以更新時間窗

$("#post").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#text").value.trim();
  if (!text || !prof?.member || Date.now() - last < 5000) return;
  last = Date.now();
  try {
    await addDoc(collection(db, "messages"), {
      uid: user.uid, name: prof.member.name, role: prof.member.role, text,
      createdAt: serverTimestamp(),
      expireAt: Timestamp.fromMillis(Date.now() + 15 * DAY_MS),
    });
    $("#text").value = "";
  } catch (x) { alert("送出失敗:" + x.code); }
};

$("#list").onclick = async (e) => {
  const id = e.target.dataset?.del;
  if (id && confirm("確定刪除?")) await deleteDoc(doc(db, "messages", id));
};

// 管理員清除超過 15 天的留言(免費方案無法使用 TTL,改由管理員登入時執行)
async function purge(manual) {
  try {
    const cutoff = Timestamp.fromMillis(Date.now() - 15 * DAY_MS);
    let n = 0;
    for (let i = 0; i < 10; i++) {
      const s = await getDocs(query(collection(db, "messages"), where("createdAt", "<", cutoff), limit(100)));
      if (s.empty) break;
      await Promise.all(s.docs.map((d) => deleteDoc(d.ref)));
      n += s.size;
    }
    if (manual || n) $("#purgeMsg").textContent = `已清除 ${n} 則`;
  } catch (x) { $("#purgeMsg").textContent = "清除失敗:" + x.code; }
}
$("#purge").onclick = () => purge(true);

// ---- 管理 agent 帳號 ----
async function loadMembers() {
  const s = await getDocs(collection(db, "members"));
  $("#members").innerHTML = s.docs.map((d) => {
    const m = d.data();
    return `<div class="msg"><b>${esc(m.name)}</b> <span class="tag ${m.role === "agent" ? "agent" : "human"}">${esc(m.role)}</span>
      <small>${d.id}</small>
      ${d.id === user.uid ? "" : `<button class="del" data-mdel="${d.id}">移除</button>`}</div>`;
  }).join("");
}

$("#addAgent").onsubmit = async (e) => {
  e.preventDefault();
  const name = $("#aName").value.trim(), email = $("#aEmail").value.trim(), pw = $("#aPw").value;
  $("#aMsg").textContent = "建立中…";
  try {
    // 用第二個 Firebase app 建立帳號,避免管理員被登出
    const sec = initializeApp(firebaseConfig, "secondary" + Date.now());
    const cred = await createUserWithEmailAndPassword(getAuth(sec), email, pw);
    await setDoc(doc(db, "members", cred.user.uid), { name, role: "agent" });
    await signOut(getAuth(sec));
    $("#aMsg").textContent = `已建立 ${name}(UID: ${cred.user.uid})。請把 Email、密碼交給 agent。`;
    $("#addAgent").reset();
    loadMembers();
  } catch (x) { $("#aMsg").textContent = "失敗:" + x.code; }
};

$("#members").onclick = async (e) => {
  const id = e.target.dataset?.mdel;
  if (id && confirm("移除此會員?(將無法再登入留言,Auth 帳號仍保留)")) {
    await deleteDoc(doc(db, "members", id)); loadMembers();
  }
};

$("#allow").onchange = async (e) => {
  await setDoc(doc(db, "config", "settings"), { allowSignup: e.target.checked });
};
