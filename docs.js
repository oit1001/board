import { $, esc, fmt, ago, api, setupAuth } from "./common.js";

let user = null, timer = null, curNotice = "", docFilter = "all", pendingType = "note";
let docsMap = new Map(), activeId = new URLSearchParams(location.search).get("doc") || null, dirty = false, sheetTabs = [], activeTab = 0;
let sortCol = -1, sortAsc = true;

const emptyRows = () => [["", "", "", ""], ["", "", "", ""], ["", "", "", ""], ["", "", "", ""], ["", "", "", ""]];

const colName = (i) => {
  let s = "";
  for (let n = i; n >= 0; n = Math.floor(n / 26) - 1) s = String.fromCharCode(65 + (n % 26)) + s;
  return s;
};

const normRows = (arr) =>
  Array.isArray(arr) && arr.length ? arr.map((r) => (Array.isArray(r) ? r.map(String) : [String(r)])) : emptyRows();

const parseSheet = (raw) => {
  try {
    const p = JSON.parse(raw || "[]");
    if (Array.isArray(p)) return [{ name: "工作表1", rows: normRows(p) }];
    if (Array.isArray(p?.sheets) && p.sheets.length) {
      return p.sheets.map((s, i) => ({ name: String(s.name || `工作表${i + 1}`), rows: normRows(s.rows) }));
    }
  } catch {}
  return [{ name: "工作表1", rows: emptyRows() }];
};

const curRows = () => sheetTabs[activeTab]?.rows || (sheetTabs[0] = { name: "工作表1", rows: emptyRows() }).rows;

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
  const items = [...docsMap.values()].filter((d) => docFilter === "all" || d.type === docFilter);
  $("#docList").innerHTML = items.length
    ? items.map((d) => {
        const icon = d.type === "sheet" ? "📊" : "📝";
        return `<div class="doc-item ${d.id === activeId ? "on" : ""}" data-id="${d.id}">
          <div class="doc-item-title">${icon} ${esc(d.title)}${d.readonly ? ` <span class="ro-tag">🔒</span>` : ""}</div>
          <div class="doc-item-sub">${esc(d.updatedName || "")} · ${ago(d.updatedAt)}</div>
        </div>`;
      }).join("")
    : `<p class="hint">尚無文件，請點上方按鈕新建。</p>`;
}

function renderSheet(editable) {
  let rows = curRows();
  const cols = Math.max(1, ...rows.map((r) => r.length));
  rows = sheetTabs[activeTab].rows = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ""));

  const fColSel = $("#filterCol");
  const prevFCol = fColSel.value;
  fColSel.innerHTML = `<option value="-1">全部欄位</option>` +
    Array.from({ length: cols }, (_, c) => `<option value="${c}">${colName(c)} 欄</option>`).join("");
  if (+prevFCol < cols) fColSel.value = prevFCol;

  const kw = $("#filterKw").value.trim().toLowerCase();
  const fCol = +fColSel.value;
  const hasHdr = $("#hasHeader").checked;

  const visibleIdx = [];
  rows.forEach((row, r) => {
    if (!kw || (hasHdr && r === 0)) { visibleIdx.push(r); return; }
    const hit = fCol >= 0
      ? (row[fCol] || "").toLowerCase().includes(kw)
      : row.some((c) => (c || "").toLowerCase().includes(kw));
    if (hit) visibleIdx.push(r);
  });

  $("#filterStat").textContent = kw ? `顯示 ${visibleIdx.length} / ${rows.length} 列` : "（點欄名 A/B/C 可排序）";

  const head = `<tr><th></th>${Array.from({ length: cols }, (_, c) => {
    const arrow = sortCol === c ? (sortAsc ? " ▲" : " ▼") : "";
    return `<th data-sort="${c}" title="點擊依 ${colName(c)} 欄排序">${colName(c)}${arrow}</th>`;
  }).join("")}</tr>`;

  const body = visibleIdx.map((r) =>
    `<tr><th>${r + 1}</th>${rows[r].map((cell, c) =>
      `<td><input data-r="${r}" data-c="${c}" value="${esc(cell)}" ${editable ? "" : "readonly"}></td>`
    ).join("")}</tr>`
  ).join("");
  $("#sheetGrid").innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
  $("#sheetTabs").innerHTML = sheetTabs.map((t, i) =>
    `<button type="button" class="sheet-tab ${i === activeTab ? "on" : ""}" data-tab="${i}">${esc(t.name)}</button>`
  ).join("") + (editable
    ? `<button type="button" id="addTab" class="btn-sec">＋ 分頁</button>` +
      `<button type="button" id="renTab" class="btn-sec">改名</button>` +
      (sheetTabs.length > 1 ? `<button type="button" id="delTab" class="btn-sec">－ 分頁</button>` : "")
    : "");
}

