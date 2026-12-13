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
import { KNOWN_FRAMEWORKS, runScan } from "../src/index.js";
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
    // scan? n
    await runWizard({ ...opts, rl: scriptedRl(["n"]) });

    expect(printed()).toContain("Nothing to score yet");
    expect(existsSync(opts.findingsPath)).toBe(false);
  });

  test("scan → score → decline report stops after the scorecard", async () => {
    const dir = await tmpDir();
    const opts = base(dir);
    // scan? y · score? y · GenAI? y · PDPL-IR? y · PDPL? y · NDMO? y
    // · framework (Enter=1) · report? n
    await runWizard({ ...opts, rl: scriptedRl(["y", "y", "y", "y", "y", "y", "", "n"]) });

    expect(existsSync(opts.findingsPath)).toBe(true);
    const text = printed();
    expect(text).toContain("findings written to");
    expect(text).toContain("Readiness");
    expect(text).toContain("Skipped report");
    expect(text).not.toContain("report written");
  });

  test("declining the re-scan on an existing findings file skips straight to score", async () => {
    const dir = await tmpDir();
    const findingsPath = await seedFindings(dir);
    const before = await readFile(findingsPath, "utf-8");

    // re-scan? n → score? y · GenAI? y · PDPL-IR? y · PDPL? y · NDMO? y
    // · framework (Enter=1) · report? n
    const rl = scriptedRl(["n", "y", "y", "y", "y", "y", "", "n"]);
    await runWizard({ ...base(dir), rl });

    expect(rl.prompts[0]).toContain("Found an existing scan");
    expect(printed()).toContain("Readiness");
    // the findings file was scored, not overwritten
    expect(await readFile(findingsPath, "utf-8")).toBe(before);
  });

  test("full flow generates a report and opens it when confirmed", async () => {
    const dir = await tmpDir();
    const opened: string[] = [];
    // scan? y · score? y · GenAI? y · PDPL-IR? y · PDPL? y · NDMO? y
    // · framework (Enter=1) · intake? n · report? y · open? y
    await runWizard({
      ...base(dir),
      rl: scriptedRl(["y", "y", "y", "y", "y", "y", "", "n", "y", "y"]),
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
    // scan? y · score? y · GenAI? y · PDPL-IR? y · PDPL? y · NDMO? y
    // · framework (Enter=1) · intake? n · report? y · open? n
    await runWizard({
      ...base(dir),
      rl: scriptedRl(["y", "y", "y", "y", "y", "y", "", "n", "y", "n"]),
      openFile: (p) => opened.push(p),
    });

    expect(opened).toHaveLength(0);
    expect(printed()).toMatch(/html: .*\.html/);
  });

  test("pressing Enter through the wizard now REACHES the evidence questions", async () => {
    // This assertion is inverted from what it used to be, on purpose.
    //
    // The questionnaire was the only opt-IN step, so Enter used to skip it —
    // and it is the step that takes coverage from ~13% to 100%. Someone
    // pressing Enter through the whole wizard therefore arrived at a withheld
    // score having never been asked the questions that produce one. Defaulting
    // to No optimised for not bothering people, at the cost of the tool never
    // working for the people who did not know to say yes.
    const dir = await tmpDir();
    // Enough Enters to carry past the confirms AND through the questions
    // themselves; scriptedRl falls back to "n" once exhausted.
    await runWizard({ ...base(dir), rl: scriptedRl(Array(16).fill("")) });

    const output = printed();
    expect(output).toContain("This is where most of your score");
    // The preface pays for the flip: it states the cost and the escape before
    // the default commits anyone to anything.
    expect(output).toMatch(/questions, about two minutes/);
    expect(output).toContain("Press q at any point to stop");
    // And it actually entered the questionnaire rather than just advertising it.
    expect(output).toMatch(/Do you have an?/i);
  });

  test("a full Enter-through run still reaches the report", async () => {
    const dir = await tmpDir();
    const opened: string[] = [];
    await runWizard({
      // scan · score · GenAI · PDPL-IR · PDPL · NDMO · framework · questionnaire(n)
      // · intake(n) · report · open — the questionnaire is declined explicitly
      // here so this test stays about the flow reaching the end, not the questions.
      ...base(dir),
      rl: scriptedRl(["", "", "", "", "", "", "", "n", "", "", ""]),
      openFile: (p) => opened.push(p),
    });

    expect(printed()).toContain("report written");
    expect(opened).toHaveLength(1);
  });

  test("language discipline (§8.1): the wizard never says 'compliant'", async () => {
    const dir = await tmpDir();
    await runWizard({ ...base(dir), rl: scriptedRl(["y", "y", "y", "", "n"]) });
    expect(printed().toLowerCase()).not.toContain("compliant");
  });

  test("AI mode is an explicit first-class wizard choice", async () => {
    const dir = await tmpDir();
    let received: { localModel: string | undefined; autonomous: boolean } | undefined;
    await runWizard({
      ...base(dir),
      mode: "ai",
      assist: async (options) => {
        received = { localModel: options.localModel, autonomous: options.autonomous };
        options.out("AI session started");
      },
      rl: scriptedRl([]),
    });

    expect(received).toEqual({ localModel: "qwen3-4b-instruct-q4_k_m", autonomous: true });
    expect(printed()).toContain("AI session started");
  });
});

