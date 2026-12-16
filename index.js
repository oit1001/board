import {
  db, auth, $, DAY_MS, setupAuth, renderMsg, signupAllowed, collection, addDoc, deleteDoc, doc,
  setDoc, query, where, orderBy, onSnapshot, Timestamp, serverTimestamp,
} from "./common.js";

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
  if (p?.isAdmin) $("#allow").checked = await signupAllowed();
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

$("#allow").onchange = async (e) => {
  await setDoc(doc(db, "config", "settings"), { allowSignup: e.target.checked });
};
