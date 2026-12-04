import { open } from "acde:open";
import { window as currentWindow } from "acde:window";
import {
  buildFormulaFromTemplate,
  extractDocIdFromUrl,
  parseJsonTable,
  profileTable,
  profileToMarkdown,
  recordsToMarkdown,
  sanitizeColId,
} from "./dopame-tools.mjs";

const appId = currentWindow.appId ?? "grist";
const home = "/o/docs/";
const inStartupPage = location.pathname === "/";
const startup = inStartupPage ? setTimeout(() => location.replace(home), 250) : undefined;

currentWindow.on("request", request => {
  if (request.kind !== "open-grist" || typeof request.path !== "string") return;
  const target = new URL(request.path, location.origin);
  if (target.origin !== location.origin || !target.pathname.startsWith(home)) return;
  if (startup !== undefined) clearTimeout(startup);
  if (target.href !== location.href) location.replace(target.href);
});

// ---------------------------------------------------------------------------
// Unified stylesheet matching Grist's emerald & slate visual language
// ---------------------------------------------------------------------------
const dopameCss = `
.dp-launcher {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 1200;
  font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
.dp-fab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 13px;
  border: 1px solid rgba(22, 179, 120, 0.35);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(8px);
  color: #0f172a;
  font-weight: 500;
  font-size: 12.5px;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.12), 0 1px 2px rgba(15, 23, 42, 0.06);
  transition: transform 120ms ease, box-shadow 120ms ease, border-color 120ms ease, background 120ms ease;
}
.dp-fab:hover {
  border-color: #16b378;
  background: #ffffff;
  box-shadow: 0 6px 18px rgba(22, 179, 120, 0.18), 0 2px 4px rgba(15, 23, 42, 0.08);
  transform: translateY(-1px);
}
.dp-fab-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #16b378;
  flex-shrink: 0;
}
.dp-menu {
  position: absolute;
  right: 0;
  bottom: 44px;
  width: 248px;
  padding: 6px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.98);
  backdrop-filter: blur(12px);
  box-shadow: 0 16px 36px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.06);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dp-menu[hidden] { display: none; }
.dp-menu-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #0f172a;
  text-align: left;
  cursor: pointer;
  transition: background 100ms ease;
}
.dp-menu-item:hover { background: #f0fdf4; }
.dp-menu-item[hidden] { display: none; }
.dp-menu-title { font-size: 13px; font-weight: 600; color: #0f172a; }
.dp-menu-desc { font-size: 11.5px; color: #64748b; margin-top: 1px; }
.dp-menu-sep { height: 1px; background: #e2e8f0; margin: 4px 6px; }
.dp-menu-sep[hidden] { display: none; }

.dp-toast {
  position: fixed;
  right: 16px;
  bottom: 58px;
  z-index: 1201;
  max-width: 340px;
  padding: 9px 14px;
  border-radius: 10px;
  color: #ffffff;
  font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.22);
}
.dp-toast[hidden] { display: none; }

dialog.dp-dialog {
  width: min(680px, 92vw);
  max-height: 82vh;
  padding: 0;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #ffffff;
  color: #0f172a;
  font: 13.5px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.25);
  overflow: hidden;
}
dialog.dp-dialog::backdrop {
  background: rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(3px);
}
.dp-dlg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
}
.dp-dlg-head h2 { margin: 0; font-size: 15.5px; font-weight: 600; color: #0f172a; }
.dp-dlg-body {
  padding: 18px 20px;
  max-height: calc(82vh - 108px);
  overflow: auto;
}
.dp-dlg-foot {
  padding: 10px 20px;
  border-top: 1px solid #f1f5f9;
  background: #f8fafc;
  font-size: 12.5px;
  color: #0f766e;
  min-height: 20px;
}
.dp-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: #334155;
  margin-bottom: 4px;
}
.dp-input, .dp-select, .dp-textarea {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #ffffff;
  color: #0f172a;
  font: inherit;
  box-sizing: border-box;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.dp-input:focus, .dp-select:focus, .dp-textarea:focus {
  outline: none;
  border-color: #16b378;
  box-shadow: 0 0 0 3px rgba(22, 179, 120, 0.16);
}
.dp-textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; resize: vertical; }
.dp-row { display: flex; gap: 8px; align-items: center; }
.dp-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.dp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 7px 13px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #ffffff;
  color: #0f172a;
  font: 500 13px/1.2 inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background 100ms ease, border-color 100ms ease;
}
.dp-btn:hover { background: #f1f5f9; }
.dp-btn-primary {
  border-color: #16b378;
  background: #16b378;
  color: #ffffff;
}
.dp-btn-primary:hover { background: #129664; border-color: #129664; }
.dp-btn-soft {
  border-color: #bae6fd;
  background: #f0f9ff;
  color: #0369a1;
}
.dp-btn-soft:hover { background: #e0f2fe; }
.dp-btn-danger {
  border-color: #fecaca;
  background: #fef2f2;
  color: #b91c1c;
}
.dp-btn-danger:hover { background: #fee2e2; }
.dp-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #ffffff;
}
.dp-pre {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 9px 12px;
  margin: 12px 0;
  font: 12.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #0f172a;
  overflow-x: auto;
}
.dp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
  margin-top: 10px;
  font-variant-numeric: tabular-nums;
}
.dp-table th {
  text-align: left;
  padding: 7px 8px;
  background: #f8fafc;
  border-bottom: 1px solid #cbd5e1;
  color: #334155;
  font-weight: 600;
}
.dp-table td {
  padding: 7px 8px;
  border-bottom: 1px solid #f1f5f9;
  color: #0f172a;
}
.dp-table tr:hover td { background: #f8fafc; }
.dp-section-title {
  margin: 14px 0 8px;
  padding-top: 12px;
  border-top: 1px solid #e2e8f0;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}
.dp-muted { color: #64748b; font-size: 12px; }
`;

