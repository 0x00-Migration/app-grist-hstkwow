import { open } from "acde:open";
import { window as currentWindow } from "acde:window";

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

if (!inStartupPage) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Open in New Window";
  button.style.cssText = "position:fixed;right:1rem;bottom:4rem;z-index:1000;padding:.45rem .75rem;border:1px solid #888;border-radius:.3rem;background:#fff;color:#222;cursor:pointer";
  button.addEventListener("click", async () => {
    const path = location.pathname + location.search + location.hash;
    try {
      await open(appId, { kind: "open-grist", path }, { newWindow: true });
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error));
    }
  });
  function mount() {
    if (document.body && !button.isConnected) document.body.append(button);
  }
  const observer = new MutationObserver(mount);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  mount();
}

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
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok || !response.body) throw new Error(`Grist export failed (HTTP ${response.status}).`);
    writable = await file.createWritable();
    await response.body.pipeTo(writable);
  } catch (error) {
    if (writable) await writable.abort().catch(() => {});
    if (error?.name !== "AbortError") alert(error instanceof Error ? error.message : String(error));
  }
}, { capture: true });
