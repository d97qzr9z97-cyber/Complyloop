#!/usr/bin/env node
// Launcher for `complyloop`. Prefers the compiled artifact when it exists
// (production / packed installs) and falls back to tsx in the workspace
// so `pnpm --filter @complyloop/cli complyloop` still works without a build.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
