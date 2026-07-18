#!/usr/bin/env node
// Launcher so `complyloop` works as a normal terminal command.
// The workspace exports TypeScript source directly (no build step), so this
// shells out to the local tsx. Replace with a compiled dist/main.js when the
// CLI is published to npm.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tsx = join(here, "..", "node_modules", ".bin", "tsx");
const main = join(here, "..", "src", "main.ts");

const result = spawnSync(tsx, [main, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status ?? 1);
