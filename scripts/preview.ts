import { join } from "node:path";
import { startGrist } from "../src/server";

const [runtime, node, ...options] = Bun.argv.slice(2);
const data = join(import.meta.dir, "../.grist-dev/data");
const { address, processHandle } = await startGrist(runtime, node, data);
processHandle.ref();
console.log(`Grist is running at ${address}`);
if (!options.includes("--headless")) Bun.spawnSync(["/usr/bin/open", address]);
process.exitCode = await processHandle.exited;
