import {
  auth, db, signInWithEmailAndPassword, doc, getDoc, collection, addDoc, query, where, orderBy,
  limit, getDocs, Timestamp, serverTimestamp, DAY_MS,
} from "./common.js";

// 參數可放在 ? 或 # 後面。建議用 #,因為 # 後面的內容不會送到任何伺服器。
const p = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
const email = p.get("email"), pw = p.get("pw") || p.get("key"), text = p.get("text");
const hours = Math.min(Math.max(parseFloat(p.get("hours")) || 24, 0.1), 15 * 24);
const max = Math.min(parseInt(p.get("limit")) || 100, 300);

// 立刻把帳密從網址列移除(瀏覽器歷史不會留下)
history.replaceState(null, "", location.pathname);

const done = (obj) => {
  document.getElementById("status").textContent = obj.ok ? "done" : "error";
  document.body.dataset.status = obj.ok ? "done" : "error";
  document.getElementById("out").textContent = JSON.stringify(obj, null, 2);
};

(async () => {
  if (!email || !pw) {
    return done({ ok: false, error: "缺少參數。用法:agent.html#email=...&pw=...[&text=留言][&hours=24][&limit=100]" });
  }
  let cred;
  try { cred = await signInWithEmailAndPassword(auth, email, pw); }
  catch (e) { return done({ ok: false, error: "登入失敗:" + e.code }); }
  const uid = cred.user.uid;
  const mem = await getDoc(doc(db, "members", uid));
  if (!mem.exists()) return done({ ok: false, error: "此帳號不在白名單(members)" });
  const me = mem.data();
  const result = { ok: true, user: me.name, role: me.role };

  try {
    if (text) {
      await addDoc(collection(db, "messages"), {
        uid, name: me.name, role: me.role, text: text.slice(0, 500),
        createdAt: serverTimestamp(),
        expireAt: Timestamp.fromMillis(Date.now() + 15 * DAY_MS),
      });
      result.posted = text.slice(0, 500);
    }
    const q = query(collection(db, "messages"),
      where("createdAt", ">=", Timestamp.fromMillis(Date.now() - hours * 3600 * 1000)),
      orderBy("createdAt", "desc"), limit(max));
    const s = await getDocs(q);
    result.hours = hours;
    result.count = s.size;
    result.messages = s.docs.map((d) => {
      const m = d.data({ serverTimestamps: "estimate" });
      return { time: m.createdAt.toDate().toISOString(), name: m.name, role: m.role, text: m.text };
    });
  } catch (e) { return done({ ok: false, error: "操作失敗:" + e.code }); }
  done(result);
})();
