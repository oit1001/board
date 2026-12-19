import { $, DAY_MS, api, setupAuth, renderMsg } from "./common.js";

let user = null, timer = null, last = 0, msgs = [];

function draw() {
  const cutoff = Date.now() - DAY_MS;
  const rows = msgs.filter((m) => m.createdAt >= cutoff);
  $("#list").innerHTML = rows.length
    ? rows.map((m) => renderMsg(m, user && (m.uid === user.id || user.isAdmin))).join("")
    : "<p>過去 24 小時沒有留言。</p>";
}

async function fetchMsgs() {
  try {
    const res = await api(`/api/messages?from=${Date.now() - DAY_MS}&limit=200`);
    msgs = res.messages;
    draw();
  } catch (e) { $("#list").textContent = "讀取失敗：" + e.message; }
}

setupAuth((u, cfg) => {
  user = u;
  if (timer) clearInterval(timer);
  if (cfg?.hideBoard && !u?.isAdmin) {
    msgs = [];
    $("#post").hidden = true;
    $("#admin").hidden = true;
    $("#list").innerHTML = "<p>此功能目前已由管理者隱藏。</p>";
    return;
  }
  $("#post").hidden = !u;
  $("#admin").hidden = !u?.isAdmin;
  if (u?.isAdmin) purge(false);
  if (u) {
    fetchMsgs();
    timer = setInterval(fetchMsgs, 15000);
  } else {
    msgs = [];
    $("#list").innerHTML = "<p>請登入會員帳號後查看留言。</p>";
  }
});

setInterval(draw, 60000);

$("#post").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#text").value.trim();
  if (!text || !user || Date.now() - last < 5000) return;
  last = Date.now();
  try {
    await api("/api/messages", { method: "POST", body: { text } });
    $("#text").value = "";
    fetchMsgs();
  } catch (x) { alert("送出失敗：" + x.message); }
};

$("#list").onclick = async (e) => {
  const id = e.target.dataset?.del;
  if (id && confirm("確定刪除?")) {
    await api(`/api/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
    fetchMsgs();
  }
};

async function purge(manual) {
  try {
    const res = await api("/api/messages/purge", { method: "POST" });
    if (manual || res.deleted) $("#purgeMsg").textContent = `已清除 ${res.deleted} 則`;
  } catch (x) { if (manual) $("#purgeMsg").textContent = "清除失敗：" + x.message; }
}
$("#purge").onclick = () => purge(true);
