import { access, mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { gristProxy } from "./proxy";

const runtime = join(import.meta.dir, "../runtime");
let startup: Promise<string> | undefined;
let child: ReturnType<typeof Bun.spawn> | undefined;

const dopameOrigin = "http://acde.local";

async function isGristHealthy(address: string) {
  const status = await fetch(`${address}/api/session/access/active`, { signal: AbortSignal.timeout(1000) })
    .catch(() => undefined);
  await status?.body?.cancel();
  return Boolean(status?.ok);
}

async function readSharedGristAddress(data: string) {
  const stateFile = join(data, "grist-runtime.json");
  try {
    const raw = await readFile(stateFile, "utf8");
    const parsed = JSON.parse(raw) as { address?: unknown };
    if (typeof parsed.address === "string" && parsed.address.startsWith("http://127.0.0.1:")) {
      if (await isGristHealthy(parsed.address)) return parsed.address;
    }
  } catch {}
  return undefined;
}

async function withStartLock<T>(data: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(data, { recursive: true });
  const lockFile = join(data, "grist-start.lock");
  const deadline = Date.now() + 45_000;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  while (!handle) {
    try {
      handle = await open(lockFile, "wx");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST" || Date.now() >= deadline) {
        // Stale lock recovery: if another backend crashed while holding the lock.
        await rm(lockFile, { force: true }).catch(() => {});
        if (Date.now() >= deadline) throw error;
      }
      await Bun.sleep(150);
    }
  }
  try {
    return await fn();
  } finally {
    await handle.close().catch(() => {});
    await rm(lockFile, { force: true }).catch(() => {});
  }
}

// acdev virtualizes listen() in the Bun backend. Get a real loopback port
// from the same standalone Node executable that will run Grist.
async function allocateLoopbackPort(node: string) {
  const probe = Bun.spawn([node, "-e", `
    const server = require("node:net").createServer();
    server.listen(0, "127.0.0.1", () => {
      console.log(server.address().port);
      server.close();
    });
  `], { stdout: "pipe", stderr: "inherit" });
  const port = Number((await new Response(probe.stdout).text()).trim());
  if (await probe.exited || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Could not allocate a Grist port.");
  }
  return port;
}

export async function startGrist(runtime: string, node: string, data: string, publicOrigin?: string) {
  const grist = join(runtime, "grist");
  const entry = join(grist, "_build/stubs/app/server/server.js");
  await Promise.all([access(node, constants.X_OK), access(entry)]).catch(() => {
    throw new Error("The Grist Linux runtime is missing. Run scripts/stage-runtime.sh before building.");
  });
  const docs = join(data, "docs");
  await mkdir(docs, { recursive: true });
  const port = await allocateLoopbackPort(node);

  const address = `http://127.0.0.1:${port}`;
  const processHandle = Bun.spawn([node, "--disable-proto=delete", entry], {
    cwd: grist,
    env: {
      ...process.env,
      NODE_ENV: "production",
      NODE_PATH: ["_build", "_build/ext", "_build/stubs", "ext/node_modules", join(runtime, "node_modules")].join(":"),
      PORT: String(port),
      APP_HOME_URL: publicOrigin ?? address,
      APP_HOME_INTERNAL_URL: address,
      APP_DOC_INTERNAL_URL: address,
      APP_DOC_URL: publicOrigin ?? address,
      GRIST_HOST: "127.0.0.1",
      GRIST_ORG_IN_PATH: "true",
      GRIST_SERVE_SAME_ORIGIN: "true",
      GRIST_INST_DIR: data,
      GRIST_USER_ROOT: join(data, "user"),
      GRIST_DATA_DIR: docs,
      TYPEORM_DATABASE: join(data, "home.sqlite3"),
      GRIST_SESSION_COOKIE: "dopame_grist",
      GRIST_DEFAULT_EMAIL: "grist@example.invalid",
      GRIST_IN_SERVICE: "true",
      GRIST_RESTART_SHELL: "0",
      GRIST_SANDBOX_FLAVOR: "pyodide",
      GRIST_PYODIDE_SKIP_DENO: "1",
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  processHandle.unref();
  child = processHandle;
  void processHandle.exited.then(() => {
    if (child !== processHandle) return;
    child = undefined;
    startup = undefined;
  });

  try {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      if (processHandle.exitCode !== null) {
        throw new Error(`Grist stopped during startup (exit ${processHandle.exitCode}).`);
      }
      const status = await fetch(`${address}/api/session/access/active`, { signal: AbortSignal.timeout(1000) })
        .catch(() => undefined);
      await status?.body?.cancel();
      if (status?.ok && processHandle.exitCode === null) return { address, processHandle };
      await Bun.sleep(250);
    }
    throw new Error("Grist did not become ready within 45 seconds.");
  } catch (error) {
    processHandle.kill();
    throw error;
  }
}

export function serveDopame(start: () => Promise<string>, dataDir?: string) {
  const getAddress = () => startup ??= start().catch(error => {
    startup = undefined;
    throw error;
  });
  return Bun.serve({
    port: 3000,
    idleTimeout: 60,
    ...gristProxy(getAddress, dopameOrigin, dataDir, () => {
      if (!child) startup = undefined;
    }),
  });
}

export async function launchWindowGrist(runtime: string, node: string, data: string) {
  const existing = await readSharedGristAddress(data);
  if (existing) return existing;
  return withStartLock(data, async () => {
    const shared = await readSharedGristAddress(data);
    if (shared) return shared;
    const { address, processHandle } = await startGrist(runtime, node, data, dopameOrigin);
    await writeFile(
      join(data, "grist-runtime.json"),
      JSON.stringify({ address, pid: processHandle.pid, startedAt: new Date().toISOString() }),
    );
    return address;
  });
}

function stop() {
  child?.kill();
}

process.once("SIGTERM", () => { stop(); process.exit(143); });
process.once("SIGINT", () => { stop(); process.exit(130); });
process.once("exit", stop);

if (import.meta.main) {
  const data = process.env.ACDE_APP_DATA;
  serveDopame(async () => {
    if (process.platform !== "linux" || process.arch !== "x64") {
      throw new Error("此安装包的 Grist 后端需要 Linux x86-64。Mac 上请在项目目录运行 bun run dev。");
    }
    if (!data) throw new Error("Dopame did not provide ACDE_APP_DATA.");
    return launchWindowGrist(runtime, join(runtime, "bin/node"), data);
  }, data);
}
