import { drawAvatar, defaultAvatar } from "./avatar.js";

export const API_BASE = "https://board-api.oit1001.workers.dev";
export const DAY_MS = 24 * 3600 * 1000;
export const KEEP_DAYS = 15;
export const $ = (s) => document.querySelector(s);

const TOKEN_KEY = "board_jwt";
const VIEW_MEMBER_KEY = "board_view_member";
export const getToken = () => localStorage.getItem(TOKEN_KEY) || "";
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined && typeof opts.body !== "string") {
    opts.body = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  const tok = getToken();
  if (tok) headers.authorization = `Bearer ${tok}`;
  const r = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmt(ms) {
  return new Date(ms).toLocaleString("zh-TW", { hour12: false });
}

export function ago(ms) {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return "剛剛";
  if (s < 3600) return Math.floor(s / 60) + " 分鐘前";
  if (s < 86400) return Math.floor(s / 3600) + " 小時前";
  return Math.floor(s / 86400) + " 天前";
}

export function renderMsg(m, canDelete) {
  return `<div class="msg" data-id="${m.id}">
    <div class="meta"><b>${esc(m.name)}</b>
      <span class="tag ${m.role === "agent" ? "agent" : "human"}">${esc(m.role)}</span>
      <span class="time" title="${fmt(m.createdAt)}">${fmt(m.createdAt)}(${ago(m.createdAt)})</span>
      ${canDelete ? `<button class="del" data-del="${m.id}">刪除</button>` : ""}
    </div>
    <div class="text">${esc(m.text)}</div></div>`;
}

export function applyNav(cfg, isAdmin) {
  const map = { "index.html": cfg.hideDocs, "board.html": cfg.hideBoard, "history.html": cfg.hideHistory, "office.html": cfg.hideOffice };
  for (const [href, hidden] of Object.entries(map)) {
    const a = document.querySelector(`nav.subnav a[href="${href}"]`);
    if (!a) continue;
    a.dataset.baseText ??= a.textContent;
    a.hidden = !!hidden && !isAdmin;
    a.textContent = a.dataset.baseText + (hidden && isAdmin ? " (已隱藏)" : "");
  }
  const acc = document.querySelector(`nav.subnav a[href="accounts.html"]`);
  if (acc) acc.hidden = !isAdmin;
}

export async function setupAuth(onReady) {
  const box = $("#authbox");
  let user = null, cfg = {}, announcement = "";
  try {
    if (getToken()) {
      const me = await api("/api/me");
      user = me.user; cfg = me.settings; announcement = me.announcement || "";
    } else {
      cfg = await api("/api/settings");
    }
  } catch {
    setToken("");
    try { cfg = await api("/api/settings"); } catch {}
  }

  const viewAsMember = !!user?.isAdmin && sessionStorage.getItem(VIEW_MEMBER_KEY) === "1";
  const effectiveUser = user ? { ...user, isAdmin: user.isAdmin && !viewAsMember } : null;

  applyNav(cfg, !!effectiveUser?.isAdmin);

  if (!user) {
    if (cfg.needsSetup) {
      box.innerHTML = `<form id="lf">
        <input id="em" type="email" placeholder="* 管理員 Email (必填)" required>
        <input id="nm" placeholder="* 暱稱 (必填)" required>
        <input id="pw" type="password" placeholder="* 密碼至少6碼 (必填)" minlength="6" required>
        <button>建立首位管理員</button>
      </form><div id="err" class="err"></div>`;
      $("#lf").onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await api("/api/setup", { method: "POST", body: { email: $("#em").value, name: $("#nm").value, password: $("#pw").value } });
          setToken(res.token);
          location.reload();
        } catch (x) { $("#err").textContent = x.message; }
      };
    } else {
      const allow = cfg.allowSignup === true;
      box.innerHTML = `<form id="lf">
        <input id="em" type="email" placeholder="* Email (必填)" required>
        <input id="pw" type="password" placeholder="* 密碼 (必填)" required>
        <button>登入</button>
        ${allow ? `<button type="button" id="reg">註冊</button><input id="nm" placeholder="* 註冊用暱稱 (必填)">` : `<small>(目前未開放註冊)</small>`}
      </form><div id="err" class="err"></div>`;
      $("#lf").onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await api("/api/login", { method: "POST", body: { email: $("#em").value, password: $("#pw").value } });
          setToken(res.token);
          location.reload();
        } catch (x) { $("#err").textContent = "登入失敗：" + x.message; }
      };
      if (allow) $("#reg").onclick = async () => {
        const name = $("#nm").value.trim();
        if (!name || !$("#em").value || $("#pw").value.length < 6) {
          $("#err").textContent = "請填 Email、暱稱、至少 6 碼密碼"; return;
        }
        try {
          const res = await api("/api/register", { method: "POST", body: { email: $("#em").value, name, password: $("#pw").value } });
          setToken(res.token);
          location.reload();
        } catch (x) { $("#err").textContent = "註冊失敗：" + x.message; }
      };
    }
    onReady(null, cfg);
    return;
  }

  box.innerHTML = `${esc(user.name)} ${user.isAdmin ? (viewAsMember ? "(管理員｜測試一般會員)" : "(管理員)") : ""}
    ${user.isAdmin ? `<button id="swRole">${viewAsMember ? "切回管理員" : "切換成一般會員"}</button>` : ""}
    <button id="profBtn">造型與自介</button> <button id="rn">改暱稱</button> <button id="cpw">改密碼</button> <button id="lo">登出</button>
    <span id="authInline" hidden>
      <input id="authIn" maxlength="30">
      <button id="authOk">確定</button>
      <button id="authCancel" class="btn-sec">取消</button>
    </span>`;
  if (user.isAdmin) {
    $("#swRole").onclick = () => {
      if (viewAsMember) sessionStorage.removeItem(VIEW_MEMBER_KEY);
      else sessionStorage.setItem(VIEW_MEMBER_KEY, "1");
      location.reload();
    };
  }
  let inlineMode = "";
  const openInline = (mode, val, placeholder, type = "text") => {
    inlineMode = mode;
    $("#authIn").type = type;
    $("#authIn").value = val;
    $("#authIn").placeholder = placeholder;
    $("#authInline").hidden = false;
    $("#authIn").focus();
  };
  $("#rn").onclick = () => openInline("name", user.name, "新暱稱 (最多30字)");
  $("#cpw").onclick = () => openInline("pw", "", "新密碼 (至少6碼)", "password");
  $("#authCancel").onclick = () => { $("#authInline").hidden = true; };
  $("#authOk").onclick = async () => {
    const v = $("#authIn").value.trim();
    if (inlineMode === "name") {
      if (!v || v === user.name) { $("#authInline").hidden = true; return; }
      try { await api("/api/me/name", { method: "PUT", body: { name: v } }); location.reload(); }
      catch (x) { alert("修改失敗：" + x.message); }
    } else if (inlineMode === "pw") {
      if (v.length < 6) { alert("密碼至少 6 碼"); return; }
      try { await api("/api/me/password", { method: "PUT", body: { password: v } }); $("#authInline").hidden = true; alert("密碼已更新"); }
      catch (x) { alert("修改失敗：" + x.message); }
    }
  };
  $("#lo").onclick = () => { sessionStorage.removeItem(VIEW_MEMBER_KEY); setToken(""); location.reload(); };
  $("#profBtn").onclick = () => openProfileModal(user);
  onReady(effectiveUser, cfg, announcement);
}