describe("KNOWN_FRAMEWORKS registry", () => {
  // A typo'd path here compiles, passes typecheck, and only explodes at runtime
  // for whoever picks that framework — the one failure mode where "option N
  // doesn't work" is a real bug rather than a misread. Pin every entry.
  test("every registered pack and intake definition exists on disk and parses", async () => {
    const { readFile } = await import("node:fs/promises");
    const { FrameworkPack } = await import("@complyloop/shared");
    const { IntakeDefinition } = await import("@complyloop/intake");
    for (const f of KNOWN_FRAMEWORKS) {
      expect(existsSync(f.packPath), `${f.id} packPath: ${f.packPath}`).toBe(true);
      // Only packs with business-fact questions ship a definition; SDAIA is
      // entirely artifact-evidenced (§0.5) and correctly has none.
      if (f.intakeDefPath === undefined) continue;
      expect(existsSync(f.intakeDefPath), `${f.id} intakeDefPath: ${f.intakeDefPath}`).toBe(true);
      const pack = FrameworkPack.parse(JSON.parse(await readFile(f.packPath, "utf-8")));
      const def = IntakeDefinition.parse(JSON.parse(await readFile(f.intakeDefPath, "utf-8")));
      // the pair must belong to the same framework — mixing them silently
      // resolves one framework's answers against another's questions
      expect(def.framework, f.id).toBe(pack.framework);
    }
  });

  test("ids and labels are unique, so the picker is unambiguous", () => {
    const ids = KNOWN_FRAMEWORKS.map((f) => f.id);
    const labels = KNOWN_FRAMEWORKS.map((f) => f.label);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("runWizard — framework picker (reaches every shipped pack, not just SDAIA)", () => {
  test("with a single known framework, the picker is skipped entirely (no prompt, no diff for a single-pack world)", async () => {
    const dir = await tmpDir();
    const opts = base(dir);
    const rl = scriptedRl(["y", "y", "y", "n"]); // scan · score · pdpl · report?
    await runWizard({ ...opts, rl, frameworks: [KNOWN_FRAMEWORKS[0]!] });
    expect(rl.prompts[0]).not.toContain("Which framework?");
    expect(rl.prompts[0]).toContain("Scan");
  });

  test("lists every shipped framework and defaults to the first (SDAIA) on Enter", async () => {
    const dir = await tmpDir();
    const opts = base(dir);
    const rl = scriptedRl(["y", "y", "y", "y", "y", "y", "", "n"]);
    await runWizard({ ...opts, rl });
    // located by content, not index — the picker's position in the flow has
    // moved once already (it now follows the scan so it can be scope-informed)
    const pick = rl.prompts.find((p) => p.includes("Which framework?"));
    expect(pick).toBeDefined();
    expect(pick).toContain("SDAIA AI Ethics");
    expect(pick).toContain("PDPL Implementing Regulations");
    expect(pick).toContain("PDPL-KSA");
    expect(printed()).toContain("Scored against SDAIA AI Ethics Principles (2025).");
  });

  test("selecting \"4\" scores against PDPL-KSA instead", async () => {
    const dir = await tmpDir();
    const opts = base(dir);
    // scan? y · score? y · GenAI? y · PDPL-IR? y · PDPL? y · NDMO? y
    // · framework 4 (PDPL-KSA) · report? n. Order: SDAIA, GenAI, PDPL-IR, PDPL-KSA — the Regulation sits
    // next to the Law it implements, so the index is asserted deliberately
    // rather than inferred from a label match alone.
    await runWizard({ ...opts, rl: scriptedRl(["y", "y", "y", "y", "y", "y", "4", "n"]) });
    const text = printed();
    expect(text).toContain("Scored against PDPL-KSA — Personal Data Protection Law.");
    expect(text).toContain("pdpl-ksa@");
  });

  test("an unrecognized choice falls back to the first framework without crashing", async () => {
    const dir = await tmpDir();
    const opts = base(dir);
    await runWizard({ ...opts, rl: scriptedRl(["y", "y", "y", "y", "y", "y", "nope", "n"]) });
    const text = printed();
    expect(text).toContain("unrecognized choice");
    expect(text).toContain("Scored against SDAIA AI Ethics Principles (2025).");
  });
});