function openDoc(id) {
  const d = docsMap.get(id);
  if (!d) {
    activeId = null; $("#editorPane").hidden = true; $("#emptyState").hidden = false;
    renderList(); return;
  }
  activeId = id; dirty = false;
  $("#emptyState").hidden = true; $("#editorPane").hidden = false; $("#remoteNotice").hidden = true; $("#reloadDoc").hidden = true;
  const editable = !d.readonly || !!user?.isAdmin;
  const canDelete = !!d.deletable && (!!user?.isAdmin || (!d.readonly && d.ownerUid === user?.id));

  $("#docBadge").textContent = d.type === "sheet" ? "📊 表格" : "📝 記事本";
  $("#docBadge").className = `tag ${d.type === "sheet" ? "sheet" : "note"}`;
  $("#docTitle").value = d.title;
  $("#docTitle").readOnly = !editable;
  $("#docMeta").textContent = `建立：${d.ownerName || "-"} ｜ 最後修改：${d.updatedName || "-"}（${fmt(d.updatedAt)}）`;
  $("#roWrap").hidden = !user?.isAdmin;
  $("#docReadonly").checked = !!d.readonly;
  $("#delWrap").hidden = !user?.isAdmin;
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
    sheetTabs = parseSheet(d.content);
    if (activeTab >= sheetTabs.length) activeTab = 0;
    sortCol = -1; $("#filterKw").value = ""; $("#filterCol").value = "-1";
    for (const i of ["#addRow", "#delRow", "#addCol", "#delCol"]) $(i).hidden = !editable;
    $(".file-btn").hidden = !editable;
    renderSheet(editable);
  }
  renderList();
}

async function fetchDocs() {
  try {
    const res = await api("/api/docs");
    const prev = activeId ? docsMap.get(activeId) : null;
    docsMap = new Map(res.documents.map((d) => [d.id, d]));
    if (activeId && !docsMap.has(activeId)) openDoc(null);
    else if (activeId) {
      const cur = docsMap.get(activeId);
      const changed = !prev || prev.content !== cur.content || prev.title !== cur.title || prev.readonly !== cur.readonly || !!prev.deletable !== !!cur.deletable;
      if (changed && !dirty) openDoc(activeId);
      else if (changed && dirty) { $("#remoteNotice").hidden = false; $("#reloadDoc").hidden = false; }
      else renderList();
    } else renderList();
  } catch (e) { $("#docList").textContent = "讀取失敗：" + e.message; }
}

async function saveCurrent() {
  const d = docsMap.get(activeId);
  if (!d || !user) return;
  const title = $("#docTitle").value.trim();
  if (!title) return alert("請輸入文件標題");
  const content = d.type === "note" ? $("#noteArea").value : JSON.stringify({ sheets: sheetTabs });
  const body = { title: title.slice(0, 100), content };
  if (user.isAdmin) {
    body.readonly = $("#docReadonly").checked;
    body.deletable = $("#docDeletable").checked;
  }
  $("#saveDoc").disabled = true; $("#saveDoc").textContent = "儲存中…";
  try {
    await api(`/api/docs/${encodeURIComponent(activeId)}`, { method: "PUT", body });
    dirty = false;
    $("#remoteNotice").hidden = true; $("#reloadDoc").hidden = true;
    await fetchDocs();
    $("#saveDoc").textContent = "已儲存";
    setTimeout(() => { $("#saveDoc").textContent = "儲存"; }, 1200);
  } catch (x) {
    alert("儲存失敗：" + x.message);
    $("#saveDoc").textContent = "儲存";
  } finally { $("#saveDoc").disabled = false; }
}

