#!/usr/bin/env node
// Launcher for `complyloop`. Prefers the compiled artifact when it exists
// (production / packed installs) and falls back to tsx in the workspace
// so `pnpm --filter @complyloop/cli complyloop` still works without a build.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Node floor, checked HERE and before anything else runs. `engines` in
// package.json is advisory unless the user set engine-strict, so without this
// a Node 18 user gets a syntax or module error from deep inside a dependency
// and no idea why. One plain sentence beats a stack trace.
const MIN_NODE_MAJOR = 20;
const major = Number(process.versions.node.split(".")[0]);
if (Number.isFinite(major) && major < MIN_NODE_MAJOR) {
  console.error(
    `complyloop requires Node ${MIN_NODE_MAJOR} or newer — you are running ${process.versions.node}.\n` +
      `  Install a current Node from https://nodejs.org and run this again.`,
  );
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const built = join(here, "..", "dist", "main.js");

if (existsSync(built)) {
  const result = spawnSync(process.execPath, [built, ...process.argv.slice(2)], {
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}

const tsx = join(here, "..", "node_modules", ".bin", "tsx");
const main = join(here, "..", "src", "main.ts");
const result = spawnSync(tsx, [main, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status ?? 1);
