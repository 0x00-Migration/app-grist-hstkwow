import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const project = join(import.meta.dir, "..");
const dev = join(project, ".grist-dev", "dopame");
const app = join(dev, "app");
const desktop = join(dev, "desktop");
const [runtime, node] = Bun.argv.slice(2);
const config = await Bun.file(join(project, "acde.config.jsonc")).json();
const data = join(dev, "data");
const server = join(project, "src", "server.ts");
const packageManifest = { private: true, type: "module", packageManager: "bun@1.4.5" };

await Promise.all([
  mkdir(join(app, "public"), { recursive: true }),
  mkdir(desktop, { recursive: true }),
]);
await Promise.all([
  Bun.write(join(app, "package.json"), JSON.stringify({ ...packageManifest, name: config.id })),
  Bun.write(join(app, "acde.config.jsonc"), JSON.stringify({
    ...config,
    backend: { entry: "dev-backend.ts", port: config.backend.port },
  })),
  Bun.write(join(app, "dev-backend.ts"), `
    import { launchWindowGrist, serveDopame } from ${JSON.stringify(server)};
    serveDopame(() => launchWindowGrist(${JSON.stringify(runtime)}, ${JSON.stringify(node)}, ${JSON.stringify(data)}), ${JSON.stringify(data)});
  `),
  copyFile(join(project, "acde.config.schema.json"), join(app, "acde.config.schema.json")),
  copyFile(join(project, "public", "grist-window.mjs"), join(app, "public", "grist-window.mjs")),
  copyFile(join(project, "public", "dopame-tools.mjs"), join(app, "public", "dopame-tools.mjs")),
  Bun.write(join(desktop, "package.json"), JSON.stringify({ ...packageManifest, name: "grist-development-desktop" })),
  Bun.write(join(desktop, "acde.config.jsonc"), JSON.stringify({
    type: "desktop",
    id: "grist-development-desktop",
    label: "Grist Development",
    entry: "index.html",
  })),
  Bun.write(join(desktop, "index.html"), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Grist Development</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: linear-gradient(135deg, #0f172a, #1e293b); color: #f8fafc; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  .card { padding: 24px 32px; border-radius: 16px; background: rgba(255,255,255,.08); backdrop-filter: blur(12px); border: 1px solid rgba(255,255,255,.14); text-align: center; }
  button { padding: 9px 18px; border: 0; border-radius: 10px; background: #16b378; color: #fff; font: 600 14px/1.2 inherit; cursor: pointer; }
  button:hover { background: #129664; }
  p { margin: 10px 0 0; font-size: 12.5px; color: #cbd5e1; min-height: 18px; }
</style>
<div class="card">
  <button type="button">Open Grist</button>
  <p role="status"></p>
</div>
<script type="module" src="./desktop.mjs"></script>
</html>
`),
  Bun.write(join(desktop, "desktop.mjs"), `
    import { open } from "acde:open";

    async function openGrist() {
      try {
        await open(${JSON.stringify(config.id)});
      } catch (error) {
        document.querySelector('[role="status"]').textContent = String(error);
      }
    }

    document.querySelector("button").addEventListener("click", openGrist);
    void openGrist();
  `),
]);
