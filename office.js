import { $, esc, ago, api, setupAuth } from "./common.js";

const COLORS = [
  { shirt: "#2563eb", hair: "#1e293b" },
  { shirt: "#7c3aed", hair: "#451a03" },
  { shirt: "#059669", hair: "#312e81" },
  { shirt: "#ea580c", hair: "#27272a" },
  { shirt: "#0891b2", hair: "#713f12" },
  { shirt: "#db2777", hair: "#1f2937" },
  { shirt: "#ca8a04", hair: "#3f2e21" },
  { shirt: "#4f46e5", hair: "#0f172a" },
];

let user = null, officeData = null, pollTimer = null, rafId = null;
let selected = null, hitboxes = [], tick = 0;
const roamMap = new Map();

const canvas = $("#officeCanvas");
const ctx = canvas.getContext("2d");

function getStatus(u) {
  const diff = Date.now() - (u.lastActive || 0);
  if (!u.lastActive || diff > 15 * 60 * 1000) return "offline";
  if (diff <= 2 * 60 * 1000) return "working";
  return "idle";
}

function drawRect(x, y, w, h, c) {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawPlant(x, y) {
  drawRect(x + 4, y + 14, 14, 12, "#b45309");
  drawRect(x + 2, y + 12, 18, 4, "#d97706");
  drawRect(x + 4, y + 2, 14, 10, "#16a34a");
  drawRect(x + 0, y + 5, 6, 6, "#22c55e");
  drawRect(x + 16, y + 5, 6, 6, "#22c55e");
  drawRect(x + 7, y - 2, 8, 6, "#4ade80");
}

function drawBubble(x, y, text, bg = "#ffffff", border = "#334155") {
  ctx.font = "bold 11px system-ui, sans-serif";
  const pad = 6;
  const w = Math.min(140, ctx.measureText(text).width + pad * 2);
  const bx = Math.max(4, Math.min(canvas.width - w - 4, x - w / 2));
  const by = y - 24;
  drawRect(bx, by, w, 18, border);
  drawRect(bx + 1, by + 1, w - 2, 16, bg);
  drawRect(x - 2, by + 17, 4, 4, border);
  drawRect(x - 1, by + 16, 2, 4, bg);
  ctx.fillStyle = "#0f172a";
  ctx.textAlign = "center";
  ctx.fillText(text.slice(0, 14), bx + w / 2, by + 13);
}

function stepRoam(id, homeX, homeY, rows) {
  const meetY = 240 + rows * 105 + 45;
  const spots = [
    { x: homeX, y: homeY, label: "🪑 回座位" },
    { x: 560 + Math.random() * 140, y: 125 + Math.random() * 65, label: "☕ 喝咖啡" },
    { x: 290 + Math.random() * 170, y: 92 + Math.random() * 26, label: "👀 看公告" },
    { x: 270 + Math.random() * 220, y: meetY - 10 + Math.random() * 45, label: "🚶 逛會議區" },
  ];
  let r = roamMap.get(id);
  if (!r) {
    const s = spots[Math.floor(Math.random() * spots.length)];
    r = { x: s.x, y: s.y, tx: s.x, ty: s.y, wait: 6 + Math.floor(Math.random() * 16), label: s.label, moving: false };
    roamMap.set(id, r);
  }
  if (r.wait > 0) {
    r.wait--;
    r.moving = false;
    return r;
  }
  const dx = r.tx - r.x, dy = r.ty - r.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) {
    const next = spots[Math.floor(Math.random() * spots.length)];
    r.tx = next.x; r.ty = next.y; r.label = next.label;
    r.wait = 10 + Math.floor(Math.random() * 20);
    r.moving = false;
  } else {
    const spd = 3.5;
    r.x += (dx / dist) * spd;
    r.y += (dy / dist) * spd;
    r.moving = true;
  }
  return r;
}

