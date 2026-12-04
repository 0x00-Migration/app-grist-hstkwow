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
// Accessible live status banner (replaces alert() for status updates)
// ---------------------------------------------------------------------------
let statusEl;
let statusTimer;
function announce(message, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.style.background = isError ? "#991b1b" : "#14532d";
  statusEl.hidden = false;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    if (statusEl) statusEl.hidden = true;
  }, isError ? 8000 : 4500);
}

// ---------------------------------------------------------------------------
// Accessibility enhancer for Dopame AI Operator ("总管能操作")
// Ensures Grist's div-based icon buttons and controls expose semantic roles
// and readable aria-labels.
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
// Grist REST API helpers for the active document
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
// Semantic modal builder for Dopame tools
// ---------------------------------------------------------------------------
function createDialog(title) {
  const existing = document.getElementById("dopame-grist-dialog");
  if (existing) existing.remove();
  const dialog = document.createElement("dialog");
  dialog.id = "dopame-grist-dialog";
  dialog.setAttribute("aria-label", title);
  dialog.style.cssText =
    "max-width:680px;width:92vw;max-height:82vh;overflow:auto;border:1px solid #cbd5e1;border-radius:10px;padding:16px 20px;font:14px/1.5 system-ui,sans-serif;color:#0f172a;background:#fff;box-shadow:0 20px 50px rgba(0,0,0,.25)";

  const header = document.createElement("div");
  header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;border-bottom:1px solid #e2e8f0;padding-bottom:8px";
  const h2 = document.createElement("h2");
  h2.textContent = title;
  h2.style.cssText = "margin:0;font-size:16px;font-weight:600";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "Close";
  closeBtn.style.cssText = "padding:4px 10px;border:1px solid #94a3b8;border-radius:6px;background:#f8fafc;cursor:pointer";
  closeBtn.addEventListener("click", () => dialog.close());
  header.append(h2, closeBtn);

  const body = document.createElement("div");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.style.cssText = "margin:10px 0 0;font-size:13px;color:#0f766e;min-height:18px";

  dialog.append(header, body, status);
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, body, status };
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "style") node.style.cssText = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child !== undefined && child !== null) node.append(child);
  }
  return node;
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
    placeholder: "Snapshot note (e.g. Before bulk edit)",
    style: "flex:1;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px",
  });
  const createBtn = el("button", {
    type: "button",
    style: "padding:6px 12px;border:1px solid #0f766e;border-radius:6px;background:#0f766e;color:#fff;cursor:pointer",
  }, "Create Snapshot");
  const listContainer = el("div", { style: "margin-top:14px;display:flex;flex-direction:column;gap:8px" });

  body.append(
    el("label", { for: "dopame-snap-note", style: "display:block;font-weight:500;margin-bottom:4px" }, "Snapshot note"),
    el("div", { style: "display:flex;gap:8px" }, noteInput, createBtn),
    listContainer,
  );

  async function refresh() {
    status.textContent = "Loading snapshots...";
    const data = await apiJson(`/_dopame/api/docs/${encodeURIComponent(docId)}/snapshots`);
    const snapshots = data?.snapshots ?? [];
    listContainer.replaceChildren();
    if (snapshots.length === 0) {
      listContainer.append(el("p", { style: "color:#64748b;margin:8px 0" }, "No local snapshots yet."));
      status.textContent = "Ready.";
      return;
    }
    for (const snap of snapshots) {
      const restoreBtn = el("button", {
        type: "button",
        style: "padding:4px 8px;border:1px solid #0284c7;border-radius:5px;background:#e0f2fe;color:#0369a1;cursor:pointer",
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
        style: "padding:4px 8px;border:1px solid #dc2626;border-radius:5px;background:#fee2e2;color:#b91c1c;cursor:pointer",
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
        el("div", {
          style: "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid #e2e8f0;border-radius:6px",
        },
          el("div", {},
            el("div", { style: "font-weight:600" }, snap.note),
            el("div", { style: "font-size:12px;color:#64748b" }, `${snap.createdAt} · ${kb} KB`),
          ),
          el("div", { style: "display:flex;gap:6px" }, restoreBtn, deleteBtn),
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

  const tableSelect = el("select", { id: "dopame-f-table", style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px" });
  for (const t of tables) tableSelect.append(el("option", { value: t.id }, t.id));

  const templateSelect = el("select", { id: "dopame-f-tpl", style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px" },
    el("option", { value: "multiply" }, "Multiply ($A * $B)"),
    el("option", { value: "add" }, "Add ($A + $B)"),
    el("option", { value: "subtract" }, "Subtract ($A - $B)"),
    el("option", { value: "ratio" }, "Safe Ratio ($A / $B)"),
    el("option", { value: "tax" }, "With Tax / Rate (round($A * (1 + rate), 2))"),
    el("option", { value: "concat" }, "Concatenate Text ($A + sep + $B)"),
    el("option", { value: "threshold" }, "Threshold Flag ('High' if $A >= limit else 'Normal')"),
  );

  const colASelect = el("select", { id: "dopame-f-cola", style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px" });
  const colBSelect = el("select", { id: "dopame-f-colb", style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px" });
  const paramInput = el("input", { id: "dopame-f-param", type: "text", placeholder: "Optional rate / separator / threshold", style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box" });
  const labelInput = el("input", { id: "dopame-f-label", type: "text", value: "Calculated", style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box" });
  const previewPre = el("pre", { style: "background:#f1f5f9;padding:8px;border-radius:6px;margin:8px 0;font-size:13px" });
  const auditBox = el("div", { style: "margin-top:12px;border-top:1px solid #e2e8f0;padding-top:10px" });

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
    auditBox.replaceChildren(el("h3", { style: "margin:0 0 6px;font-size:14px" }, `Existing Formulas in ${t.id} (${formulaCols.length})`));
    if (formulaCols.length === 0) {
      auditBox.append(el("p", { style: "color:#64748b;margin:0" }, "No formula columns in this table yet."));
      return;
    }
    const ul = el("ul", { style: "margin:0;padding-left:18px" });
    for (const c of formulaCols) {
      ul.append(el("li", {}, `${c.label} ($${c.id}): ${c.formula}`));
    }
    auditBox.append(ul);
  }

  const addBtn = el("button", {
    type: "button",
    style: "padding:7px 14px;border:1px solid #0f766e;border-radius:6px;background:#0f766e;color:#fff;cursor:pointer",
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
    el("div", { style: "display:grid;grid-template-columns:1fr 1fr;gap:10px" },
      el("div", {}, el("label", { for: "dopame-f-table" }, "Table"), tableSelect),
      el("div", {}, el("label", { for: "dopame-f-tpl" }, "Formula template"), templateSelect),
      el("div", {}, el("label", { for: "dopame-f-cola" }, "Column A"), colASelect),
      el("div", {}, el("label", { for: "dopame-f-colb" }, "Column B"), colBSelect),
      el("div", {}, el("label", { for: "dopame-f-param" }, "Parameter (optional)"), paramInput),
      el("div", {}, el("label", { for: "dopame-f-label" }, "New column name"), labelInput),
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

  const tableSelect = el("select", { id: "dopame-q-table", style: "flex:1;padding:6px;border:1px solid #cbd5e1;border-radius:6px" });
  for (const t of tables) tableSelect.append(el("option", { value: t.id }, t.id));

  let latestMarkdown = "";
  const exportBtn = el("button", {
    type: "button",
    style: "padding:6px 12px;border:1px solid #0284c7;border-radius:6px;background:#e0f2fe;color:#0369a1;cursor:pointer",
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

  const resultBox = el("div", { style: "margin-top:12px" });

  async function runProfile() {
    const t = tables.find(item => item.id === tableSelect.value) ?? tables[0];
    status.textContent = `Profiling ${t.id}...`;
    const recData = await apiJson(
      `/api/docs/${encodeURIComponent(docId)}/tables/${encodeURIComponent(t.id)}/records`,
    );
    const profile = profileTable(t.id, t.columns, recData?.records ?? []);
    latestMarkdown = profileToMarkdown(profile);

    const tableEl = el("table", { style: "width:100%;border-collapse:collapse;font-size:12px;margin-top:8px" });
    tableEl.append(
      el("thead", {},
        el("tr", { style: "background:#f1f5f9;text-align:left" },
          ...["Column", "Type", "Empty", "Missing %", "Unique", "Dup", "Errors", "Numeric Stats"].map(h =>
            el("th", { style: "padding:6px;border:1px solid #e2e8f0" }, h),
          ),
        ),
      ),
    );
    const tbody = el("tbody");
    for (const c of profile.columns) {
      const stats = c.stats ? `min=${c.stats.min}, max=${c.stats.max}, avg=${c.stats.avg}, sum=${c.stats.sum}` : "-";
      tbody.append(
        el("tr", {},
          ...[c.label, c.type, String(c.emptyCount), `${c.missingRate}%`, String(c.uniqueCount), String(c.duplicateCount), String(c.errorCount), stats].map(cell =>
            el("td", { style: "padding:6px;border:1px solid #e2e8f0" }, cell),
          ),
        ),
      );
    }
    tableEl.append(tbody);
    resultBox.replaceChildren(
      el("p", { style: "margin:0;font-weight:600" }, `Table "${profile.tableName}": ${profile.totalRows} row(s), ${profile.columns.length} column(s)`),
      tableEl,
    );
    status.textContent = `Profiled ${profile.totalRows} row(s).`;
  }

  tableSelect.addEventListener("change", () => { void runProfile().catch(e => { status.textContent = e.message; }); });
  body.append(
    el("label", { for: "dopame-q-table", style: "display:block;font-weight:500;margin-bottom:4px" }, "Select table to profile"),
    el("div", { style: "display:flex;gap:8px" }, tableSelect, exportBtn),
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

  const exportSelect = el("select", { id: "dopame-io-table", style: "flex:1;padding:6px;border:1px solid #cbd5e1;border-radius:6px" });
  for (const t of tables) exportSelect.append(el("option", { value: t.id }, t.id));

  const exportMdBtn = el("button", {
    type: "button",
    style: "padding:6px 10px;border:1px solid #0284c7;border-radius:6px;background:#e0f2fe;color:#0369a1;cursor:pointer",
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
    style: "padding:6px 10px;border:1px solid #0f766e;border-radius:6px;background:#ccfbf1;color:#115e59;cursor:pointer",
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

  const tableNameInput = el("input", {
    id: "dopame-io-name",
    type: "text",
    value: "ImportedJson",
    style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box",
  });
  const jsonTextarea = el("textarea", {
    id: "dopame-io-json",
    rows: "6",
    placeholder: '[{"Item":"Apple","Price":12.5,"Qty":4},{"Item":"Book","Price":30,"Qty":2}]',
    style: "width:100%;padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-family:monospace;box-sizing:border-box",
  });
  const importBtn = el("button", {
    type: "button",
    style: "padding:7px 14px;border:1px solid #0f766e;border-radius:6px;background:#0f766e;color:#fff;cursor:pointer",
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
    el("h3", { style: "margin:0 0 6px;font-size:14px" }, "Export Table"),
    el("div", { style: "display:flex;gap:8px;margin-bottom:14px" }, exportSelect, exportMdBtn, exportJsonBtn),
    el("h3", { style: "margin:0 0 6px;font-size:14px;border-top:1px solid #e2e8f0;padding-top:12px" }, "Import JSON Array as New Table"),
    el("label", { for: "dopame-io-name", style: "display:block;margin-bottom:4px" }, "New table name"),
    tableNameInput,
    el("label", { for: "dopame-io-json", style: "display:block;margin:8px 0 4px" }, "JSON array of objects"),
    jsonTextarea,
    el("div", { style: "margin-top:8px" }, importBtn),
  );
  status.textContent = "Ready.";
}

// ---------------------------------------------------------------------------
// Mount Dopame toolbar, status bar, and accessibility observer
// ---------------------------------------------------------------------------
if (!inStartupPage) {
  const nav = el("nav", {
    "aria-label": "Dopame Grist Tools",
    style: "position:fixed;right:1rem;bottom:1rem;z-index:1000;display:flex;flex-wrap:wrap;gap:.4rem;align-items:center",
  });

  const btnStyle =
    "padding:.38rem .68rem;border:1px solid #94a3b8;border-radius:.35rem;background:#fff;color:#0f172a;font:12px/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.1)";

  const newWinBtn = el("button", {
    type: "button",
    style: btnStyle,
    onClick: async () => {
      const path = location.pathname + location.search + location.hash;
      try {
        announce("Opening in new window...");
        await open(appId, { kind: "open-grist", path }, { newWindow: true });
      } catch (error) {
        announce(error instanceof Error ? error.message : String(error), true);
      }
    },
  }, "Open in New Window");

  const snapBtn = el("button", { type: "button", style: btnStyle, onClick: () => void openSnapshotsDialog() }, "Snapshots");
  const formulaBtn = el("button", { type: "button", style: btnStyle, onClick: () => void openFormulaDialog() }, "Formula Assistant");
  const qualityBtn = el("button", { type: "button", style: btnStyle, onClick: () => void openQualityDialog() }, "Data Quality");
  const ioBtn = el("button", { type: "button", style: btnStyle, onClick: () => void openJsonMarkdownDialog() }, "JSON / Markdown");

  nav.append(snapBtn, formulaBtn, qualityBtn, ioBtn, newWinBtn);

  statusEl = el("div", {
    role: "status",
    "aria-live": "polite",
    hidden: "",
    style: "position:fixed;right:1rem;bottom:3.6rem;z-index:1001;padding:.45rem .8rem;border-radius:.4rem;color:#fff;font:13px/1.3 system-ui,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.2)",
  });

  let scheduled = false;
  function syncUi() {
    scheduled = false;
    if (document.body) {
      if (!nav.isConnected) document.body.append(nav);
      if (!statusEl.isConnected) document.body.append(statusEl);
      const inDoc = Boolean(getCurrentDocId());
      snapBtn.hidden = !inDoc;
      formulaBtn.hidden = !inDoc;
      qualityBtn.hidden = !inDoc;
      ioBtn.hidden = !inDoc;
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
