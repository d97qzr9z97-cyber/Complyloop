/** §0 UX — wizard tests. The wizard is the no-args entry point, so its
 *  branching (re-scan vs skip-to-score, and each decline) is the path most
 *  users hit first and the one nothing else covers.
 *
 *  Interactivity is faked through the DI seams `runWizard` already exposes:
 *  a scripted `rl` answers the prompts in order, `openFile` records instead
 *  of spawning a browser, and `engine` is the same fake the scan tests use
 *  so no test ever shells out to `@systima/comply`. */

import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as readline from "node:readline/promises";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runScan } from "../src/index.js";
import { runWizard } from "../src/wizard.js";
import { FIXTURE_DIR, fakeDetection, fakeEngine } from "./helpers.js";

/** A readline stand-in that replays scripted answers and records the prompts
 *  it was asked, so tests can assert on the questions as well as the flow. */
function scriptedRl(answers: string[]): readline.Interface & { prompts: string[] } {
  const prompts: string[] = [];
  let i = 0;
  return {
    prompts,
    question: async (q: string) => {
      prompts.push(q);
      return answers[i++] ?? "n";
    },
    close: () => {},
  } as unknown as readline.Interface & { prompts: string[] };
}

let out: string[];
let writeSpy: { mockRestore: () => void };

beforeEach(() => {
  out = [];
  writeSpy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation(((chunk: unknown) => {
      out.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);
});

afterEach(() => {
  writeSpy.mockRestore();
});

const printed = () => out.join("");

async function tmpDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "complyloop-wizard-"));
}

/** Seed a real findings file so the "existing scan" branch has something to
 *  find, without running the wizard's own scan. */
async function seedFindings(dir: string): Promise<string> {
  // `runScan` writes but does not create parent dirs — the wizard mkdirs
  // before calling it, so the seed has to do the same.
  await mkdir(join(dir, ".complyloop"), { recursive: true });
  const findingsPath = join(dir, ".complyloop", "findings.json");
  await runScan({
    scanPath: FIXTURE_DIR,
    startedAt: "2026-07-19T12:00:00.000Z",
    repoLabel: "acme-fintech",
    includeContext: false,
    engine: fakeEngine([fakeDetection()]),
    outFile: findingsPath,
  });
  return findingsPath;
}

const base = (dir: string) => ({
  scanPath: FIXTURE_DIR,
  findingsPath: join(dir, ".complyloop", "findings.json"),
  plain: true,
  engine: fakeEngine([fakeDetection()]),
  openFile: () => {},
});

describe("runWizard — the no-args guided flow", () => {
  test("declining the first prompt with no prior scan exits without writing anything", async () => {
    const dir = await tmpDir();
    const opts = base(dir);
    await runWizard({ ...opts, rl: scriptedRl(["n"]) });

    expect(printed()).toContain("Nothing to score yet");
    expect(existsSync(opts.findingsPath)).toBe(false);
  });

  test("scan → score → decline report stops after the scorecard", async () => {
    const dir = await tmpDir();
    const opts = base(dir);
    // scan? y · score? y · report? n
    await runWizard({ ...opts, rl: scriptedRl(["y", "y", "n"]) });

    expect(existsSync(opts.findingsPath)).toBe(true);
    const text = printed();
    expect(text).toContain("findings written to");
    expect(text).toContain("Readiness score");
    expect(text).toContain("Skipped report");
    expect(text).not.toContain("report written");
  });

  test("declining the re-scan on an existing findings file skips straight to score", async () => {
    const dir = await tmpDir();
    const findingsPath = await seedFindings(dir);
    const before = await readFile(findingsPath, "utf-8");

    // re-scan? n → (skips to score) score? y · report? n
    const rl = scriptedRl(["n", "y", "n"]);
    await runWizard({ ...base(dir), rl });

    expect(rl.prompts[0]).toContain("Found an existing scan");
    expect(printed()).toContain("Readiness score");
    // the findings file was scored, not overwritten
    expect(await readFile(findingsPath, "utf-8")).toBe(before);
  });

  test("full flow generates a report and opens it when confirmed", async () => {
    const dir = await tmpDir();
    const opened: string[] = [];
    // scan? y · score? y · report? y · open? y
    await runWizard({
      ...base(dir),
      rl: scriptedRl(["y", "y", "y", "y"]),
      openFile: (p) => opened.push(p),
    });

    expect(printed()).toContain("report written");
    expect(opened).toHaveLength(1);
    const [htmlPath = ""] = opened;
    expect(htmlPath).toMatch(/\.html$/);
    expect(existsSync(htmlPath)).toBe(true);
  });

  test("declining the open prompt still leaves the report on disk", async () => {
    const dir = await tmpDir();
    const opened: string[] = [];
    // scan? y · score? y · report? y · open? n
    await runWizard({
      ...base(dir),
      rl: scriptedRl(["y", "y", "y", "n"]),
      openFile: (p) => opened.push(p),
    });

    expect(opened).toHaveLength(0);
    expect(printed()).toMatch(/html: .*\.html/);
  });

  test("empty answers take the Y default — Enter advances the whole flow", async () => {
    const dir = await tmpDir();
    const opened: string[] = [];
    await runWizard({
      ...base(dir),
      rl: scriptedRl(["", "", "", ""]),
      openFile: (p) => opened.push(p),
    });

    expect(printed()).toContain("report written");
    expect(opened).toHaveLength(1);
  });

  test("language discipline (§8.1): the wizard never says 'compliant'", async () => {
    const dir = await tmpDir();
    await runWizard({ ...base(dir), rl: scriptedRl(["y", "y", "n"]) });
    expect(printed().toLowerCase()).not.toContain("compliant");
  });
});