function ensureStyles() {
  if (!document.head || document.getElementById("dopame-grist-styles")) return;
  const style = document.createElement("style");
  style.id = "dopame-grist-styles";
  style.textContent = dopameCss;
  document.head.append(style);
}

// ---------------------------------------------------------------------------
// Accessible live status toast
// ---------------------------------------------------------------------------
let statusEl;
let statusTimer;
function announce(message, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.style.background = isError ? "#b91c1c" : "#0f766e";
  statusEl.hidden = false;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    if (statusEl) statusEl.hidden = true;
  }, isError ? 8000 : 4000);
}

// ---------------------------------------------------------------------------
// Accessibility enhancer for Dopame AI Operator ("总管能操作")
// ---------------------------------------------------------------------------
const a11ySelectors = [
  [".test-undo", "Undo"],
  [".test-redo", "Redo"],
  [".test-tb-share", "Share and export"],
  [".test-tb-search-icon", "Search document"],
  [".test-dp-add-new", "Add new page, widget, or import"],
  [".test-dm-add-new", "Add new document or import"],
  [".test-section-menu-sortAndFilter", "Sort and filter"],
  [".test-section-menu-btn-save", "Save sort and filter settings"],
  [".test-section-menu-btn-revert", "Revert sort and filter settings"],
  [".test-section-menu-viewLayout", "Widget options menu"],
  [".mod-add-column", "Add column"],
  [".test-left-opener", "Toggle left navigation panel"],
  [".test-right-opener", "Toggle right creator panel"],
  [".test-doc-options", "Document options"],
  [".test-filter-icon", "Filter column"],
  [".test-bc-doc", "Document title"],
];

function enhanceAccessibility(root = document) {
  for (const [selector, label] of a11ySelectors) {
    for (const el of root.querySelectorAll(selector)) {
      if (!el.getAttribute("aria-label") && !el.textContent?.trim()) {
        el.setAttribute("aria-label", label);
      }
      if (el.tagName !== "BUTTON" && el.tagName !== "A" && el.tagName !== "INPUT" && !el.getAttribute("role")) {
        el.setAttribute("role", "button");
        if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0");
      }
    }
  }
  for (const el of root.querySelectorAll("[title]:not([aria-label])")) {
    const title = el.getAttribute("title")?.trim();
    if (!title) continue;
    if (!el.textContent?.trim()) {
      el.setAttribute("aria-label", title);
      if ((el.tagName === "DIV" || el.tagName === "SPAN") && !el.getAttribute("role")) {
        el.setAttribute("role", "button");
        if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0");
      }
    }
  }
}

