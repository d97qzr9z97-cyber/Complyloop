import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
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

async function runCommand(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout } = await run(TSX, [MAIN, ...args]);
    return { code: 0, stdout, stderr: "" };
  } catch (err: any) {
    return { code: err.code ?? 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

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

describe("argv: bare path entry point", () => {
  const bare = async (path: string): Promise<{ code: number; stdout: string; stderr: string }> => {
    try {
      const { stdout } = await run(TSX, [MAIN, path]);
      return { code: 0, stdout, stderr: "" };
    } catch (err: any) {
      return { code: err.code ?? 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
    }
  };

  test("an existing directory routes to the onboarding home screen (exit 0)", async () => {
    const { code, stdout } = await bare(FIXTURE_DIR);
    expect(code).toBe(0);
    expect(stdout).toContain("Welcome to ComplyLoop");
  }, 60_000);

  test("a lone positional that is not a directory stays an unknown command with a pointed hint", async () => {
    const { code, stdout, stderr } = await bare(join(FIXTURE_DIR, "does-not-exist"));
    expect(code).toBe(1);
    expect(stderr).toContain(`unknown command: ${join(FIXTURE_DIR, "does-not-exist")}`);
    expect(stderr).toContain(`complyloop assist ${join(FIXTURE_DIR, "does-not-exist")}`);
  }, 60_000);
});

describe("argv: per-command help (--help and -h)", () => {
  test("complyloop scan --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["scan", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop scan");
    expect(stdout).toContain("Arguments:");
    expect(stdout).toContain("Options:");
  }, 30_000);

  test("complyloop scan -h prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["scan", "-h"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop scan");
  }, 30_000);

  test("complyloop score --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["score", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop score");
  }, 30_000);

  test("complyloop plan --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["plan", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop plan");
    expect(stdout).toContain("action plan");
  }, 30_000);

  test("complyloop report --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["report", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop report");
  }, 30_000);

  test("complyloop docs --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["docs", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop docs");
  }, 30_000);

  test("complyloop scope --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["scope", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop scope");
  }, 30_000);

  test("complyloop assist --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["assist", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop assist");
  }, 30_000);

  test("complyloop model --help prints usage and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["model", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop model");
    expect(stdout).toContain("Commands:");
  }, 30_000);

  test("complyloop model status --help prints model help and exits 0", async () => {
    const { code, stdout, stderr } = await runCommand(["model", "status", "--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("complyloop model");
  }, 30_000);
});

describe("argv: unknown commands", () => {
  test("an unknown command fails with exit 1 and a pointed hint", async () => {
    const { code, stdout, stderr } = await runCommand(["unknown-command"]);
    expect(code).toBe(1);
    expect(stderr).toContain("unknown command: unknown-command");
  }, 30_000);
});

describe("argv: version consistency", () => {
  test("complyloop --version matches package.json version", async () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf-8"),
    ) as { version: string };
    const { code, stdout, stderr } = await runCommand(["--version"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe(pkg.version);
  }, 30_000);
});

describe("argv: help discoverability in brief", () => {
  test("the main help text mentions the -h/--help flag", async () => {
    const { code, stdout, stderr } = await runCommand(["--help"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("-h");
    expect(stdout).toContain("--help");
    expect(stdout).toContain("any command for details");
  }, 30_000);
});