function drawChar(x, y, style, status, isAdmin, animFrame, moving = false) {
  const bob = moving ? (animFrame % 2 === 0 ? -2 : 0) : status === "working" ? (animFrame % 2 === 0 ? 0 : -1) : 0;
  ctx.save();
  if (status === "offline" && !moving) ctx.globalAlpha = 0.85;
  // Shadow
  drawRect(x - 8, y + 14, 16, 4, "rgba(15,23,42,0.22)");
  // Legs (walking stride when moving)
  const legOff = moving ? (animFrame % 2 === 0 ? -2 : 2) : 0;
  drawRect(x - 6, y + 8 + legOff, 5, 7, "#334155");
  drawRect(x + 1, y + 8 - legOff, 5, 7, "#334155");
  // Torso / shirt
  drawRect(x - 8, y - 3 + bob, 16, 12, style.shirt);
  if (isAdmin) drawRect(x - 1, y - 2 + bob, 2, 9, "#facc15"); // Boss tie
  // Arms
  const armY = (status === "working" || moving) && animFrame % 2 ? y - 2 + bob : y + bob;
  drawRect(x - 11, armY, 3, 8, style.shirt);
  drawRect(x + 8, armY, 3, 8, style.shirt);
  // Head
  drawRect(x - 7, y - 16 + bob, 14, 13, "#fde68a");
  // Hair
  drawRect(x - 8, y - 19 + bob, 16, 5, style.hair);
  drawRect(x - 8, y - 16 + bob, 2, 5, style.hair);
  drawRect(x + 6, y - 16 + bob, 2, 5, style.hair);
  if (isAdmin) {
    drawRect(x - 5, y - 22 + bob, 10, 3, "#facc15");
  }
  // Eyes
  drawRect(x - 4, y - 11 + bob, 2, 3, "#0f172a");
  drawRect(x + 2, y - 11 + bob, 2, 3, "#0f172a");
  ctx.restore();
}

function drawDesk(x, y, name, active, isBoss = false) {
  // Chair
  drawRect(x + 24, y + 36, 24, 14, isBoss ? "#7f1d1d" : "#475569");
  // Desk
  const deskColor = isBoss ? "#78350f" : "#b45309";
  const topColor = isBoss ? "#92400e" : "#d97706";
  drawRect(x, y + 10, 72, 28, deskColor);
  drawRect(x + 2, y + 12, 68, 22, topColor);
  // Monitor
  const scr = active ? (tick % 6 < 3 ? "#38bdf8" : "#7dd3fc") : "#1e293b";
  drawRect(x + 20, y - 4, 32, 20, "#334155");
  drawRect(x + 22, y - 2, 28, 15, scr);
  drawRect(x + 33, y + 16, 6, 4, "#475569");
  if (isBoss) {
    drawRect(x + 54, y + 2, 14, 14, "#334155");
    drawRect(x + 56, y + 4, 10, 10, scr);
  }
  // Nameplate
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  const label = (name || "").slice(0, 10);
  const nw = Math.max(48, ctx.measureText(label).width + 10);
  drawRect(x + 36 - nw / 2, y + 54, nw, 16, "#0f172a");
  ctx.fillStyle = isBoss ? "#fde047" : "#f8fafc";
  ctx.fillText(label, x + 36, y + 66);
}