// ---------------------------------------------------------------------------
// File save helper using showSaveFilePicker with Blob download fallback
// ---------------------------------------------------------------------------
async function saveTextFile(suggestedName, content, mime, description, ext) {
  if (typeof showSaveFilePicker === "function") {
    let writable;
    try {
      const file = await showSaveFilePicker({
        suggestedName,
        types: [{ description, accept: { [mime]: [ext] } }],
      });
      writable = await file.createWritable();
      await writable.write(content);
      await writable.close();
      announce(`Saved ${suggestedName}`);
      return;
    } catch (error) {
      if (writable) await writable.abort().catch(() => {});
      if (error?.name === "AbortError") return;
      throw error;
    }
  }
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  announce(`Downloaded ${suggestedName}`);
}

// ---------------------------------------------------------------------------
// Grist REST API helpers
// ---------------------------------------------------------------------------
function getCurrentDocId() {
  return extractDocIdFromUrl(location.pathname, globalThis.gristConfig);
}

async function apiJson(url, options) {
  const response = await fetch(url, { credentials: "same-origin", ...options });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!response.ok) {
    throw new Error(data?.error || `Request failed (HTTP ${response.status})`);
  }
  return data;
}

async function fetchDocSchema(docId) {
  const tablesData = await apiJson(`/api/docs/${encodeURIComponent(docId)}/tables`);
  const tables = tablesData?.tables ?? [];
  const enriched = [];
  for (const t of tables) {
    const colsData = await apiJson(
      `/api/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(t.id)}/columns`,
    );
    const columns = (colsData?.columns ?? []).map(c => ({
      id: c.id,
      label: c.fields?.label || c.id,
      type: c.fields?.type || "Any",
      isFormula: Boolean(c.fields?.isFormula),
      formula: c.fields?.formula || "",
    }));
    enriched.push({ id: t.id, columns });
  }
  return enriched;
}

// ---------------------------------------------------------------------------
// Semantic modal builder
// ---------------------------------------------------------------------------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = String(v);
    else if (k === "style") node.style.cssText = String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child !== undefined && child !== null) node.append(child);
  }
  return node;
}

function createDialog(title) {
  ensureStyles();
  const existing = document.getElementById("dopame-grist-dialog");
  if (existing) existing.remove();
  const dialog = el("dialog", { id: "dopame-grist-dialog", class: "dp-dialog", "aria-label": title });
  const closeBtn = el("button", { type: "button", class: "dp-btn", onClick: () => dialog.close() }, "Close");
  const head = el("div", { class: "dp-dlg-head" }, el("h2", {}, title), closeBtn);
  const body = el("div", { class: "dp-dlg-body" });
  const status = el("div", { class: "dp-dlg-foot", role: "status", "aria-live": "polite" });

  dialog.append(head, body, status);
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, body, status };
}

