#!/usr/bin/env node
// Launcher for `complyloop`. Prefers the source entrypoint through tsx in the
// workspace and runs the compiled artifact in production / packed installs.
// The order matters: workspace package `exports` point at `src/*.ts`, and plain
// Node's type stripping resolves `./x.js` specifiers literally — it does not map
// them to `./x.ts`, so `dist/main.js` fails the moment a dependency resolves to
// source. `src/` is not shipped in packed installs, so the tsx branch only fires
// where dev resolution is the point.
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

// Workspace checkout: run the sources via tsx so every workspace package
// resolves from `src/` the same way `pnpm --filter @complyloop/cli complyloop`
// does. Only fires when `src/main.ts` exists, i.e. never in a packed install.
const source = join(here, "..", "src", "main.ts");
if (existsSync(source)) {
  const tsx = join(here, "..", "node_modules", ".bin", "tsx");
  const result = spawnSync(tsx, [source, ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(result.status ?? 1);
}

// Packed / production install: run the compiled build.
const built = join(here, "..", "dist", "main.js");
const result = spawnSync(process.execPath, [built, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status ?? 1);
