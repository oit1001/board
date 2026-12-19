import {
  db, $, esc, fmt, ago, setupAuth, collection, addDoc, updateDoc, deleteDoc, doc,
  query, orderBy, onSnapshot, serverTimestamp,
} from "./common.js";

let user = null, prof = null, unsub = null;
let docsMap = new Map(), activeId = null, dirty = false, sheetData = [];

const colName = (i) => {
  let s = "";
  for (let n = i; n >= 0; n = Math.floor(n / 26) - 1) s = String.fromCharCode(65 + (n % 26)) + s;
  return s;
};

const parseSheet = (raw) => {
  try {
    const arr = JSON.parse(raw || "[]");
    if (Array.isArray(arr) && arr.length) return arr.map((r) => (Array.isArray(r) ? r.map(String) : [String(r)]));
  } catch {}
  return [["", "", "", ""], ["", "", "", ""], ["", "", "", ""], ["", "", "", ""], ["", "", "", ""]];
};

const toCsv = (rows) =>
  rows.map((r) => r.map((c) => /[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(",")).join("\r\n");

function parseCsv(text) {
  const rows = []; let row = [], val = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (inQ) {
      if (c === '"' && n === '"') { val += '"'; i++; }
      else if (c === '"') inQ = false;
      else val += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(val); val = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && n === "\n") i++;
      row.push(val); rows.push(row); row = []; val = "";
    } else val += c;
  }
  if (val || row.length) { row.push(val); rows.push(row); }
  const cols = Math.max(1, ...rows.map((r) => r.length));
  return rows.length ? rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? "")) : [[""]];
}

function renderList() {
  const items = [...docsMap.values()];
  $("#docList").innerHTML = items.length
    ? items.map((d) => {
        const icon = d.type === "sheet" ? "📊" : "📝";
        const t = d.updatedAt?.toDate?.() ?? new Date();
        return `<div class="doc-item ${d.id === activeId ? "on" : ""}" data-id="${d.id}">
          <div class="doc-item-title">${icon} ${esc(d.title)}${d.readonly ? ` <span class="ro-tag">🔒</span>` : ""}</div>
          <div class="doc-item-sub">${esc(d.updatedName || "")} · ${ago(t)}</div>
        </div>`;
      }).join("")
    : `<p class="hint">尚無文件，請點上方按鈕新建。</p>`;
}

function renderSheet(editable) {
  const cols = Math.max(1, ...sheetData.map((r) => r.length));
  sheetData = sheetData.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ""));
  const head = `<tr><th></th>${Array.from({ length: cols }, (_, c) => `<th>${colName(c)}</th>`).join("")}</tr>`;
  const body = sheetData.map((row, r) =>
    `<tr><th>${r + 1}</th>${row.map((cell, c) =>
      `<td><input data-r="${r}" data-c="${c}" value="${esc(cell)}" ${editable ? "" : "readonly"}></td>`
    ).join("")}</tr>`
  ).join("");
  $("#sheetGrid").innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function openDoc(id) {
  const d = docsMap.get(id);
  if (!d) {
    activeId = null; $("#editorPane").hidden = true; $("#emptyState").hidden = false;
    renderList(); return;
  }
  activeId = id; dirty = false;
  $("#emptyState").hidden = true; $("#editorPane").hidden = false; $("#remoteNotice").hidden = true; $("#reloadDoc").hidden = true;
  const editable = !d.readonly || !!prof?.isAdmin;
  const canDelete = !!d.deletable && (!!prof?.isAdmin || (!d.readonly && d.ownerUid === user?.uid));
  const t = d.updatedAt?.toDate?.() ?? new Date();

  $("#docBadge").textContent = d.type === "sheet" ? "📊 表格" : "📝 記事本";
  $("#docBadge").className = `tag ${d.type === "sheet" ? "agent" : "human"}`;
  $("#docTitle").value = d.title;
  $("#docTitle").readOnly = !editable;
  $("#docMeta").textContent = `建立：${d.ownerName || "-"} ｜ 最後修改：${d.updatedName || "-"}（${fmt(t)}）`;
  $("#roWrap").hidden = !prof?.isAdmin;
  $("#docReadonly").checked = !!d.readonly;
  $("#delWrap").hidden = !prof?.isAdmin;
  $("#docDeletable").checked = !!d.deletable;
  $("#roNotice").hidden = !d.readonly;
  $("#saveDoc").hidden = !editable;
  $("#delDoc").hidden = !canDelete;

  if (d.type === "note") {
    $("#noteArea").hidden = false; $("#sheetWrap").hidden = true;
    $("#noteArea").value = d.content || "";
    $("#noteArea").readOnly = !editable;
  } else {
    $("#noteArea").hidden = true; $("#sheetWrap").hidden = false;
    sheetData = parseSheet(d.content);
    for (const id of ["#addRow", "#delRow", "#addCol", "#delCol"]) $(id).hidden = !editable;
    $(".file-btn").hidden = !editable;
    renderSheet(editable);
  }
  renderList();
}