// ---------------------------------------------------------------------------
// Feature 1: Local Snapshot Backup & One-Click Restore
// ---------------------------------------------------------------------------
async function openSnapshotsDialog() {
  const docId = getCurrentDocId();
  if (!docId) {
    announce("Open a Grist document first to manage snapshots.", true);
    return;
  }
  const { body, status } = createDialog("Document Snapshots");

  const noteInput = el("input", {
    type: "text",
    id: "dopame-snap-note",
    class: "dp-input",
    placeholder: "Snapshot note (e.g. Before bulk edit)",
  });
  const createBtn = el("button", { type: "button", class: "dp-btn dp-btn-primary" }, "Create Snapshot");
  const listContainer = el("div", { style: "margin-top:14px;display:flex;flex-direction:column;gap:8px" });

  body.append(
    el("label", { for: "dopame-snap-note", class: "dp-label" }, "Snapshot note"),
    el("div", { class: "dp-row" }, noteInput, createBtn),
    listContainer,
  );

  async function refresh() {
    status.textContent = "Loading snapshots...";
    const data = await apiJson(`/_dopame/api/docs/${encodeURIComponent(docId)}/snapshots`);
    const snapshots = data?.snapshots ?? [];
    listContainer.replaceChildren();
    if (snapshots.length === 0) {
      listContainer.append(el("p", { class: "dp-muted", style: "margin:8px 0" }, "No local snapshots yet."));
      status.textContent = "Ready.";
      return;
    }
    for (const snap of snapshots) {
      const restoreBtn = el("button", {
        type: "button",
        class: "dp-btn dp-btn-soft",
        onClick: async () => {
          status.textContent = "Restoring snapshot as a new document...";
          try {
            const res = await apiJson(
              `/_dopame/api/docs/${encodeURIComponent(docId)}/snapshots/${encodeURIComponent(snap.id)}/restore`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ documentName: `Restored - ${snap.note}` }),
              },
            );
            status.textContent = `Restored to "${res.title}". Opening...`;
            announce(`Snapshot restored as "${res.title}".`);
            location.assign(res.url);
          } catch (error) {
            status.textContent = error.message;
          }
        },
      }, "Restore Copy");

      const deleteBtn = el("button", {
        type: "button",
        class: "dp-btn dp-btn-danger",
        onClick: async () => {
          status.textContent = "Deleting snapshot...";
          await apiJson(
            `/_dopame/api/docs/${encodeURIComponent(docId)}/snapshots/${encodeURIComponent(snap.id)}`,
            { method: "DELETE" },
          );
          await refresh();
          status.textContent = "Snapshot deleted.";
        },
      }, "Delete");

      const kb = Math.max(1, Math.round(snap.sizeBytes / 1024));
      listContainer.append(
        el("div", { class: "dp-card" },
          el("div", {},
            el("div", { style: "font-weight:600" }, snap.note),
            el("div", { class: "dp-muted" }, `${snap.createdAt} · ${kb} KB`),
          ),
          el("div", { class: "dp-row" }, restoreBtn, deleteBtn),
        ),
      );
    }
    status.textContent = `Loaded ${snapshots.length} snapshot(s).`;
  }

  createBtn.addEventListener("click", async () => {
    status.textContent = "Creating local snapshot...";
    try {
      await apiJson(`/_dopame/api/docs/${encodeURIComponent(docId)}/snapshots`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: noteInput.value }),
      });
      noteInput.value = "";
      await refresh();
      status.textContent = "Snapshot created.";
      announce("Local document snapshot saved.");
    } catch (error) {
      status.textContent = error.message;
    }
  });

  await refresh().catch(error => { status.textContent = error.message; });
}

