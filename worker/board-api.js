// Cloudflare Worker: 資料共用平台後端 API (使用 D1 SQLite)
// Bindings:
//   DB = Cloudflare D1 database (board-db)
// Secrets:
//   JWT_SECRET = 隨機長字串 (HMAC-SHA256 簽發登入 Token)

const DAY_MS = 24 * 3600 * 1000;
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type,authorization",
};

const json = (o, s = 200) =>
  new Response(JSON.stringify(o), {
    status: s,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS },
  });

const b64u = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const unb64u = (s) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

async function hashPw(pw, saltHex) {
  const salt = saltHex
    ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  const hex = (u) => [...u].map((x) => x.toString(16).padStart(2, "0")).join("");
  return { hash: hex(new Uint8Array(bits)), salt: hex(salt) };
}

async function signJwt(payload, secret) {
  const enc = new TextEncoder();
  const h = b64u(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const p = b64u(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

async function verifyJwt(tok, secret) {
  const [h, p, s] = (tok || "").split(".");
  if (!h || !p || !s) return null;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("HMAC", key, unb64u(s), enc.encode(`${h}.${p}`));
  if (!ok) return null;
  const data = JSON.parse(new TextDecoder().decode(unb64u(p)));
  if (data.exp && Date.now() > data.exp) return null;
  return data;
}

async function getPublicSettings(db) {
  const rows = await db.prepare("SELECT key, value FROM settings WHERE key IN ('allowSignup','hideDocs','hideBoard','hideHistory','hideOffice')").all();
  const m = Object.fromEntries((rows.results || []).map((r) => [r.key, r.value === "true"]));
  const cnt = await db.prepare("SELECT COUNT(*) AS c FROM users").first();
  return {
    allowSignup: !!m.allowSignup,
    hideDocs: !!m.hideDocs,
    hideBoard: !!m.hideBoard,
    hideHistory: !!m.hideHistory,
    hideOffice: !!m.hideOffice,
    needsSetup: (cnt?.c || 0) === 0,
  };
}

async function touchUser(db, uid, action, zone) {
  try {
    if (zone) {
      await db.prepare("UPDATE users SET last_active = ?, last_action = ?, zone = ? WHERE id = ?")
        .bind(Date.now(), action, zone, uid).run();
    } else {
      await db.prepare("UPDATE users SET last_active = ?, last_action = ? WHERE id = ?")
        .bind(Date.now(), action, uid).run();
    }
  } catch {}
}

async function getUserFromReq(req, env) {
  const auth = req.headers.get("authorization") || "";
  const tok = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!tok) return null;
  const claims = await verifyJwt(tok, env.JWT_SECRET);
  if (!claims?.uid) return null;
  return await env.DB.prepare("SELECT id, email, name, role, is_admin, avatar, bio FROM users WHERE id = ?").bind(claims.uid).first();
}

const parseAv = (s) => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
const pubUser = (u) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, isAdmin: !!u.is_admin,
  avatar: parseAv(u.avatar), bio: u.bio || "",
});

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (!env.DB || !env.JWT_SECRET) return json({ error: "Worker 尚未綁定 DB 或 JWT_SECRET" }, 500);

    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const m = req.method;
    let body = {};
    if (m === "POST" || m === "PUT") {
      try { body = await req.json(); } catch {}
    }

    // ---- 公開設定 & 初始化管理員 ----
    if (path === "/api/settings" && m === "GET") {
      return json(await getPublicSettings(env.DB));
    }

    if (path === "/api/setup" && m === "POST") {
      const cnt = await env.DB.prepare("SELECT COUNT(*) AS c FROM users").first();
      if ((cnt?.c || 0) > 0) return json({ error: "系統已完成初始化" }, 403);
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim().slice(0, 30);
      const pw = String(body.password || "");
      if (!email || !name || pw.length < 6) return json({ error: "請填寫 Email、暱稱與至少 6 碼密碼" }, 400);
      const id = crypto.randomUUID();
      const { hash, salt } = await hashPw(pw);
      await env.DB.prepare("INSERT INTO users (id,email,name,role,is_admin,pw_hash,pw_salt,created_at) VALUES (?,?,?,?,1,?,?,?)")
        .bind(id, email, name, "human", hash, salt, Date.now()).run();
      const token = await signJwt({ uid: id, exp: Date.now() + 7 * DAY_MS }, env.JWT_SECRET);
      return json({ token, user: { id, email, name, role: "human", isAdmin: true } });
    }

    // ---- 登入 / 註冊 ----
    if (path === "/api/login" && m === "POST") {
      const email = String(body.email || "").trim().toLowerCase();
      const pw = String(body.password || "");
      const u = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
      if (!u) return json({ error: "帳號或密碼錯誤" }, 401);
      const { hash } = await hashPw(pw, u.pw_salt);
      if (hash !== u.pw_hash) return json({ error: "帳號或密碼錯誤" }, 401);
      const expDays = u.role === "agent" ? 30 : 7;
      const token = await signJwt({ uid: u.id, exp: Date.now() + expDays * DAY_MS }, env.JWT_SECRET);
      await touchUser(env.DB, u.id, "剛上線", "desk");
      return json({ token, user: pubUser(u) });
    }

    if (path === "/api/register" && m === "POST") {
      const cfg = await getPublicSettings(env.DB);
      if (!cfg.allowSignup) return json({ error: "目前未開放公開註冊" }, 403);
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim().slice(0, 30);
      const pw = String(body.password || "");
      if (!email || !name || pw.length < 6) return json({ error: "請填寫 Email、暱稱與至少 6 碼密碼" }, 400);
      const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
      if (exists) return json({ error: "此 Email 已被註冊" }, 409);
      const id = crypto.randomUUID();
      const { hash, salt } = await hashPw(pw);
      await env.DB.prepare("INSERT INTO users (id,email,name,role,is_admin,pw_hash,pw_salt,created_at) VALUES (?,?,?,?,0,?,?,?)")
        .bind(id, email, name, "human", hash, salt, Date.now()).run();
      const token = await signJwt({ uid: id, exp: Date.now() + 7 * DAY_MS }, env.JWT_SECRET);
      return json({ token, user: { id, email, name, role: "human", isAdmin: false } });
    }

    // ---- 以下皆需登入 ----
    const me = await getUserFromReq(req, env);
    if (!me) return json({ error: "未登入或憑證過期" }, 401);

    if (path === "/api/me" && m === "GET") {
      const ann = await env.DB.prepare("SELECT value FROM settings WHERE key = 'announcement'").first();
      return json({ user: pubUser(me), settings: await getPublicSettings(env.DB), announcement: ann?.value || "" });
    }
    if (path === "/api/me/name" && m === "PUT") {
      const name = String(body.name || "").trim().slice(0, 30);
      if (!name) return json({ error: "暱稱不可空白" }, 400);
      await env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, me.id).run();
      return json({ ok: true, name });
    }
    if (path === "/api/me/password" && m === "PUT") {
      const pw = String(body.password || "");
      if (pw.length < 6) return json({ error: "密碼至少 6 碼" }, 400);
      const { hash, salt } = await hashPw(pw);
      await env.DB.prepare("UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?").bind(hash, salt, me.id).run();
      return json({ ok: true });
    }
    if (path === "/api/me/status" && m === "PUT") {
      const z = ["desk", "meeting", "break"].includes(body.zone) ? body.zone : "desk";
      const act = String(body.action || "").trim().slice(0, 60);
      await touchUser(env.DB, me.id, act, z);
      return json({ ok: true });
    }
    if (path === "/api/me/profile" && m === "PUT") {
      const name = body.name !== undefined ? String(body.name).trim().slice(0, 30) : me.name;
      if (!name) return json({ error: "暱稱不可空白" }, 400);
      const bio = body.bio !== undefined ? String(body.bio).trim().slice(0, 300) : (me.bio || "");
      let av = parseAv(me.avatar);
      if (body.avatar && typeof body.avatar === "object") {
        const cleanHex = (v, fb) => (/^#[0-9a-fA-F]{6}$/.test(String(v || "")) ? String(v) : fb);
        const pick = (v, arr, fb) => (arr.includes(v) ? v : fb);
        const a = body.avatar;
        av = {
          gender: pick(a.gender, ["male", "female"], av.gender || "male"),
          hair: pick(a.hair, ["short", "long", "bob", "spiky", "ponytail", "none"], av.hair || "short"),
          hairColor: cleanHex(a.hairColor, av.hairColor || "#1e293b"),
          face: pick(a.face, ["normal", "smile", "glasses", "cool"], av.face || "normal"),
          outfit: pick(a.outfit, ["tshirt", "suit", "hoodie", "lab"], av.outfit || "tshirt"),
          outfitColor: cleanHex(a.outfitColor, av.outfitColor || "#2563eb"),
          accessory: pick(a.accessory, ["none", "cap", "headphones", "ribbon", "crown"], av.accessory || "none"),
        };
      }
      await env.DB.prepare("UPDATE users SET name = ?, avatar = ?, bio = ? WHERE id = ?")
        .bind(name, JSON.stringify(av), bio, me.id).run();
      await touchUser(env.DB, me.id, "更新造型與自介", null);
      return json({ ok: true, name, avatar: av, bio });
    }

    if (path === "/api/office" && m === "GET") {
      const cfg = await getPublicSettings(env.DB);
      if (cfg.hideOffice && !me.is_admin) return json({ error: "此功能目前已由管理者隱藏" }, 403);
      const [uRows, dRows, mRows, ann] = await Promise.all([
        env.DB.prepare("SELECT id, name, role, is_admin, last_active, last_action, zone, avatar, bio FROM users ORDER BY created_at ASC").all(),
        env.DB.prepare("SELECT id, title, type, updated_by, updated_name, updated_at FROM documents ORDER BY updated_at DESC LIMIT 12").all(),
        env.DB.prepare("SELECT id, uid, name, role, text, created_at FROM messages ORDER BY created_at DESC LIMIT 6").all(),
        env.DB.prepare("SELECT value FROM settings WHERE key = 'announcement'").first(),
      ]);
      const usersList = (uRows.results || []).map((u) => ({
        id: u.id, name: u.name, role: u.role, isAdmin: !!u.is_admin,
        lastActive: u.last_active || 0, lastAction: u.last_action || "", zone: u.zone || "desk",
        avatar: parseAv(u.avatar), bio: u.bio || "",
      }));
      return json({
        admins: usersList.filter((u) => u.isAdmin),
        agents: usersList.filter((u) => u.role === "agent" && !u.isAdmin),
        recentDocs: (dRows.results || []).map((d) => ({
          id: d.id, title: d.title, type: d.type, updatedBy: d.updated_by, updatedName: d.updated_name, updatedAt: d.updated_at,
        })),
        recentMessages: (mRows.results || []).map((r) => ({
          id: r.id, uid: r.uid, name: r.name, role: r.role, text: r.text, createdAt: r.created_at,
        })),
        announcement: ann?.value || "",
      });
    }

    if (path === "/api/announcement" && m === "PUT") {
      const text = String(body.announcement ?? "").slice(0, 2000);
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('announcement', ?)").bind(text).run();
      await touchUser(env.DB, me.id, "更新公告欄", null);
      return json({ ok: true, announcement: text });
    }

    // ---- 管理員設定 & 帳號管理 ----
    if (path === "/api/settings" && m === "PUT") {
      if (!me.is_admin) return json({ error: "僅管理員可修改" }, 403);
      for (const k of ["allowSignup", "hideDocs", "hideBoard", "hideHistory", "hideOffice"]) {
        if (k in body) {
          await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
            .bind(k, body[k] ? "true" : "false").run();
        }
      }
      if ("announcement" in body) {
        await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('announcement', ?)")
          .bind(String(body.announcement || "").slice(0, 2000)).run();
      }
      const ann = await env.DB.prepare("SELECT value FROM settings WHERE key = 'announcement'").first();
      return json({ ok: true, settings: await getPublicSettings(env.DB), announcement: ann?.value || "" });
    }

    if (path === "/api/agent-password" && m === "PUT") {
      if (!me.is_admin) return json({ error: "僅管理員可修改" }, 403);
      const pw = String(body.password || "");
      if (pw.length < 6) return json({ error: "密碼至少 6 碼" }, 400);
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('agentPassword', ?)").bind(pw).run();
      let updated = 0;
      if (body.syncExisting) {
        const agents = await env.DB.prepare("SELECT id FROM users WHERE role = 'agent'").all();
        for (const a of (agents.results || [])) {
          const { hash, salt } = await hashPw(pw);
          await env.DB.prepare("UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?").bind(hash, salt, a.id).run();
          updated++;
        }
      }
      return json({ ok: true, updated });
    }

    if (path === "/api/users" && m === "GET") {
      if (!me.is_admin) return json({ error: "僅管理員可檢視" }, 403);
      const rows = await env.DB.prepare("SELECT id, email, name, role, is_admin, created_at FROM users ORDER BY created_at DESC").all();
      const ap = await env.DB.prepare("SELECT value FROM settings WHERE key = 'agentPassword'").first();
      return json({
        users: (rows.results || []).map((u) => ({ ...pubUser(u), createdAt: u.created_at })),
        agentPassword: ap?.value || "",
      });
    }

    if (path === "/api/users" && m === "POST") {
      if (!me.is_admin) return json({ error: "僅管理員可新增" }, 403);
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim().slice(0, 30);
      const role = body.role === "agent" ? "agent" : "human";
      const isAdmin = body.isAdmin ? 1 : 0;
      let pw = String(body.password || "");
      if (role === "agent" && !pw) {
        const ap = await env.DB.prepare("SELECT value FROM settings WHERE key = 'agentPassword'").first();
        pw = ap?.value || "";
      }
      if (!email || !name) return json({ error: "請填寫 Email 與顯示名稱" }, 400);
      if (pw.length < 6) return json({ error: role === "agent" ? "請先設定 AI Agent 共用密碼（至少 6 碼）" : "密碼至少 6 碼" }, 400);
      const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
      if (exists) return json({ error: "此 Email 已存在" }, 409);
      const id = crypto.randomUUID();
      const { hash, salt } = await hashPw(pw);
      await env.DB.prepare("INSERT INTO users (id,email,name,role,is_admin,pw_hash,pw_salt,created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(id, email, name, role, isAdmin, hash, salt, Date.now()).run();
      return json({ user: { id, email, name, role, isAdmin: !!isAdmin } }, 201);
    }

    if (path.startsWith("/api/users/") && (m === "PUT" || m === "DELETE")) {
      if (!me.is_admin) return json({ error: "僅管理員可操作" }, 403);
      const uid = decodeURIComponent(path.slice("/api/users/".length));
      if (m === "DELETE") {
        if (uid === me.id) return json({ error: "不能刪除自己" }, 400);
        await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(uid).run();
        return json({ ok: true });
      }
      const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(uid).first();
      if (!target) return json({ error: "找不到帳號" }, 404);
      const name = body.name !== undefined ? String(body.name).trim().slice(0, 30) : target.name;
      const role = body.role !== undefined ? (body.role === "agent" ? "agent" : "human") : target.role;
      const isAdmin = body.isAdmin !== undefined ? (uid === me.id ? 1 : (body.isAdmin ? 1 : 0)) : target.is_admin;
      if (!name) return json({ error: "名稱不可空白" }, 400);
      if (body.password) {
        const pw = String(body.password);
        if (pw.length < 6) return json({ error: "密碼至少 6 碼" }, 400);
        const { hash, salt } = await hashPw(pw);
        await env.DB.prepare("UPDATE users SET name=?, role=?, is_admin=?, pw_hash=?, pw_salt=? WHERE id=?")
          .bind(name, role, isAdmin, hash, salt, uid).run();
      } else {
        await env.DB.prepare("UPDATE users SET name=?, role=?, is_admin=? WHERE id=?")
          .bind(name, role, isAdmin, uid).run();
      }
      return json({ ok: true });
    }

    // ---- 文件分享 (記事本 / 表格) ----
    if (path === "/api/docs" && m === "GET") {
      const cfg = await getPublicSettings(env.DB);
      if (cfg.hideDocs && !me.is_admin) return json({ error: "此功能目前已由管理者隱藏" }, 403);
      const rows = await env.DB.prepare("SELECT id, title, type, content, readonly, deletable, owner_id, owner_name, updated_by, updated_name, updated_at FROM documents ORDER BY updated_at DESC").all();
      const docs = (rows.results || []).map((d) => ({
        id: d.id, title: d.title, type: d.type, content: d.content,
        readonly: !!d.readonly, deletable: !!d.deletable,
        ownerUid: d.owner_id, ownerName: d.owner_name,
        updatedBy: d.updated_by, updatedName: d.updated_name, updatedAt: d.updated_at,
      }));
      return json({ documents: docs });
    }

    if (path === "/api/docs" && m === "POST") {
      const title = String(body.title || "").trim().slice(0, 100);
      const type = body.type === "sheet" ? "sheet" : "note";
      const raw = body.content ?? "";
      const content = (typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, 800000);
      const readonly = me.is_admin && body.readonly ? 1 : 0;
      const deletable = me.is_admin && body.deletable ? 1 : 0;
      if (!title) return json({ error: "請輸入標題" }, 400);
      const id = crypto.randomUUID();
      const now = Date.now();
      await env.DB.prepare("INSERT INTO documents (id,title,type,content,readonly,deletable,owner_id,owner_name,updated_by,updated_name,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id, title, type, content, readonly, deletable, me.id, me.name, me.id, me.name, now).run();
      await touchUser(env.DB, me.id, `新建《${title}》`, "desk");
      return json({ id, title, type, updatedAt: now }, 201);
    }

    if (path.startsWith("/api/docs/")) {
      const id = decodeURIComponent(path.slice("/api/docs/".length));
      const d = await env.DB.prepare("SELECT * FROM documents WHERE id = ?").bind(id).first();
      if (!d) return json({ error: "找不到文件" }, 404);
      if (m === "GET") {
        const cfg = await getPublicSettings(env.DB);
        if (cfg.hideDocs && !me.is_admin) return json({ error: "此功能目前已由管理者隱藏" }, 403);
        const out = {
          id: d.id, title: d.title, type: d.type, content: d.content,
          readonly: !!d.readonly, deletable: !!d.deletable,
          ownerUid: d.owner_id, ownerName: d.owner_name,
          updatedBy: d.updated_by, updatedName: d.updated_name, updatedAt: d.updated_at,
        };
        if (d.type === "sheet") { try { out.parsed = JSON.parse(d.content); } catch {} }
        return json(out);
      }
      if (m === "PUT") {
        if (d.readonly && !me.is_admin) return json({ error: "此文件為唯讀" }, 403);
        const title = (body.title !== undefined ? String(body.title).trim() : d.title).slice(0, 100);
        if (!title) return json({ error: "標題不可空白" }, 400);
        const raw = body.content !== undefined ? body.content : d.content;
        const content = (typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, 800000);
        const readonly = me.is_admin && body.readonly !== undefined ? (body.readonly ? 1 : 0) : d.readonly;
        const deletable = me.is_admin && body.deletable !== undefined ? (body.deletable ? 1 : 0) : d.deletable;
        const now = Date.now();
        await env.DB.prepare("UPDATE documents SET title=?, content=?, readonly=?, deletable=?, updated_by=?, updated_name=?, updated_at=? WHERE id=?")
          .bind(title, content, readonly, deletable, me.id, me.name, now, id).run();
        await touchUser(env.DB, me.id, `編輯《${title}》`, "desk");
        return json({ ok: true, id, updatedAt: now });
      }
      if (m === "DELETE") {
        if (!d.deletable) return json({ error: "此文件預設不可刪除" }, 403);
        if (!me.is_admin && (d.readonly || d.owner_id !== me.id)) return json({ error: "無刪除權限" }, 403);
        await env.DB.prepare("DELETE FROM documents WHERE id = ?").bind(id).run();
        return json({ ok: true });
      }
    }

    // ---- 留言板 ----
    if (path === "/api/messages" && m === "GET") {
      const minMs = Date.now() - 15 * DAY_MS;
      const from = Math.max(parseInt(url.searchParams.get("from")) || (Date.now() - DAY_MS), minMs);
      const to = Math.min(parseInt(url.searchParams.get("to")) || Date.now(), Date.now());
      const lim = Math.min(parseInt(url.searchParams.get("limit")) || 100, 300);
      const offset = Math.max(parseInt(url.searchParams.get("offset")) || 0, 0);
      const rows = await env.DB.prepare("SELECT id, uid, name, role, text, created_at FROM messages WHERE created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT ? OFFSET ?")
        .bind(from, to, lim, offset).all();
      return json({
        messages: (rows.results || []).map((r) => ({ id: r.id, uid: r.uid, name: r.name, role: r.role, text: r.text, createdAt: r.created_at })),
      });
    }

    if (path === "/api/messages" && m === "POST") {
      const text = String(body.text || "").trim().slice(0, 500);
      if (!text) return json({ error: "留言不可空白" }, 400);
      const id = crypto.randomUUID();
      const now = Date.now();
      await env.DB.prepare("INSERT INTO messages (id,uid,name,role,text,created_at) VALUES (?,?,?,?,?,?)")
        .bind(id, me.id, me.name, me.role, text, now).run();
      await touchUser(env.DB, me.id, "在會議區發言", "meeting");
      return json({ id, createdAt: now }, 201);
    }

    if (path === "/api/messages/purge" && m === "POST") {
      if (!me.is_admin) return json({ error: "僅管理員可清除" }, 403);
      const res = await env.DB.prepare("DELETE FROM messages WHERE created_at < ?").bind(Date.now() - 15 * DAY_MS).run();
      return json({ ok: true, deleted: res.meta?.changes || 0 });
    }

    if (path.startsWith("/api/messages/") && m === "DELETE") {
      const id = decodeURIComponent(path.slice("/api/messages/".length));
      const msg = await env.DB.prepare("SELECT uid FROM messages WHERE id = ?").bind(id).first();
      if (!msg) return json({ error: "找不到留言" }, 404);
      if (!me.is_admin && msg.uid !== me.id) return json({ error: "無刪除權限" }, 403);
      await env.DB.prepare("DELETE FROM messages WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }

    return json({ error: "not found" }, 404);
  },
};
