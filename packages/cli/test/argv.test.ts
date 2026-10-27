import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { FindingsFile } from "@complyloop/shared";
import { FIXTURE_DIR } from "./helpers.js";

/** Argv-layer tests. main.ts has no exports (it runs on import), so the only
 * way to cover flag parsing is to spawn the real CLI. This layer exists
 * because `--no-context` shipped broken: node:util parseArgs has no `--no-x`
 * negation, and every other test set includeContext directly, bypassing argv. */

const run = promisify(execFile);
const MAIN = new URL("../src/main.ts", import.meta.url).pathname;
const TSX = new URL("../node_modules/.bin/tsx", import.meta.url).pathname;

async function scan(args: string[]): Promise<{ stdout: string; out: string }> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-argv-"));
  const out = join(dir, "findings.json");
  const { stdout } = await run(TSX, [MAIN, "scan", FIXTURE_DIR, "--out", out, ...args]);
  return { stdout, out };
}

describe("argv: complyloop scan", () => {
  test("default run includes context lines", async () => {
    const { out } = await scan([]);
    const file = FindingsFile.parse(JSON.parse(await readFile(out, "utf-8")));
    expect(file.scan.context_included).toBe(true);
    expect(file.findings.some((f) => f.context !== undefined)).toBe(true);
  }, 60_000);

  test("--no-context is accepted and strips every context line", async () => {
    const { stdout, out } = await scan(["--no-context"]);
    const file = FindingsFile.parse(JSON.parse(await readFile(out, "utf-8")));

    expect(file.scan.context_included).toBe(false);
    expect(file.findings.filter((f) => f.context !== undefined)).toEqual([]);
    // findings themselves must survive — stripping context is not censoring results
    expect(file.findings.length).toBeGreaterThan(0);
    expect(stdout).toContain("context stripped");
  }, 60_000);

  test("--label is threaded into scan metadata", async () => {
    const { out } = await scan(["--label", "client/repo"]);
    const file = FindingsFile.parse(JSON.parse(await readFile(out, "utf-8")));
    expect(file.scan.repo_label).toBe("client/repo");
  }, 60_000);
});

describe("argv: complyloop report", () => {
  test("default emits a findings-report.html next to the findings file", async () => {
    const { out: findings } = await scan([]);
    const dir = join(findings, "..");
    const { stdout } = await run(TSX, [MAIN, "report", findings]);
    const htmlPath = join(dir, "findings-report.html");
    expect(existsSync(htmlPath)).toBe(true);
    const html = await readFile(htmlPath, "utf-8");
    // scan-only evidence is under-covered → no zone verdict, coverage instead
    expect(html).toContain("Not yet scoreable");
    expect(html).toContain("METHODOLOGY DRAFT");
    expect(html.toLowerCase()).not.toContain("compliant");
    expect(stdout).toContain("html:");
    expect(stdout).toContain(htmlPath);
  }, 60_000);

  test("--out rewrites the destination path", async () => {
    const { out: findings } = await scan([]);
    const dir = await mkdtemp(join(tmpdir(), "complyloop-argv-"));
    const custom = join(dir, "custom-report.html");
    const { stdout } = await run(TSX, [MAIN, "report", findings, "--out", custom]);
    expect(existsSync(custom)).toBe(true);
    expect(stdout).toContain(`html: ${custom}`);
  }, 60_000);
});
