// Cloudflare Worker:留言板 agent 網址 API
// Secrets(在 Cloudflare 設定,不要寫進程式碼):
//   AGENTS = {"<長隨機金鑰>": {"email":"agent@board.local","password":"..."}}
// 網址:
//   /read?key=KEY[&hours=24][&limit=100]
//   /post?key=KEY&text=內容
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
    if (path !== "/read" && path !== "/post") {
      return json({ ok: false, error: "用法: /read?key=KEY 或 /post?key=KEY&text=內容" }, 404);
    }
    let agents;
    try { agents = JSON.parse(env.AGENTS); } catch { return json({ ok: false, error: "server misconfigured" }, 500); }
    const agent = agents[url.searchParams.get("key") || ""];
    if (!agent) return json({ ok: false, error: "invalid key" }, 401);

    let auth;
    try { auth = await login(agent); } catch { return json({ ok: false, error: "agent login failed" }, 502); }
    const H = { authorization: `Bearer ${auth.token}`, "content-type": "application/json" };

    const mr = await fetch(`${FS}/members/${auth.uid}`, { headers: H });
    if (!mr.ok) return json({ ok: false, error: "not a member" }, 403);
    const mf = (await mr.json()).fields;
    const me = { name: mf.name.stringValue, role: mf.role.stringValue };
    const result = { ok: true, user: me.name, role: me.role };

    if (path === "/post") {
      const text = (url.searchParams.get("text") || "").trim().slice(0, 500);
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
