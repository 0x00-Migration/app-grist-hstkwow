# Grist for Dopame OS

Port of [Grist Core v1.7.23](https://github.com/gristlabs/grist-core/releases/tag/v1.7.23) to Dopame OS Linux x86-64. The app stages the official Linux runtime, starts Grist on loopback, and serves the editor inside its Dopame windows. Documents and the home database live in the Dopame application data directory.

## Build

Install Bun 1.4.5 and acdev 1.2.3, then run:

```sh
bun install --frozen-lockfile
bun run build
```

The first build downloads the Grist Linux x86-64 image and extracts its runtime
with the standalone, checksum-verified Crane tool. This step works on macOS and
Linux without Docker and reuses `runtime/` on later builds. It requires access to
GitHub Releases and the container registry. Use `GRIST_RUNTIME_IMAGE` to select
an accessible registry mirror of the same image when needed.

The installed app starts Grist with the bundled Node binary, upstream SQLite
driver, and upstream Pyodide formula engine. The Dopame window loads the editor
from `http://acde.local` through the Bun backend. HTTP requests, downloads, and
WebSocket connections reach the same Grist process across windows. Run the
packaged backend on Linux x86-64 with a glibc version compatible with the
bundled SQLite binding.

## macOS development

Run `bun run dev` to open Grist in a local Dopame development desktop. The first
run downloads a matching Node.js 22 runtime and the official macOS SQLite
binding. The development window uses native macOS Grist and stores documents in
`.grist-dev/dopame/data/`. On Linux, `bun run dev` opens the packaged runtime
through acdev.

To use the browser preview on macOS, run `bun run dev --browser`. Existing browser
preview documents stay in `.grist-dev/data/`. For automation, use
`bun run dev --headless` for the Dopame window or
`bun run dev --browser --headless` for the browser backend alone.
The files under `.grist-dev/` are excluded from the Dopame package.

## Dopame acceptance

On the Linux target, open Grist from the Dopame desktop. The window uses a local
profile shared by this app’s windows. Create a document from Home, select
**Open in New Window**, and verify that
editing a numeric cell updates its formula result in both windows. Close and
reopen the app to confirm that the data, saved sort, and filter settings persist.
Import a CSV and use Grist’s XLSX export, then check the downloaded file.

A headless acdev desktop test on macOS with native Grist created a document in the
window, opened it in a second window, and verified that the second window
rendered a row written from the first. A second window test imported a CSV
through the file picker. The HTTP proxy served an XLSX download in an
integration test. Run full acceptance on the Linux Dopame target with the
packaged runtime.

## Accessibility for Dopame AI Operator (总管能操作)

`public/grist-window.mjs` continuously enhances Grist's DOM via a `MutationObserver`
so that icon-only `<div>` controls (Undo, Redo, Share & Export, Add New, Add Column,
Sort & Filter, Save/Revert View, Panel toggles, and any icon element with a `title`
attribute) expose semantic `role="button"`, `tabindex="0"`, and readable `aria-label`
names. All Dopame extension controls use native `<nav>`, `<button>`, `<dialog>`,
`<label>`, `<select>`, `<input>`, and `role="status"` live status announcements
instead of `alert()` / `confirm()` / `prompt()`.

## Dopame OS New Features

When a Grist document is open, a compact **Tools** capsule (`<nav aria-label="Dopame Grist Tools">`)
appears at the bottom-right corner. Clicking **Tools** opens a clean popover menu with
**Open in New Window** plus four new features not available in standalone upstream Grist Core:

### 1. Local Document Snapshots & One-Click Restore (`Snapshots`)
- **Purpose**: Standalone Grist Core disables document snapshots unless an external S3/MinIO
  snapshot store is configured. This feature adds zero-config local `.grist` snapshots stored
  under `ACDE_APP_DATA/dopame-snapshots/<docId>/` via the Bun backend (`/_dopame/api/docs/:docId/snapshots`),
  allowing users to checkpoint work before risky edits and restore any snapshot as a new document.
- **How to verify**:
  1. Open any Grist document with data and click **Snapshots** in the bottom-right toolbar.
  2. Enter a note (e.g. `Before bulk edit`) and click **Create Snapshot**; confirm the snapshot
     appears in the list with timestamp and size.
  3. Modify or delete rows in the document, reopen **Snapshots**, and click **Restore Copy** on
     the saved snapshot.
  4. Verify Grist imports the snapshot as a new document and opens it with the original data intact.

### 2. Formula Assistant & Formula Audit (`Formula Assistant`)
- **Purpose**: Helps users create Python formula columns without memorizing Grist syntax and
  lists all existing formula columns in the active table for quick auditing.
- **How to verify**:
  1. Open a document containing numeric columns (e.g. `Price` and `Qty`) and click **Formula Assistant**.
  2. Choose a table, select a template (e.g. `Multiply ($A * $B)`), pick Column A and Column B,
     enter a new column name (e.g. `Subtotal`), and click **Add Formula Column**.
  3. Confirm the new formula column appears in the table, calculates results automatically via
     Pyodide, and is listed under **Existing Formulas**.

### 3. Data Quality Profiler & Markdown Report (`Data Quality`)
- **Purpose**: Profiles any table in the open document for missing values, missing percentage,
  unique/duplicate counts, formula error cells, and numeric summary statistics (`min`, `max`, `avg`, `sum`),
  with one-click Markdown report export.
- **How to verify**:
  1. Open a document with at least one table and click **Data Quality**.
  2. Select a table and confirm the summary table shows row count, empty count, missing %,
     duplicates, formula errors, and numeric statistics.
  3. Click **Export Markdown Report** and verify the saved `.md` file contains the Markdown summary table.

### 4. JSON Array Import & Markdown / JSON Table Export (`JSON / Markdown`)
- **Purpose**: Upstream Grist imports CSV/XLSX and exports CSV/TSV/DSV/XLSX, but does not natively
  import JSON arrays or export tables as GitHub-Flavored Markdown or JSON. This tool infers column
  types (`Text`, `Numeric`, `Bool`) from a JSON array to create a new table, and exports any table
  to `.md` or `.json`.
- **How to verify**:
  1. Open a document and click **JSON / Markdown**.
  2. Paste a JSON array (e.g. `[{"Item":"Apple","Price":12.5,"Qty":4},{"Item":"Book","Price":30,"Qty":2}]`),
     enter a table name, and click **Import JSON as New Table**; verify the new table and rows appear in Grist.
  3. Select a table under **Export Table**, click **Export Markdown** or **Export JSON**, and verify
     the saved `.md` (GFM table) or `.json` file matches the table data.

Upstream notices are in [LICENSE.txt](LICENSE.txt) and [NOTICE.txt](NOTICE.txt).
