import { $, DAY_MS, KEEP_DAYS, api, setupAuth, renderMsg } from "./common.js";

const PAGE = 50;
let offset = 0, range = null, filt = null, total = 0, canRead = false;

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
  return [Math.max(s || minMs, minMs), Math.min(e || Date.now(), Date.now())];
}

async function load(reset) {
  if (reset) {
    offset = 0; total = 0; $("#list").innerHTML = "";
    range = computeRange();
    filt = { a: $("#author").value.trim().toLowerCase(), k: $("#kw").value.trim().toLowerCase() };
  }
  try {
    const res = await api(`/api/messages?from=${range[0]}&to=${range[1]}&limit=${PAGE}&offset=${offset}`);
    const list = res.messages || [];
    offset += list.length;
    const rows = list.filter((m) =>
      (!filt.a || m.name.toLowerCase().includes(filt.a)) &&
      (!filt.k || m.text.toLowerCase().includes(filt.k))
    );
    total += rows.length;
    $("#list").insertAdjacentHTML("beforeend", rows.map((m) => renderMsg(m, false)).join(""));
    if (!total) $("#list").innerHTML = "<p>沒有符合的留言。</p>";
    $("#more").hidden = list.length < PAGE;
  } catch (x) { $("#list").textContent = "讀取失敗：" + x.message; }
}

setup();
setupAuth((u, cfg) => {
  if (cfg?.hideHistory && !u?.isAdmin) {
    canRead = false;
    $("#q").hidden = true;
    $("#more").hidden = true;
    $("#list").innerHTML = "<p>此功能目前已由管理者隱藏。</p>";
    return;
  }
  $("#q").hidden = false;
  canRead = !!u;
  if (canRead) load(true);
  else $("#list").innerHTML = "<p>請登入會員帳號後查看記錄。</p>";
});
$("#q").onsubmit = (e) => { e.preventDefault(); if (canRead) load(true); };
$("#more").onclick = () => load(false);