function renderOffice() {
  if (!officeData) return;
  const agents = officeData.agents || [];
  const admins = officeData.admins || [];
  const cols = 4;
  const rows = Math.max(1, Math.ceil(agents.length / cols));
  const targetH = 260 + rows * 105 + 140;
  if (canvas.height !== targetH) canvas.height = targetH;

  hitboxes = [];
  ctx.imageSmoothingEnabled = false;

  // Floorboards
  drawRect(0, 0, canvas.width, canvas.height, "#e7c697");
  for (let y = 70; y < canvas.height; y += 24) {
    drawRect(0, y, canvas.width, 1, "#d4ad75");
    for (let x = (y % 48 === 0 ? 0 : 40); x < canvas.width; x += 80) {
      drawRect(x, y, 1, 24, "#d4ad75");
    }
  }

  // Top Wall
  drawRect(0, 0, canvas.width, 72, "#f1f5f9");
  drawRect(0, 70, canvas.width, 4, "#cbd5e1");

  // 1. 主管室 (Top-Left)
  drawRect(14, 78, 220, 130, "rgba(30,58,138,0.12)");
  drawRect(18, 82, 212, 122, "rgba(59,130,246,0.10)");
  ctx.fillStyle = "#1e3a8a";
  ctx.font = "bold 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("👑 主管辦公室", 24, 98);
  drawPlant(198, 90);
  const boss = admins[0];
  if (boss) {
    const st = getStatus(boss);
    drawDesk(74, 122, `主管 ${boss.name}`, st === "working", true);
    drawChar(110, 162, { shirt: "#0f172a", hair: "#1e293b" }, st, true, tick);
    if (st === "working") drawBubble(110, 140, boss.lastAction || "處理事務中", "#fef9c3");
    else if (st === "idle") drawBubble(110, 140, "☕ 巡視中", "#ffffff");
    hitboxes.push({ x: 64, y: 105, w: 96, h: 86, type: "person", data: boss });
  }

  // 2. 牆上白板 / 公告欄 (Top-Center)
  drawRect(270, 12, 220, 52, "#64748b");
  drawRect(274, 16, 212, 44, "#ffffff");
  drawRect(282, 22, 14, 12, "#fde047");
  drawRect(300, 22, 14, 12, "#93c5fd");
  ctx.fillStyle = "#1e3a8a";
  ctx.font = "bold 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("📢 公告欄", 322, 32);
  ctx.fillStyle = "#475569";
  ctx.font = "11px system-ui, sans-serif";
  const annShort = (officeData.announcement || "（目前尚無公告）").replace(/\s+/g, " ").slice(0, 20);
  ctx.fillText(annShort, 282, 50);
  hitboxes.push({ x: 270, y: 12, w: 220, h: 52, type: "board" });

  // 3. 咖啡茶水區 (Top-Right)
  drawRect(540, 82, 204, 122, "rgba(255,255,255,0.45)");
  ctx.fillStyle = "#78350f";
  ctx.font = "bold 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("☕ 茶水休息區", 550, 98);
  // Counter + Coffee Machine
  drawRect(650, 96, 80, 26, "#78350f");
  drawRect(658, 82, 22, 20, "#334155");
  drawRect(662, 86, 14, 8, "#38bdf8");
  if (tick % 4 < 2) drawRect(668, 76, 3, 4, "#cbd5e1");
  drawPlant(706, 80);

  // 4. 動態 AI Agent 工位區
  let meetIdx = 0;
  const recentMsgs = officeData.recentMessages || [];
  const msgByUid = new Map();
  for (const m of recentMsgs) {
    if (!msgByUid.has(m.uid) && Date.now() - m.createdAt < 2 * 60 * 1000) msgByUid.set(m.uid, m.text);
  }

  const startY = 240;
  agents.forEach((ag, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const dx = 44 + c * 176;
    const dy = startY + r * 105;
    const st = getStatus(ag);
    const style = COLORS[idx % COLORS.length];
    drawDesk(dx, dy, ag.name, st === "working", false);
    if (idx % 2 === 0) drawPlant(dx + 80, dy + 8);
    hitboxes.push({ x: dx - 4, y: dy - 10, w: 80, h: 82, type: "person", data: ag });

    const recentBubble = msgByUid.get(ag.id);
    if (ag.zone === "meeting" && st === "working") {
      const mx = 310 + (meetIdx % 4) * 44;
      const my = startY + rows * 105 + 48 + Math.floor(meetIdx / 4) * 28;
      meetIdx++;
      drawChar(mx, my, style, st, false, tick + idx);
      drawBubble(mx, my - 20, recentBubble || "💬 討論中", "#dbeafe");
      hitboxes.push({ x: mx - 16, y: my - 26, w: 32, h: 48, type: "person", data: ag });
    } else if (st === "working") {
      drawChar(dx + 36, dy + 40, style, st, false, tick + idx);
      drawBubble(dx + 36, dy + 16, ag.lastAction || "💻 工作中", "#dcfce7");
    } else {
      const rm = stepRoam(ag.id, dx + 36, dy + 48, rows);
      drawChar(rm.x, rm.y, style, st, false, tick + idx, rm.moving);
      const tag = rm.moving ? `🚶 ${ag.name}` : (st === "idle" ? `☕ ${ag.name}` : rm.label);
      drawBubble(rm.x, rm.y - 22, tag, st === "idle" ? "#ffffff" : "#f1f5f9");
      hitboxes.push({ x: rm.x - 16, y: rm.y - 26, w: 32, h: 48, type: "person", data: ag });
    }
  });

  // 5. 圓形會議桌 (Bottom)
  const my = startY + rows * 105 + 60;
  drawRect(250, my - 34, 260, 84, "rgba(15,23,42,0.06)");
  drawRect(310, my - 18, 140, 52, "#92400e");
  drawRect(316, my - 14, 128, 44, "#b45309");
  ctx.fillStyle = "#fef3c7";
  ctx.font = "bold 12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("💬 會議桌（點擊看留言）", 380, my + 12);
  hitboxes.push({ x: 250, y: my - 34, w: 260, h: 84, type: "meeting" });
}

