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

Upstream notices are in [LICENSE.txt](LICENSE.txt) and [NOTICE.txt](NOTICE.txt).
