// `npm run dev`. The portless proxy listens on every network interface, and in development the app
// serves the raw licensed profiles of a local GRID cache. So with a cache present the server is
// bound to this machine only; without one it runs behind portless as usual.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const cacheDir = path.resolve(process.env.SIGHTLINE_DATA_DIR ?? ".grid-cache");
const hasRawData = existsSync(path.join(cacheDir, "catalog.json"));

if (hasRawData) console.log("Local GRID cache found: serving on 127.0.0.1 only, without portless.");
const child = hasRawData
  ? spawn(process.execPath, [path.join("node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1"], { stdio: "inherit" })
  : spawn("portless next dev", { stdio: "inherit", shell: true });

child.on("exit", (code) => process.exit(code ?? 1));