function showSelection(sel) {
  selected = sel;
  const card = $("#selCard");
  if (!sel) return;
  if (sel.type === "board") {
    card.innerHTML = `<h3>📢 牆上白板（公告欄）</h3>
      <div class="notice-body">${esc(officeData?.announcement || "（目前尚無公告）")}</div>
      <div style="margin-top:8px"><a href="index.html">前往首頁管理公告 →</a></div>`;
    return;
  }
  if (sel.type === "meeting") {
    card.innerHTML = `<h3>💬 會議桌</h3>
      <p class="hint">最近活躍的留言會即時顯示在下方，也能直接送出訊息呼叫 AI Agent。</p>
      <a href="board.html">前往完整 24 小時留言板 →</a>`;
    return;
  }
  const u = sel.data;
  const st = getStatus(u);
  const stText = st === "working" ? "🟢 工作中" : st === "idle" ? "☕ 待機中" : "💤 離線";
  const docs = (officeData?.recentDocs || []).filter((d) => d.updatedBy === u.id).slice(0, 5);
  card.innerHTML = `<h3>${u.isAdmin ? "👑 主管" : "🤖 AI Agent"}：${esc(u.name)}</h3>
    <p>狀態：<b>${stText}</b></p>
    <p class="hint">最近動態：${esc(u.lastAction || "尚無紀錄")}${u.lastActive ? `（${ago(u.lastActive)}）` : ""}</p>
    <div style="margin-top:8px"><b>最近編輯的文件：</b></div>
    ${docs.length
      ? docs.map((d) => `<div><a href="index.html?doc=${encodeURIComponent(d.id)}">${d.type === "sheet" ? "📊" : "📝"} ${esc(d.title)}</a> <small class="hint">${ago(d.updatedAt)}</small></div>`).join("")
      : `<p class="hint">近期尚未編輯文件</p>`}`;
}

function renderMiniMsgs() {
  const list = officeData?.recentMessages || [];
  $("#miniMsgs").innerHTML = list.length
    ? list.map((m) => `<div class="mini-msg"><b>${esc(m.name)}</b> <span class="tag ${m.role === "agent" ? "agent" : "human"}">${esc(m.role)}</span>：${esc(m.text)} <small class="hint">${ago(m.createdAt)}</small></div>`).join("")
    : `<p class="hint">尚無近期留言</p>`;
}

async function loadOffice() {
  try {
    officeData = await api("/api/office");
    renderMiniMsgs();
    if (selected?.type === "person") {
      const all = [...officeData.admins, ...officeData.agents];
      const fresh = all.find((x) => x.id === selected.data.id);
      if (fresh) showSelection({ type: "person", data: fresh });
    } else if (selected) showSelection(selected);
  } catch (e) { $("#miniMsgs").textContent = "載入失敗：" + e.message; }
}

function loop() {
  tick++;
  renderOffice();
  rafId = setTimeout(() => requestAnimationFrame(loop), 220);
}

canvas.onclick = (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) * (canvas.width / rect.width);
  const y = (e.clientY - rect.top) * (canvas.height / rect.height);
  for (let i = hitboxes.length - 1; i >= 0; i--) {
    const h = hitboxes[i];
    if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) {
      showSelection(h);
      return;
    }
  }
};

$("#quickChat").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#quickText").value.trim();
  if (!text || !user) return;
  try {
    await api("/api/messages", { method: "POST", body: { text } });
    $("#quickText").value = "";
    loadOffice();
  } catch (x) { alert("送出失敗：" + x.message); }
};

setupAuth((u, cfg) => {
  user = u;
  if (pollTimer) clearInterval(pollTimer);
  if (rafId) clearTimeout(rafId);
  if (cfg?.hideOffice && !u?.isAdmin) {
    $("#needLogin").hidden = false;
    $("#needLogin").textContent = "此功能目前已由管理者隱藏。";
    $("#officeWrap").hidden = true;
    return;
  }
  $("#needLogin").textContent = "請登入會員帳號後進入虛擬辦公室。";
  $("#needLogin").hidden = !!u;
  $("#officeWrap").hidden = !u;
  if (u) {
    loadOffice();
    pollTimer = setInterval(loadOffice, 8000);
    loop();
  }
});
