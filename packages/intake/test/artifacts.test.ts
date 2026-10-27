import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import {
  QUIT_ARTIFACTS,
  artifactProgress,
  artifactQuestions,
  runArtifacts,
} from "../src/index.js";

/** Artifact-first intake (PLAN §0.5).
 *
 * The rules under test: a declaration is never satisfaction, a skipped
 * question is never a "no", and one answer moving a whole cluster is
 * accounted for explicitly. */

const here = dirname(fileURLToPath(import.meta.url));
const AT = "2026-07-29T00:00:00.000Z";
const load = (rel: string) =>
  FrameworkPack.parse(JSON.parse(readFileSync(join(here, rel), "utf-8")));
const sdaia = load("../../frameworks/sdaia/controls/sdaia-ethics.json");
const pdpl = load("../../frameworks/pdpl-ksa/controls/pdpl-ksa.json");

describe("artifactQuestions — deriving the questionnaire from the packs", () => {
  test("collapses 75 SDAIA controls into a single-digit number of questions", () => {
    const qs = artifactQuestions([sdaia]);
    expect(qs.length).toBeLessThan(12);
    expect(qs.length).toBeGreaterThan(3);
  });

  test("every control that is not pure-scan is reachable from some question", () => {
    const asked = new Set(artifactQuestions([sdaia]).flatMap((q) => q.controls));
    const unreachable = sdaia.controls.filter(
      (c) => !asked.has(c.id) && c.satisfied_by.detectors.length === 0,
    );
    expect(unreachable.map((c) => c.id)).toEqual([]);
  });

  test("orders by the weight riding on the answer, heaviest first", () => {
    const qs = artifactQuestions([sdaia]);
    const weights = qs.map((q) => q.weight);
    expect(weights).toEqual([...weights].sort((a, b) => b - a));
  });

  test("two packs sharing an artifact ask about it once, not twice", () => {
    const both = artifactQuestions([sdaia, pdpl]);
    expect(new Set(both.map((q) => q.artifact)).size).toBe(both.length);

    const shared = both.find((q) => q.artifact === "data-protection-record")!;
    // the cluster spans both frameworks
    expect(shared.controls.some((id) => id.startsWith("SDAIA-"))).toBe(true);
    expect(shared.controls.some((id) => id.startsWith("PDPL-"))).toBe(true);
    // and no control is double-counted
    expect(new Set(shared.controls).size).toBe(shared.controls.length);
  });

  test("both frameworks together stay far under the 78 questions this replaced", () => {
    expect(artifactQuestions([sdaia, pdpl]).length).toBeLessThan(15);
  });

  test("discovered files are attached to their artifact, never answered for the client", async () => {
    const qs = artifactQuestions([sdaia], [
      { artifact_type: "impact-assessment", path: "docs/impact.md" },
    ]);
    const impact = qs.find((q) => q.artifact === "impact-assessment")!;
    expect(impact.discovered).toEqual(["docs/impact.md"]);

    // A discovered candidate is a QUESTION, never a satisfied control (§9):
    // walking without answering leaves it unanswered despite the discovery.
    const result = await runArtifacts({
      questions: qs,
      client: "acme",
      assessedAt: AT,
      ask: async () => undefined,
    });
    expect(result.documents.documents["impact-assessment"]).toBeUndefined();
    expect(result.unanswered).toContain("impact-assessment");
  });
});

describe("runArtifacts — a declaration is never satisfaction", () => {
  const questions = artifactQuestions([sdaia]);

  test("'yes' records partial, never satisfied", async () => {
    const result = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      ask: async () => "1",
    });
    const states = Object.values(result.documents.documents).map((e) => e!.state);
    expect(states.length).toBe(questions.length);
    expect(states.every((s) => s === "partial")).toBe(true);
    expect(states).not.toContain("satisfied");
  });

  test("'no' records open — an answered gap, distinct from an unasked one", async () => {
    const result = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      ask: async () => "2",
    });
    expect(Object.values(result.documents.documents).every((e) => e!.state === "open")).toBe(true);
    expect(result.unanswered).toEqual([]);
  });

  test("skipping records nothing at all — not a 'no'", async () => {
    const result = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      ask: async () => undefined,
    });
    expect(result.documents.documents).toEqual({});
    expect(result.unanswered).toHaveLength(questions.length);
    expect(result.answeredNow).toBe(0);
  });

  test("an unrecognized keystroke is discarded, never guessed", async () => {
    const result = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      ask: async () => "banana",
    });
    expect(result.documents.documents).toEqual({});
  });

  test("quitting keeps what was answered and stops", async () => {
    const result = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      ask: async (p) => (p.index <= 2 ? "1" : QUIT_ARTIFACTS),
    });
    expect(result.stoppedEarly).toBe(true);
    expect(Object.keys(result.documents.documents)).toHaveLength(2);
  });

  test("resuming keeps prior answers and skips them", async () => {
    const first = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      ask: async (p) => (p.index <= 2 ? "1" : QUIT_ARTIFACTS),
    });
    const seen: string[] = [];
    const second = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      existing: first.documents,
      skipAnswered: true,
      ask: async (p) => {
        seen.push(p.question.artifact);
        return "2";
      },
    });
    expect(seen).toHaveLength(questions.length - 2);
    expect(second.unanswered).toEqual([]);
    // the first two answers survive untouched
    for (const [k, v] of Object.entries(first.documents.documents))
      expect(second.documents.documents[k as keyof typeof second.documents.documents]).toEqual(v);
  });

  test("the caller supplies the timestamp — nothing here reads the clock", async () => {
    const result = await runArtifacts({
      questions,
      client: "acme",
      assessedAt: AT,
      ask: async () => "1",
    });
    expect(result.documents.assessed_at).toBe(AT);
  });

  test("each question says how many controls its answer moves", () => {
    for (const q of questions) {
      expect(q.controls.length).toBeGreaterThan(0);
      expect(q.weight).toBeGreaterThan(0);
      expect(q.description).not.toBe("");
    }
    // the heaviest cluster is load-bearing enough to be worth itemizing
    expect(questions[0]!.controls.length).toBeGreaterThan(5);
  });
});

describe("artifactProgress", () => {
  const questions = artifactQuestions([sdaia]);

  test("counts nothing answered without a documents file", () => {
    expect(artifactProgress(questions, undefined)).toEqual({
      answered: 0,
      total: questions.length,
    });
  });

  test("counts only artifacts this questionnaire actually asks about", () => {
    const progress = artifactProgress(questions, {
      client: "acme",
      assessed_at: AT,
      documents: {
        [questions[0]!.artifact]: { state: "partial", provenance: "declared", evidence: [] },
        "vendor-register": { state: "partial", provenance: "declared", evidence: [] },
      },
    });
    // vendor-register is a PDPL artifact — not asked when scoring SDAIA alone
    expect(progress.answered).toBe(1);
  });
});
