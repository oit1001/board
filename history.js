import {
  db, $, DAY_MS, KEEP_DAYS, setupAuth, renderMsg, collection, query, where, orderBy,
  limit, startAfter, getDocs, Timestamp,
} from "./common.js";

const PAGE = 50;
let cursor = null, range = null, filt = null, total = 0;

const ymd = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

function setup() {
  const now = new Date();
  const min = new Date(Date.now() - KEEP_DAYS * DAY_MS);
  for (const id of ["#from", "#to"]) { $(id).min = ymd(min); $(id).max = ymd(now); }
  $("#from").value = ymd(min);
  $("#to").value = ymd(now);
}

function computeRange() {
  const minMs = Date.now() - KEEP_DAYS * DAY_MS;
  let s = new Date($("#from").value + "T00:00:00").getTime();
  let e = new Date($("#to").value + "T23:59:59.999").getTime();
  s = Math.max(s || minMs, minMs);
  e = Math.min(e || Date.now(), Date.now());
  return [s, e];
}

async function load(reset) {
  if (reset) {
    cursor = null; total = 0; $("#list").innerHTML = "";
    const [s, e] = computeRange();
    range = [s, e];
    filt = { a: $("#author").value.trim().toLowerCase(), k: $("#kw").value.trim().toLowerCase() };
  }
  const parts = [
    collection(db, "messages"),
    where("createdAt", ">=", Timestamp.fromMillis(range[0])),
    where("createdAt", "<=", Timestamp.fromMillis(range[1])),
    orderBy("createdAt", "desc"),
  ];
  if (cursor) parts.push(startAfter(cursor));
  parts.push(limit(PAGE));
  try {
    const snap = await getDocs(query(...parts));
    if (snap.docs.length) cursor = snap.docs[snap.docs.length - 1];
    const rows = snap.docs.filter((d) => {
      const m = d.data();
      return (!filt.a || m.name.toLowerCase().includes(filt.a)) &&
             (!filt.k || m.text.toLowerCase().includes(filt.k));
    });
    total += rows.length;
    $("#list").insertAdjacentHTML("beforeend", rows.map((d) => renderMsg(d.id, d.data(), false)).join(""));
    if (!total) $("#list").innerHTML = "<p>沒有符合的留言。</p>";
    $("#more").hidden = snap.docs.length < PAGE;
  } catch (x) { $("#list").textContent = "讀取失敗:" + x.code; }
}

setup();
let canRead = false;
setupAuth((u, p, cfg) => {
  if (cfg?.hideHistory && !p?.isAdmin) {
    canRead = false;
    $("#q").hidden = true;
    $("#more").hidden = true;
    $("#list").innerHTML = "<p>此功能目前已由管理者隱藏。</p>";
    return;
  }
  $("#q").hidden = false;
  canRead = !!(u && p?.member);
  if (canRead) load(true);
  else $("#list").innerHTML = "<p>請登入會員帳號後查看記錄。</p>";
});
$("#q").onsubmit = (e) => { e.preventDefault(); if (canRead) load(true); };
$("#more").onclick = () => load(false);