// ---------------------------------------------------------------------------
// Feature 2: Formula Assistant & Audit
// ---------------------------------------------------------------------------
async function openFormulaDialog() {
  const docId = getCurrentDocId();
  if (!docId) {
    announce("Open a Grist document first to use Formula Assistant.", true);
    return;
  }
  const { body, status } = createDialog("Formula Assistant");
  status.textContent = "Loading document schema...";

  let tables = [];
  try {
    tables = await fetchDocSchema(docId);
  } catch (error) {
    status.textContent = error.message;
    return;
  }
  if (tables.length === 0) {
    status.textContent = "No tables found in this document.";
    return;
  }

  const tableSelect = el("select", { id: "dopame-f-table", class: "dp-select" });
  for (const t of tables) tableSelect.append(el("option", { value: t.id }, t.id));

  const templateSelect = el("select", { id: "dopame-f-tpl", class: "dp-select" },
    el("option", { value: "multiply" }, "Multiply ($A * $B)"),
    el("option", { value: "add" }, "Add ($A + $B)"),
    el("option", { value: "subtract" }, "Subtract ($A - $B)"),
    el("option", { value: "ratio" }, "Safe Ratio ($A / $B)"),
    el("option", { value: "tax" }, "With Tax / Rate (round($A * (1 + rate), 2))"),
    el("option", { value: "concat" }, "Concatenate Text ($A + sep + $B)"),
    el("option", { value: "threshold" }, "Threshold Flag ('High' if $A >= limit else 'Normal')"),
  );

  const colASelect = el("select", { id: "dopame-f-cola", class: "dp-select" });
  const colBSelect = el("select", { id: "dopame-f-colb", class: "dp-select" });
  const paramInput = el("input", { id: "dopame-f-param", class: "dp-input", type: "text", placeholder: "Optional rate / separator / threshold" });
  const labelInput = el("input", { id: "dopame-f-label", class: "dp-input", type: "text", value: "Calculated" });
  const previewPre = el("pre", { class: "dp-pre" });
  const auditBox = el("div");

  function currentTable() {
    return tables.find(t => t.id === tableSelect.value) ?? tables[0];
  }

  function updateColumns() {
    const t = currentTable();
    const cols = t.columns.filter(c => !c.id.startsWith("gristHelper_") && c.id !== "manualSort");
    colASelect.replaceChildren(...cols.map(c => el("option", { value: c.id }, `${c.label} ($${c.id})`)));
    colBSelect.replaceChildren(...cols.map(c => el("option", { value: c.id }, `${c.label} ($${c.id})`)));
    if (cols.length > 1) colBSelect.selectedIndex = 1;
    updatePreview();
    renderAudit(t);
  }

  function updatePreview() {
    try {
      const built = buildFormulaFromTemplate(templateSelect.value, {
        colA: colASelect.value,
        colB: colBSelect.value,
        param: paramInput.value || undefined,
      });
      previewPre.textContent = `Formula (${built.type}): ${built.formula}`;
    } catch (error) {
      previewPre.textContent = error.message;
    }
  }

  function renderAudit(t) {
    const formulaCols = t.columns.filter(c => c.isFormula && c.formula);
    auditBox.replaceChildren(el("h3", { class: "dp-section-title" }, `Existing Formulas in ${t.id} (${formulaCols.length})`));
    if (formulaCols.length === 0) {
      auditBox.append(el("p", { class: "dp-muted", style: "margin:0" }, "No formula columns in this table yet."));
      return;
    }
    const ul = el("ul", { style: "margin:0;padding-left:18px" });
    for (const c of formulaCols) {
      ul.append(el("li", { style: "margin:4px 0" }, `${c.label} ($${c.id}): ${c.formula}`));
    }
    auditBox.append(ul);
  }

  const addBtn = el("button", {
    type: "button",
    class: "dp-btn dp-btn-primary",
    onClick: async () => {
      try {
        const built = buildFormulaFromTemplate(templateSelect.value, {
          colA: colASelect.value,
          colB: colBSelect.value,
          param: paramInput.value || undefined,
        });
        const label = labelInput.value.trim() || "Calculated";
        const colId = sanitizeColId(label, new Set(currentTable().columns.map(c => c.id)));
        status.textContent = `Adding formula column "${label}"...`;
        await apiJson(`/api/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(tableSelect.value)}/columns`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            columns: [{
              id: colId,
              fields: { label, type: built.type, isFormula: true, formula: built.formula },
            }],
          }),
        });
        tables = await fetchDocSchema(docId);
        updateColumns();
        status.textContent = `Added formula column "${label}" (${built.formula}).`;
        announce(`Formula column "${label}" added.`);
      } catch (error) {
        status.textContent = error.message;
      }
    },
  }, "Add Formula Column");

  tableSelect.addEventListener("change", updateColumns);
  templateSelect.addEventListener("change", updatePreview);
  colASelect.addEventListener("change", updatePreview);
  colBSelect.addEventListener("change", updatePreview);
  paramInput.addEventListener("input", updatePreview);

  body.append(
    el("div", { class: "dp-grid2" },
      el("div", {}, el("label", { for: "dopame-f-table", class: "dp-label" }, "Table"), tableSelect),
      el("div", {}, el("label", { for: "dopame-f-tpl", class: "dp-label" }, "Formula template"), templateSelect),
      el("div", {}, el("label", { for: "dopame-f-cola", class: "dp-label" }, "Column A"), colASelect),
      el("div", {}, el("label", { for: "dopame-f-colb", class: "dp-label" }, "Column B"), colBSelect),
      el("div", {}, el("label", { for: "dopame-f-param", class: "dp-label" }, "Parameter (optional)"), paramInput),
      el("div", {}, el("label", { for: "dopame-f-label", class: "dp-label" }, "New column name"), labelInput),
    ),
    previewPre,
    addBtn,
    auditBox,
  );
  updateColumns();
  status.textContent = "Ready.";
}

