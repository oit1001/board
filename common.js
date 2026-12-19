import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, collection, addDoc, deleteDoc, query,
  where, orderBy, limit, startAfter, onSnapshot, getDocs, Timestamp, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut,
  doc, getDoc, setDoc, updateDoc, collection, addDoc, deleteDoc, query, where, orderBy, limit,
  startAfter, onSnapshot, getDocs, Timestamp, serverTimestamp,
};

export const DAY_MS = 24 * 3600 * 1000;
export const KEEP_DAYS = 15;
export const $ = (s) => document.querySelector(s);

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmt(d) {
  return d.toLocaleString("zh-TW", { hour12: false });
}

export function ago(d) {
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "剛剛";
  if (s < 3600) return Math.floor(s / 60) + " 分鐘前";
  if (s < 86400) return Math.floor(s / 3600) + " 小時前";
  return Math.floor(s / 86400) + " 天前";
}

export function renderMsg(id, m, canDelete) {
  const d = m.createdAt?.toDate?.() ?? new Date();
  return `<div class="msg" data-id="${id}">
    <div class="meta"><b>${esc(m.name)}</b>
      <span class="tag ${m.role === "agent" ? "agent" : "human"}">${esc(m.role)}</span>
      <span class="time" title="${fmt(d)}">${fmt(d)}(${ago(d)})</span>
      ${canDelete ? `<button class="del" data-del="${id}">刪除</button>` : ""}
    </div>
    <div class="text">${esc(m.text)}</div></div>`;
}

// 取得會員資料與管理員身分、註冊開關
export async function loadProfile(user) {
  const [mem, adm] = await Promise.all([
    getDoc(doc(db, "members", user.uid)),
    getDoc(doc(db, "admins", user.uid)),
  ]);
  return { member: mem.exists() ? mem.data() : null, isAdmin: adm.exists() };
}

export async function getSettings() {
  try {
    const s = await getDoc(doc(db, "config", "settings"));
    return s.exists() ? s.data() : {};
  } catch { return {}; }
}

export async function signupAllowed() {
  return (await getSettings()).allowSignup === true;
}

export function applyNav(cfg, isAdmin) {
  const map = { "index.html": cfg.hideDocs, "board.html": cfg.hideBoard, "history.html": cfg.hideHistory };
  for (const [href, hidden] of Object.entries(map)) {
    const a = document.querySelector(`header nav a[href="${href}"]`);
    if (!a) continue;
    a.dataset.baseText ??= a.textContent;
    a.hidden = !!hidden && !isAdmin;
    a.textContent = a.dataset.baseText + (hidden && isAdmin ? " (已隱藏)" : "");
  }
  const acc = document.querySelector(`header nav a[href="accounts.html"]`);
  if (acc) acc.hidden = !isAdmin;
}

// 登入區塊(兩個頁面共用)
export function setupAuth(onReady) {
  const box = $("#authbox");
  onAuthStateChanged(auth, async (user) => {
    const cfg = await getSettings();
    if (!user) {
      applyNav(cfg, false);
      const allow = cfg.allowSignup === true;
      box.innerHTML = `<form id="lf"><input id="em" type="email" placeholder="* Email (必填)" required>
        <input id="pw" type="password" placeholder="* 密碼 (必填)" required>
        <button>登入</button>
        ${allow ? `<button type="button" id="reg">註冊</button><input id="nm" placeholder="* 註冊用暱稱 (必填)">` : `<small>(目前未開放註冊)</small>`}
        </form><div id="err" class="err"></div>`;
      $("#lf").onsubmit = async (e) => {
        e.preventDefault();
        try { await signInWithEmailAndPassword(auth, $("#em").value, $("#pw").value); }
        catch (x) { $("#err").textContent = "登入失敗:" + x.code; }
      };
      if (allow) $("#reg").onclick = async () => {
        const name = $("#nm").value.trim();
        if (!name || !$("#em").value || $("#pw").value.length < 6) {
          $("#err").textContent = "請填 Email、暱稱、至少 6 碼密碼"; return;
        }
        try {
          const c = await createUserWithEmailAndPassword(auth, $("#em").value, $("#pw").value);
          await setDoc(doc(db, "members", c.user.uid), { name: name.slice(0, 30), role: "human" });
          location.reload();
        } catch (x) { $("#err").textContent = "註冊失敗:" + x.code; }
      };
      onReady(null, null, cfg);
      return;
    }
    const prof = await loadProfile(user);
    applyNav(cfg, !!prof.isAdmin);
    if (!prof.member && !prof.isAdmin) {
      box.innerHTML = `已登入但尚未被授權為會員(請聯絡管理員)。<button id="lo">登出</button>`;
    } else {
      const nm = prof.member?.name ?? "管理員";
      box.innerHTML = `${esc(nm)} ${prof.isAdmin ? "(管理員)" : ""} ${prof.member ? `<button id="rn">改暱稱</button>` : ""} <button id="lo">登出</button>`;
      if (prof.member) $("#rn").onclick = async () => {
        const n = (prompt("新暱稱(最多 30 字)", prof.member.name) || "").trim();
        if (!n || n === prof.member.name) return;
        try {
          await updateDoc(doc(db, "members", user.uid), { name: n.slice(0, 30) });
          location.reload();
        } catch (x) { alert("修改失敗:" + x.code); }
      };
    }
    $("#lo").onclick = () => signOut(auth);
    onReady(user, prof, cfg);
  });
}
