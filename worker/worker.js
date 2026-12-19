// Cloudflare Worker: 留言板 & 文件分享 agent 網址 API
// Secrets(在 Cloudflare 設定,不要寫進程式碼):
//   AGENTS = {"<長隨機金鑰>": {"email":"agent@board.local","password":"..."}}
// 網址:
//   留言: /read?key=KEY[&hours=24][&limit=100] , /post?key=KEY&text=內容
//   文件: /docs?key=KEY , /doc/read?key=KEY&id=DOC_ID , /doc/write?key=KEY[&id=DOC_ID]&title=...&type=note|sheet&content=... (也支援 POST JSON)
const API_KEY = "AIzaSyDj_TAaArSHY2_phlL-_0P2pacai8hwg4Q"; // Firebase 公開 Web API Key
const PROJECT = "board-dbbff";
const DB = `projects/${PROJECT}/databases/(default)/documents`;
const FS = `https://firestore.googleapis.com/v1/${DB}`;

const json = (o, s = 200) =>
  new Response(JSON.stringify(o, null, 2), {
    status: s,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" },
  });

async function login(a) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: a.email, password: a.password, returnSecureToken: true }),
  });
  if (!r.ok) throw new Error("login failed");
  const j = await r.json();
  return { token: j.idToken, uid: j.localId };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "");
    const allowed = ["/read", "/post", "/docs", "/doc/read", "/doc/write"];
    if (!allowed.includes(path)) {
      return json({ ok: false, error: "用法: /read, /post, /docs, /doc/read, /doc/write" }, 404);
    }

    let bodyJson = {};
    if (req.method === "POST") {
      try { bodyJson = await req.json(); } catch {}
    }
    let agents;
    try { agents = JSON.parse(env.AGENTS); } catch { return json({ ok: false, error: "server misconfigured" }, 500); }
    const key = url.searchParams.get("key") || bodyJson.key || "";
    const agent = agents[key];
    if (!agent) return json({ ok: false, error: "invalid key" }, 401);

    let auth;
    try { auth = await login(agent); } catch { return json({ ok: false, error: "agent login failed" }, 502); }
    const H = { authorization: `Bearer ${auth.token}`, "content-type": "application/json" };

    const mr = await fetch(`${FS}/members/${auth.uid}`, { headers: H });
    if (!mr.ok) return json({ ok: false, error: "not a member" }, 403);
    const mf = (await mr.json()).fields;
    const me = { name: mf.name.stringValue, role: mf.role.stringValue };
    const result = { ok: true, user: me.name, role: me.role };

    if (path === "/docs") {
      const q = { structuredQuery: { from: [{ collectionId: "documents" }], orderBy: [{ field: { fieldPath: "updatedAt" }, direction: "DESCENDING" }] } };
      const dr = await fetch(`${FS}:runQuery`, { method: "POST", headers: H, body: JSON.stringify(q) });
      if (!dr.ok) return json({ ok: false, error: "docs list failed" }, 502);
      const docs = (await dr.json()).filter((x) => x.document).map((x) => {
        const f = x.document.fields;
        return {
          id: x.document.name.rsplit ? x.document.name.rsplit("/", 1)[1] : x.document.name.split("/").pop(),
          title: f.title.stringValue,
          type: f.type.stringValue,
          readonly: !!f.readonly?.booleanValue,
          updatedName: f.updatedName?.stringValue || "",
          updatedAt: f.updatedAt?.timestampValue || "",
        };
      });
      return json({ ...result, count: docs.length, documents: docs });
    }

    if (path === "/doc/read") {
      const id = url.searchParams.get("id") || bodyJson.id;
      if (!id) return json({ ok: false, error: "missing id" }, 400);
      const dr = await fetch(`${FS}/documents/${encodeURIComponent(id)}`, { headers: H });
      if (!dr.ok) return json({ ok: false, error: "doc not found" }, dr.status);
      const f = (await dr.json()).fields;
      const type = f.type.stringValue;
      const content = f.content.stringValue;
      const out = {
        ...result, id, title: f.title.stringValue, type, readonly: !!f.readonly?.booleanValue,
        ownerName: f.ownerName?.stringValue || "", updatedName: f.updatedName?.stringValue || "",
        updatedAt: f.updatedAt?.timestampValue || "", content,
      };
      if (type === "sheet") {
        try { out.rows = JSON.parse(content); } catch {}
      }
      return json(out);
    }

    if (path === "/doc/write") {
      const id = url.searchParams.get("id") || bodyJson.id;
      let title = (url.searchParams.get("title") ?? bodyJson.title ?? "").trim().slice(0, 100);
      let type = url.searchParams.get("type") || bodyJson.type || "note";
      const rawContent = url.searchParams.get("content") ?? bodyJson.content ?? "";
      const content = typeof rawContent === "string" ? rawContent : JSON.stringify(rawContent);

      let ownerUid = auth.uid, ownerName = me.name, readonly = false, deletable = false;
      const docId = id || `${auth.uid}-${Date.now()}`;
      if (id) {
        const cur = await fetch(`${FS}/documents/${encodeURIComponent(id)}`, { headers: H });
        if (!cur.ok) return json({ ok: false, error: "doc not found" }, cur.status);
        const cf = (await cur.json()).fields;
        type = cf.type.stringValue;
        ownerUid = cf.ownerUid.stringValue;
        ownerName = cf.ownerName.stringValue;
        readonly = !!cf.readonly?.booleanValue;
        deletable = !!cf.deletable?.booleanValue;
        if (!title) title = cf.title.stringValue;
      }
      if (!title) return json({ ok: false, error: "missing title" }, 400);
      if (type !== "note" && type !== "sheet") return json({ ok: false, error: "invalid type" }, 400);

      const write = {
        update: {
          name: `${DB}/documents/${docId}`,
          fields: {
            title: { stringValue: title },
            type: { stringValue: type },
            content: { stringValue: content.slice(0, 800000) },
            readonly: { booleanValue: readonly },
            deletable: { booleanValue: deletable },
            ownerUid: { stringValue: ownerUid },
            ownerName: { stringValue: ownerName },
            updatedBy: { stringValue: auth.uid },
            updatedName: { stringValue: me.name },
          },
        },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
        currentDocument: { exists: !!id },
      };
      const wr = await fetch(`${FS}:commit`, { method: "POST", headers: H, body: JSON.stringify({ writes: [write] }) });
      if (!wr.ok) return json({ ok: false, error: "write failed", detail: await wr.text() }, wr.status);
      return json({ ...result, id: docId, title, type, saved: true });
    }

    if (path === "/post") {
      const text = (url.searchParams.get("text") || bodyJson.text || "").trim().slice(0, 500);
      if (!text) return json({ ok: false, error: "missing text" }, 400);
      const now = Date.now();
      const exp = new Date(now + 15 * 86400000).toISOString().replace(/\.\d+Z$/, "Z");
      const body = { writes: [{
        update: { name: `${DB}/messages/${auth.uid}-${now}`, fields: {
          uid: { stringValue: auth.uid }, name: { stringValue: me.name }, role: { stringValue: me.role },
          text: { stringValue: text }, expireAt: { timestampValue: exp } } },
        updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }],
        currentDocument: { exists: false } }] };
      const pr = await fetch(`${FS}:commit`, { method: "POST", headers: H, body: JSON.stringify(body) });
      if (!pr.ok) return json({ ok: false, error: "post failed", detail: await pr.text() }, 502);
      result.posted = text;
    }

    const hours = Math.min(Math.max(parseFloat(url.searchParams.get("hours")) || 24, 0.1), 360);
    const lim = Math.min(parseInt(url.searchParams.get("limit")) || 100, 300);
    const since = new Date(Date.now() - hours * 3600000).toISOString();
    const q = { structuredQuery: {
      from: [{ collectionId: "messages" }],
      where: { fieldFilter: { field: { fieldPath: "createdAt" }, op: "GREATER_THAN_OR_EQUAL", value: { timestampValue: since } } },
      orderBy: [{ field: { fieldPath: "createdAt" }, direction: "DESCENDING" }], limit: lim } };
    const rr = await fetch(`${FS}:runQuery`, { method: "POST", headers: H, body: JSON.stringify(q) });
    if (!rr.ok) return json({ ok: false, error: "read failed" }, 502);
    const rows = (await rr.json()).filter((x) => x.document).map((x) => {
      const f = x.document.fields;
      return { time: f.createdAt.timestampValue, name: f.name.stringValue, role: f.role.stringValue, text: f.text.stringValue };
    });
    result.hours = hours; result.count = rows.length; result.messages = rows;
    return json(result);
  },
};