// ---------------------------------------------------------------------------
// Feature 3: Data Quality Profiler
// ---------------------------------------------------------------------------
async function openQualityDialog() {
  const docId = getCurrentDocId();
  if (!docId) {
    announce("Open a Grist document first to run Data Quality Profiler.", true);
    return;
  }
  const { body, status } = createDialog("Data Quality Profiler");
  status.textContent = "Loading tables...";

  let tables = [];
  try {
    tables = await fetchDocSchema(docId);
  } catch (error) {
    status.textContent = error.message;
    return;
  }
  if (tables.length === 0) {
    status.textContent = "No tables found.";
    return;
  }

  const tableSelect = el("select", { id: "dopame-q-table", class: "dp-select" });
  for (const t of tables) tableSelect.append(el("option", { value: t.id }, t.id));

  let latestMarkdown = "";
  const exportBtn = el("button", {
    type: "button",
    class: "dp-btn dp-btn-soft",
    onClick: async () => {
      if (!latestMarkdown) return;
      await saveTextFile(
        `${tableSelect.value}-quality-report.md`,
        latestMarkdown,
        "text/markdown",
        "Markdown report",
        ".md",
      );
      status.textContent = "Exported Markdown quality report.";
    },
  }, "Export Markdown Report");

  const resultBox = el("div", { style: "margin-top:14px" });

  async function runProfile() {
    const t = tables.find(item => item.id === tableSelect.value) ?? tables[0];
    status.textContent = `Profiling ${t.id}...`;
    const recData = await apiJson(
      `/api/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(t.id)}/records`,
    );
    const profile = profileTable(t.id, t.columns, recData?.records ?? []);
    latestMarkdown = profileToMarkdown(profile);

    const tableEl = el("table", { class: "dp-table" },
      el("thead", {},
        el("tr", {},
          ...["Column", "Type", "Empty", "Missing", "Unique", "Dup", "Errors", "Numeric Stats"].map(h => el("th", {}, h)),
        ),
      ),
    );
    const tbody = el("tbody");
    for (const c of profile.columns) {
      const stats = c.stats ? `min=${c.stats.min}, max=${c.stats.max}, avg=${c.stats.avg}, sum=${c.stats.sum}` : "-";
      tbody.append(
        el("tr", {},
          ...[c.label, c.type, String(c.emptyCount), `${c.missingRate}%`, String(c.uniqueCount), String(c.duplicateCount), String(c.errorCount), stats].map(cell =>
            el("td", {}, cell),
          ),
        ),
      );
    }
    tableEl.append(tbody);
    resultBox.replaceChildren(
      el("p", { style: "margin:0;font-weight:600" }, `Table "${profile.tableName}" · ${profile.totalRows} row(s), ${profile.columns.length} column(s)`),
      tableEl,
    );
    status.textContent = `Profiled ${profile.totalRows} row(s).`;
  }

  tableSelect.addEventListener("change", () => { void runProfile().catch(e => { status.textContent = e.message; }); });
  body.append(
    el("label", { for: "dopame-q-table", class: "dp-label" }, "Select table to profile"),
    el("div", { class: "dp-row" }, tableSelect, exportBtn),
    resultBox,
  );
  await runProfile().catch(error => { status.textContent = error.message; });
}