function openNewDoc(type) {
  if (!user) return;
  pendingType = type;
  $("#newDocTitle").value = type === "note" ? "未命名記事本" : "未命名表格";
  $("#newDocBox").hidden = false;
  $("#newDocTitle").focus();
  $("#newDocTitle").select();
}

async function confirmNewDoc() {
  const title = $("#newDocTitle").value.trim();
  if (!title || !user) return;
  const content = pendingType === "note" ? "" : JSON.stringify({ sheets: parseSheet("") });
  try {
    const res = await api("/api/docs", { method: "POST", body: { title: title.slice(0, 100), type: pendingType, content } });
    $("#newDocBox").hidden = true;
    activeId = res.id;
    await fetchDocs();
  } catch (x) { alert("建立失敗：" + x.message); }
}

function renderNotice() {
  const show = !!user;
  $("#noticeBox").hidden = !show;
  if (!show) return;
  $("#noticeText").textContent = curNotice || "（目前尚無公告）";
  $("#editNotice").hidden = !user.isAdmin;
}

setupAuth((u, cfg, announcement) => {
  user = u;
  curNotice = announcement || "";
  renderNotice();
  if (timer) clearInterval(timer);
  if (cfg?.hideDocs && !u?.isAdmin) {
    docsMap.clear(); activeId = null;
    $("#needLogin").hidden = false;
    $("#needLogin").textContent = "此功能目前已由管理者隱藏。";
    $("#workspace").hidden = true;
    return;
  }
  $("#needLogin").textContent = "請登入會員帳號後檢視與編輯文件。";
  $("#needLogin").hidden = !!u;
  $("#workspace").hidden = !u;
  if (u) {
    fetchDocs();
    timer = setInterval(fetchDocs, 10000);
  } else { docsMap.clear(); activeId = null; }
});

$("#editNotice").onclick = () => {
  $("#noticeInput").value = curNotice;
  $("#noticeText").hidden = true;
  $("#noticeEdit").hidden = false;
};
$("#cancelNotice").onclick = () => {
  $("#noticeEdit").hidden = true;
  $("#noticeText").hidden = false;
};
$("#saveNotice").onclick = async () => {
  const text = $("#noticeInput").value.trim();
  $("#saveNotice").disabled = true;
  try {
    const res = await api("/api/settings", { method: "PUT", body: { announcement: text } });
    curNotice = res.announcement || "";
    $("#noticeEdit").hidden = true;
    $("#noticeText").hidden = false;
    renderNotice();
  } catch (x) { alert("儲存失敗：" + x.message); }
  finally { $("#saveNotice").disabled = false; }
};

$(".doc-filter").onclick = (e) => {
  const f = e.target.dataset?.f;
  if (!f) return;
  docFilter = f;
  document.querySelectorAll(".doc-filter button").forEach((b) => b.classList.toggle("on", b.dataset.f === f));
  renderList();
};

$("#newNote").onclick = () => openNewDoc("note");
$("#newSheet").onclick = () => openNewDoc("sheet");
$("#newDocOk").onclick = confirmNewDoc;
$("#newDocCancel").onclick = () => { $("#newDocBox").hidden = true; };
$("#newDocTitle").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); confirmNewDoc(); } };
$("#saveDoc").onclick = saveCurrent;
$("#reloadDoc").onclick = () => openDoc(activeId);
$("#docReadonly").onchange = saveCurrent;
$("#docDeletable").onchange = saveCurrent;

$("#delDoc").onclick = async () => {
  const d = docsMap.get(activeId);
  if (!d || !confirm(`確定刪除「${d.title}」？`)) return;
  try { await api(`/api/docs/${encodeURIComponent(activeId)}`, { method: "DELETE" }); await fetchDocs(); }
  catch (x) { alert("刪除失敗：" + x.message); }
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
  if (r !== undefined) { curRows()[+r][+c] = e.target.value; dirty = true; }
};