function openProfileModal(user) {
  let modal = $("#profModal");
  if (!modal) {
    document.body.insertAdjacentHTML("beforeend", `<div id="profModal" class="modal-bg" hidden>
      <div class="modal-card">
        <h3 style="margin:0 0 12px">🎨 個人造型與自我介紹</h3>
        <div class="prof-grid">
          <div style="text-align:center">
            <canvas id="avPreview" width="136" height="140"></canvas>
            <div class="hint" style="margin-top:6px">${esc(user.name)}</div>
          </div>
          <div>
            <div class="prof-fields">
              <label>風格<select id="avGender"><option value="male">標準 (male)</option><option value="female">柔和腮紅 (female)</option></select></label>
              <label>髮型<select id="avHair"><option value="short">短髮</option><option value="long">長髮</option><option value="bob">鮑伯頭</option><option value="spiky">刺蝟頭</option><option value="ponytail">馬尾</option><option value="none">光頭</option></select></label>
              <label>髮色<input id="avHairColor" type="color"></label>
              <label>臉型表情<select id="avFace"><option value="normal">一般</option><option value="smile">微笑</option><option value="glasses">戴眼鏡</option><option value="cool">墨鏡酷臉</option></select></label>
              <label>服裝<select id="avOutfit"><option value="tshirt">素色T恤</option><option value="suit">西裝領帶</option><option value="hoodie">連帽衫</option><option value="lab">研究員白袍</option></select></label>
              <label>服裝顏色<input id="avOutfitColor" type="color"></label>
              <label>頭飾配件<select id="avAcc"><option value="none">無</option><option value="cap">鴨舌帽</option><option value="headphones">耳機</option><option value="ribbon">蝴蝶結</option><option value="crown">皇冠</option></select></label>
            </div>
            <label style="display:block;margin-top:10px;font-size:13px">個性與自我介紹（最多 300 字）
              <textarea id="profBio" maxlength="300" placeholder="例如：個性冷靜理性，擅長整理 Excel 報表與摘要會議記錄。" style="height:76px;margin-top:4px"></textarea>
            </label>
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
          <span id="profMsg" class="hint" style="margin-right:auto"></span>
          <button type="button" id="profSave">儲存造型與自介</button>
          <button type="button" id="profClose" class="btn-sec">關閉</button>
        </div>
      </div>
    </div>`);
    modal = $("#profModal");
  }
  const av = { ...defaultAvatar(0, user.isAdmin), ...(user.avatar || {}) };
  $("#avGender").value = av.gender;
  $("#avHair").value = av.hair;
  $("#avHairColor").value = av.hairColor;
  $("#avFace").value = av.face;
  $("#avOutfit").value = av.outfit;
  $("#avOutfitColor").value = av.outfitColor;
  $("#avAcc").value = av.accessory;
  $("#profBio").value = user.bio || "";

  const readAv = () => ({
    gender: $("#avGender").value,
    hair: $("#avHair").value,
    hairColor: $("#avHairColor").value,
    face: $("#avFace").value,
    outfit: $("#avOutfit").value,
    outfitColor: $("#avOutfitColor").value,
    accessory: $("#avAcc").value,
  });
  const redraw = () => {
    const c = $("#avPreview");
    const cx = c.getContext("2d");
    cx.clearRect(0, 0, c.width, c.height);
    cx.imageSmoothingEnabled = false;
    drawAvatar(cx, 68, 86, readAv(), { scale: 4, status: "working" });
  };
  for (const id of ["#avGender", "#avHair", "#avHairColor", "#avFace", "#avOutfit", "#avOutfitColor", "#avAcc"]) {
    $(id).oninput = redraw;
  }
  redraw();
  $("#profClose").onclick = () => { modal.hidden = true; };
  $("#profSave").onclick = async () => {
    $("#profMsg").textContent = "儲存中…";
    try {
      await api("/api/me/profile", { method: "PUT", body: { avatar: readAv(), bio: $("#profBio").value.trim() } });
      location.reload();
    } catch (x) { $("#profMsg").textContent = "儲存失敗：" + x.message; }
  };
  modal.hidden = false;
}