// ---------------------------------------------------------------------------
// Feature 4: JSON Import & Markdown / JSON Table Export
// ---------------------------------------------------------------------------
async function openJsonMarkdownDialog() {
  const docId = getCurrentDocId();
  if (!docId) {
    announce("Open a Grist document first to import/export JSON or Markdown.", true);
    return;
  }
  const { body, status } = createDialog("JSON / Markdown I/O");
  status.textContent = "Loading tables...";

  let tables = [];
  try {
    tables = await fetchDocSchema(docId);
  } catch (error) {
    status.textContent = error.message;
    return;
  }

  const exportSelect = el("select", { id: "dopame-io-table", class: "dp-select" });
  for (const t of tables) exportSelect.append(el("option", { value: t.id }, t.id));

  const exportMdBtn = el("button", {
    type: "button",
    class: "dp-btn dp-btn-soft",
    onClick: async () => {
      try {
        const t = tables.find(item => item.id === exportSelect.value);
        if (!t) return;
        status.textContent = `Exporting ${t.id} as Markdown...`;
        const recData = await apiJson(
          `/api/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(t.id)}/records`,
        );
        const md = recordsToMarkdown(t.columns, recData?.records ?? []);
        await saveTextFile(`${t.id}.md`, md, "text/markdown", "Markdown table", ".md");
        status.textContent = `Exported ${t.id}.md`;
      } catch (error) {
        status.textContent = error.message;
      }
    },
  }, "Export Markdown");

  const exportJsonBtn = el("button", {
    type: "button",
    class: "dp-btn",
    onClick: async () => {
      try {
        const t = tables.find(item => item.id === exportSelect.value);
        if (!t) return;
        status.textContent = `Exporting ${t.id} as JSON...`;
        const recData = await apiJson(
          `/api/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(t.id)}/records`,
        );
        const rows = (recData?.records ?? []).map(r => r.fields ?? r);
        await saveTextFile(`${t.id}.json`, JSON.stringify(rows, null, 2), "application/json", "JSON data", ".json");
        status.textContent = `Exported ${t.id}.json`;
      } catch (error) {
        status.textContent = error.message;
      }
    },
  }, "Export JSON");

  const tableNameInput = el("input", { id: "dopame-io-name", class: "dp-input", type: "text", value: "ImportedJson" });
  const jsonTextarea = el("textarea", {
    id: "dopame-io-json",
    class: "dp-textarea",
    rows: "6",
    placeholder: '[{"Item":"Apple","Price":12.5,"Qty":4},{"Item":"Book","Price":30,"Qty":2}]',
  });
  const importBtn = el("button", {
    type: "button",
    class: "dp-btn dp-btn-primary",
    onClick: async () => {
      try {
        const parsed = parseJsonTable(jsonTextarea.value, tableNameInput.value);
        status.textContent = `Creating table "${parsed.tableId}" with ${parsed.records.length} row(s)...`;
        await apiJson(`/api/docs/${encodeURIComponent(docId)}/tables`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tables: [{
              id: parsed.tableId,
              columns: parsed.columns.map(c => ({ id: c.id, fields: { label: c.label, type: c.type } })),
            }],
          }),
        });
        await apiJson(`/api/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(parsed.tableId)}/records`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ records: parsed.records }),
        });
        tables = await fetchDocSchema(docId);
        exportSelect.replaceChildren(...tables.map(t => el("option", { value: t.id }, t.id)));
        exportSelect.value = parsed.tableId;
        status.textContent = `Imported ${parsed.records.length} row(s) into new table "${parsed.tableId}".`;
        announce(`Imported JSON into table "${parsed.tableId}".`);
      } catch (error) {
        status.textContent = error.message;
      }
    },
  }, "Import JSON as New Table");

  body.append(
    el("label", { for: "dopame-io-table", class: "dp-label" }, "Export existing table"),
    el("div", { class: "dp-row" }, exportSelect, exportMdBtn, exportJsonBtn),
    el("h3", { class: "dp-section-title" }, "Import JSON Array as New Table"),
    el("label", { for: "dopame-io-name", class: "dp-label" }, "New table name"),
    tableNameInput,
    el("label", { for: "dopame-io-json", class: "dp-label", style: "margin-top:10px" }, "JSON array of objects"),
    jsonTextarea,
    el("div", { style: "margin-top:10px" }, importBtn),
  );
  status.textContent = "Ready.";
}