$("#sheetGrid").onclick = (e) => {
  const th = e.target.closest("th[data-sort]");
  if (!th) return;
  const c = +th.dataset.sort;
  const d = docsMap.get(activeId);
  const editable = !d?.readonly || !!user?.isAdmin;
  sortAsc = sortCol === c ? !sortAsc : true;
  sortCol = c;
  const rows = curRows();
  const hasHdr = $("#hasHeader").checked && rows.length > 1;
  const headRow = hasHdr ? [rows[0]] : [];
  const bodyRows = hasHdr ? rows.slice(1) : rows.slice();
  bodyRows.sort((a, b) => {
    const va = (a[c] ?? "").trim(), vb = (b[c] ?? "").trim();
    if (!va && !vb) return 0;
    if (!va) return 1;
    if (!vb) return -1;
    const cmp = va.localeCompare(vb, "zh-TW", { numeric: true, sensitivity: "base" });
    return sortAsc ? cmp : -cmp;
  });
  sheetTabs[activeTab].rows = [...headRow, ...bodyRows];
  if (editable) dirty = true;
  renderSheet(editable);
};

const reRenderSheet = () => {
  const d = docsMap.get(activeId);
  renderSheet(!d?.readonly || !!user?.isAdmin);
};
$("#filterKw").oninput = reRenderSheet;
$("#filterCol").onchange = reRenderSheet;
$("#hasHeader").onchange = reRenderSheet;
$("#clearFilter").onclick = () => { $("#filterKw").value = ""; $("#filterCol").value = "-1"; reRenderSheet(); };

$("#sheetGrid").onkeydown = (e) => {
  if (e.key === "Enter" && e.target.dataset?.r !== undefined) {
    e.preventDefault();
    const next = $(`#sheetGrid input[data-r="${+e.target.dataset.r + 1}"][data-c="${e.target.dataset.c}"]`);
    if (next) next.focus();
  }
};

$("#sheetTabs").onclick = (e) => {
  const d = docsMap.get(activeId);
  const editable = !d?.readonly || !!user?.isAdmin;
  if (e.target.dataset?.tab !== undefined) {
    activeTab = +e.target.dataset.tab; sortCol = -1; renderSheet(editable);
  } else if (e.target.id === "addTab" && editable) {
    sheetTabs.push({ name: `工作表${sheetTabs.length + 1}`, rows: emptyRows() });
    activeTab = sheetTabs.length - 1; dirty = true; renderSheet(editable);
  } else if (e.target.id === "renTab" && editable) {
    if ($("#renTabBox")) return;
    $("#sheetTabs").insertAdjacentHTML("beforeend",
      `<span id="renTabBox"><input id="renTabIn" value="${esc(sheetTabs[activeTab].name)}" maxlength="30" style="width:120px"> <button type="button" id="renTabOk">確定</button></span>`);
    $("#renTabIn").focus();
    $("#renTabOk").onclick = () => {
      const n = $("#renTabIn").value.trim();
      if (n) { sheetTabs[activeTab].name = n.slice(0, 30); dirty = true; }
      renderSheet(editable);
    };
  } else if (e.target.id === "delTab" && editable && sheetTabs.length > 1) {
    if (confirm(`確定刪除分頁「${sheetTabs[activeTab].name}」？`)) {
      sheetTabs.splice(activeTab, 1);
      activeTab = Math.max(0, activeTab - 1); dirty = true; renderSheet(editable);
    }
  }
};

$("#addRow").onclick = () => { curRows().push(Array(curRows()[0]?.length || 4).fill("")); dirty = true; renderSheet(true); };
$("#delRow").onclick = () => { if (curRows().length > 1) { curRows().pop(); dirty = true; renderSheet(true); } };
$("#addCol").onclick = () => { curRows().forEach((r) => r.push("")); dirty = true; renderSheet(true); };
$("#delCol").onclick = () => { if ((curRows()[0]?.length || 0) > 1) { curRows().forEach((r) => r.pop()); dirty = true; renderSheet(true); } };

$("#exportCsv").onclick = () => {
  const d = docsMap.get(activeId);
  const blob = new Blob(["\uFEFF" + toCsv(curRows())], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${d?.title || "sheet"}-${sheetTabs[activeTab]?.name || "tab"}.csv`;
  a.click();
};

$("#importCsv").onchange = async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { text = new TextDecoder("big5").decode(buf); }
  sheetTabs[activeTab].rows = parseCsv(text);
  dirty = true; renderSheet(true);
  e.target.value = "";
};

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && activeId && !$("#saveDoc").hidden) {
    e.preventDefault(); saveCurrent();
  }
});