async function saveCurrent() {
  const d = docsMap.get(activeId);
  if (!d || !prof?.member) return;
  const title = $("#docTitle").value.trim();
  if (!title) return alert("請輸入文件標題");
  const content = d.type === "note" ? $("#noteArea").value : JSON.stringify(sheetData);
  const readonly = prof?.isAdmin ? $("#docReadonly").checked : !!d.readonly;
  const deletable = prof?.isAdmin ? $("#docDeletable").checked : !!d.deletable;
  $("#saveDoc").disabled = true; $("#saveDoc").textContent = "儲存中…";
  try {
    await updateDoc(doc(db, "documents", activeId), {
      title: title.slice(0, 100),
      type: d.type,
      content,
      readonly,
      deletable,
      ownerUid: d.ownerUid,
      ownerName: d.ownerName,
      updatedBy: user.uid,
      updatedName: prof.member.name,
      updatedAt: serverTimestamp(),
    });
    dirty = false;
    $("#remoteNotice").hidden = true; $("#reloadDoc").hidden = true;
    $("#saveDoc").textContent = "已儲存";
    setTimeout(() => { $("#saveDoc").textContent = "儲存"; }, 1200);
  } catch (x) {
    alert("儲存失敗：" + x.code);
    $("#saveDoc").textContent = "儲存";
  } finally { $("#saveDoc").disabled = false; }
}

async function createDoc(type) {
  const title = (prompt(type === "note" ? "新記事本名稱" : "新表格名稱", type === "note" ? "未命名記事本" : "未命名表格") || "").trim();
  if (!title || !prof?.member) return;
  const content = type === "note" ? "" : JSON.stringify(parseSheet(""));
  try {
    const ref = await addDoc(collection(db, "documents"), {
      title: title.slice(0, 100), type, content, readonly: false, deletable: false,
      ownerUid: user.uid, ownerName: prof.member.name,
      updatedBy: user.uid, updatedName: prof.member.name, updatedAt: serverTimestamp(),
    });
    activeId = ref.id;
  } catch (x) { alert("建立失敗：" + x.code); }
}

function listenDocs() {
  if (unsub) unsub();
  unsub = onSnapshot(query(collection(db, "documents"), orderBy("updatedAt", "desc")), (s) => {
    const prev = activeId ? docsMap.get(activeId) : null;
    docsMap = new Map(s.docs.map((d) => [d.id, { id: d.id, ...d.data({ serverTimestamps: "estimate" }) }]));
    if (activeId && !docsMap.has(activeId)) openDoc(null);
    else if (activeId) {
      const cur = docsMap.get(activeId);
      const changed = !prev || prev.content !== cur.content || prev.title !== cur.title || prev.readonly !== cur.readonly || !!prev.deletable !== !!cur.deletable;
      if (changed && !dirty) openDoc(activeId);
      else if (changed && dirty) { $("#remoteNotice").hidden = false; $("#reloadDoc").hidden = false; }
      else renderList();
    } else renderList();
  }, (e) => { $("#docList").textContent = "讀取失敗：" + e.code; });
}

setupAuth((u, p) => {
  user = u; prof = p;
  const ok = !!(u && p?.member);
  $("#needLogin").hidden = ok;
  $("#workspace").hidden = !ok;
  if (ok) listenDocs();
  else { if (unsub) unsub(); docsMap.clear(); activeId = null; }
});

$("#newNote").onclick = () => createDoc("note");
$("#newSheet").onclick = () => createDoc("sheet");
$("#saveDoc").onclick = saveCurrent;
$("#reloadDoc").onclick = () => openDoc(activeId);
$("#docReadonly").onchange = saveCurrent;
$("#docDeletable").onchange = saveCurrent;

$("#delDoc").onclick = async () => {
  const d = docsMap.get(activeId);
  if (!d || !confirm(`確定刪除「${d.title}」？`)) return;
  try { await deleteDoc(doc(db, "documents", activeId)); }
  catch (x) { alert("刪除失敗：" + x.code); }
};

$("#docList").onclick = (e) => {
  const item = e.target.closest(".doc-item");
  if (!item || item.dataset.id === activeId) return;
  if (dirty && !confirm("目前有未儲存的修改，確定切換文件？")) return;
  openDoc(item.dataset.id);
};

$("#docTitle").oninput = () => { dirty = true; };
$("#noteArea").oninput = () => { dirty = true; };

$("#sheetGrid").oninput = (e) => {
  const { r, c } = e.target.dataset;
  if (r !== undefined) { sheetData[+r][+c] = e.target.value; dirty = true; }
};

$("#sheetGrid").onkeydown = (e) => {
  if (e.key === "Enter" && e.target.dataset?.r !== undefined) {
    e.preventDefault();
    const next = $(`#sheetGrid input[data-r="${+e.target.dataset.r + 1}"][data-c="${e.target.dataset.c}"]`);
    if (next) next.focus();
  }
};

$("#addRow").onclick = () => {
  sheetData.push(Array(sheetData[0]?.length || 4).fill(""));
  dirty = true; renderSheet(true);
};
$("#delRow").onclick = () => {
  if (sheetData.length > 1) { sheetData.pop(); dirty = true; renderSheet(true); }
};
$("#addCol").onclick = () => {
  sheetData.forEach((r) => r.push(""));
  dirty = true; renderSheet(true);
};
$("#delCol").onclick = () => {
  if ((sheetData[0]?.length || 0) > 1) { sheetData.forEach((r) => r.pop()); dirty = true; renderSheet(true); }
};

$("#exportCsv").onclick = () => {
  const d = docsMap.get(activeId);
  const blob = new Blob(["\uFEFF" + toCsv(sheetData)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${d?.title || "sheet"}.csv`;
  a.click();
};

$("#importCsv").onchange = async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { text = new TextDecoder("big5").decode(buf); }
  sheetData = parseCsv(text);
  dirty = true; renderSheet(true);
  e.target.value = "";
};

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && activeId && !$("#saveDoc").hidden) {
    e.preventDefault(); saveCurrent();
  }
});