// ---------------------------------------------------------------------------
// Mount compact collapsible Dopame Tools capsule & accessibility observer
// ---------------------------------------------------------------------------
if (!inStartupPage) {
  const launcher = el("nav", { class: "dp-launcher", "aria-label": "Dopame Grist Tools" });
  const menu = el("div", { id: "dopame-tools-menu", class: "dp-menu", hidden: "" });
  const fab = el("button", {
    type: "button",
    class: "dp-fab",
    "aria-expanded": "false",
    "aria-controls": "dopame-tools-menu",
  }, el("span", { class: "dp-fab-dot", "aria-hidden": "true" }), "Tools");

  function setMenuOpen(openState) {
    menu.hidden = !openState;
    fab.setAttribute("aria-expanded", String(openState));
  }

  function makeMenuItem(title, desc, onClick) {
    return el("button", {
      type: "button",
      class: "dp-menu-item",
      onClick: () => {
        setMenuOpen(false);
        onClick();
      },
    },
      el("span", { class: "dp-menu-title" }, title),
      el("span", { class: "dp-menu-desc" }, desc),
    );
  }

  const snapItem = makeMenuItem("Snapshots", "Backup & restore local .grist checkpoints", () => void openSnapshotsDialog());
  const formulaItem = makeMenuItem("Formula Assistant", "Generate Python formulas & audit columns", () => void openFormulaDialog());
  const qualityItem = makeMenuItem("Data Quality", "Profile missing values, duplicates & stats", () => void openQualityDialog());
  const ioItem = makeMenuItem("JSON / Markdown", "Import JSON arrays & export MD / JSON", () => void openJsonMarkdownDialog());
  const sep = el("div", { class: "dp-menu-sep" });
  const newWinItem = makeMenuItem("Open in New Window", "Open this page side-by-side in sync", async () => {
    const path = location.pathname + location.search + location.hash;
    try {
      announce("Opening in new window...");
      await open(appId, { kind: "open-grist", path }, { newWindow: true });
    } catch (error) {
      announce(error instanceof Error ? error.message : String(error), true);
    }
  });

  menu.append(snapItem, formulaItem, qualityItem, ioItem, sep, newWinItem);
  launcher.append(menu, fab);

  fab.addEventListener("click", event => {
    event.stopPropagation();
    setMenuOpen(menu.hidden);
  });
  document.addEventListener("click", event => {
    if (!menu.hidden && !launcher.contains(event.target)) setMenuOpen(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !menu.hidden) setMenuOpen(false);
  });

  statusEl = el("div", { class: "dp-toast", role: "status", "aria-live": "polite", hidden: "" });

  let scheduled = false;
  function syncUi() {
    scheduled = false;
    ensureStyles();
    if (document.body) {
      if (!launcher.isConnected) document.body.append(launcher);
      if (!statusEl.isConnected) document.body.append(statusEl);
      const inDoc = Boolean(getCurrentDocId());
      snapItem.hidden = !inDoc;
      formulaItem.hidden = !inDoc;
      qualityItem.hidden = !inDoc;
      ioItem.hidden = !inDoc;
      sep.hidden = !inDoc;
      enhanceAccessibility(document);
    }
  }

  const observer = new MutationObserver(() => {
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(syncUi);
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("popstate", syncUi);
  syncUi();
}

// ---------------------------------------------------------------------------
// Intercept Grist export links and save via showSaveFilePicker
// ---------------------------------------------------------------------------
const exportFormats = {
  "": { ext: ".grist", description: "Grist document", mime: "application/x-sqlite3" },
  "/xlsx": {
    ext: ".xlsx",
    description: "Excel workbook",
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  "/csv": { ext: ".csv", description: "CSV file", mime: "text/csv" },
  "/tsv": { ext: ".tsv", description: "TSV file", mime: "text/tab-separated-values" },
  "/dsv": { ext: ".txt", description: "DSV file", mime: "text/plain" },
  "/table-schema": { ext: ".json", description: "Table schema", mime: "application/json" },
};

function sanitizeFilename(name) {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim();
}

document.addEventListener("click", async event => {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (event.defaultPrevented || !link) return;
  const url = new URL(link.href);
  const match = url.pathname.match(/\/api\/docs\/[^/]+\/download(\/xlsx|\/csv|\/tsv|\/dsv|\/table-schema)?$/);
  if (url.origin !== location.origin || !match) return;
  if (typeof showSaveFilePicker !== "function") return;
  const format = exportFormats[match[1] ?? ""];
  if (!format) return;
  event.preventDefault();

  const title = sanitizeFilename(document.title.replace(/\s*-\s*Grist\s*$/, ""));
  const tableId = sanitizeFilename(url.searchParams.get("tableId") ?? "");
  const baseName = tableId && match[1] && match[1] !== "/xlsx"
    ? `${title || "Grist"}-${tableId}`
    : (title || "Grist");
  const downloadAttr = sanitizeFilename(link.getAttribute("download") ?? "");
  const suggestedName = downloadAttr || `${baseName}${format.ext}`;

  let writable;
  try {
    const file = await showSaveFilePicker({
      suggestedName,
      types: [{ description: format.description, accept: { [format.mime]: [format.ext] } }],
    });
    announce(`Exporting ${suggestedName}...`);
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok || !response.body) throw new Error(`Grist export failed (HTTP ${response.status}).`);
    writable = await file.createWritable();
    await response.body.pipeTo(writable);
    announce(`Exported ${suggestedName}.`);
  } catch (error) {
    if (writable) await writable.abort().catch(() => {});
    if (error?.name !== "AbortError") announce(error instanceof Error ? error.message : String(error), true);
  }
}, { capture: true });
