import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { generateEvidence, evidenceIndex } from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const packOf = (p: string) =>
  FrameworkPack.parse(JSON.parse(readFileSync(join(root, p), "utf-8")));

const sdaia = packOf("frameworks/sdaia/controls/sdaia-ethics.json");
const pdplIr = packOf("frameworks/pdpl-ir/controls/pdpl-ir.json");
const cbuae = packOf("frameworks/cbuae-ai/controls/cbuae-ai.json");

const opts = (pack: typeof sdaia, over: Partial<Parameters<typeof generateEvidence>[0]> = {}) => ({
  pack,
  client: "Acme",
  generatedAt: "2026-12-13",
  tool_version: "0.4.0",
  ...over,
});

describe("generateEvidence — deterministic drafts from a pack", () => {
  test("is byte-identical across runs", async () => {
    const a = await generateEvidence(opts(sdaia));
    const b = await generateEvidence(opts(sdaia));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("covers every document-sourced control in the pack", async () => {
    for (const pack of [sdaia, pdplIr, cbuae]) {
      const result = await generateEvidence(opts(pack));
      const covered = new Set(result.artifacts.flatMap((a) => a.controls));
      const documentControls = pack.controls.filter((c) => c.evidence_source === "document");
      for (const c of documentControls) expect(covered.has(c.id)).toBe(true);
      expect(result.uncovered_controls).toEqual([]);
    }
  });

  test("does not generate artifacts the pack never requires", async () => {
    const result = await generateEvidence(opts(cbuae));
    const types = result.artifacts.map((a) => a.artifact_type);
    // CBUAE maps no control to the training rubric; asking for one would be noise.
    expect(types).not.toContain("training-record");
    expect(types).toContain("ai-governance-policy");
  });

  test("orders the highest-weight artifact first", async () => {
    const result = await generateEvidence(opts(cbuae));
    const weights = result.artifacts.map((a) =>
      cbuae.controls.filter((c) => a.controls.includes(c.id)).reduce((s, c) => s + c.weight, 0),
    );
    for (let i = 1; i < weights.length; i += 1) expect(weights[i - 1]!).toBeGreaterThanOrEqual(weights[i]!);
  });

  test("a generated artifact is marked DRAFT and requires a named approver", async () => {
    const result = await generateEvidence(opts(pdplIr));
    for (const artifact of result.artifacts) {
      expect(artifact.markdown).toContain("— DRAFT");
      expect(artifact.markdown).toContain("DRAFT — not approved");
      expect(artifact.markdown).toContain("Approved by (name, role)");
      expect(artifact.markdown).toContain("ComplyLoop drafts evidence; it does not certify");
      expect(artifact.markdown).toContain("no model was used");
    }
  });

  test("carries the citation verbatim, so an assessor can check the source", async () => {
    const result = await generateEvidence(opts(pdplIr));
    const breach = result.artifacts
      .flatMap((a) => [a.markdown])
      .find((m) => m.includes("PDPLIR-ART-24"));
    expect(breach).toBeDefined();
    const control = pdplIr.controls.find((c) => c.id === "PDPLIR-ART-24")!;
    expect(breach).toContain(control.citation.section);
    expect(breach).toContain(control.requirement_en);
  });

  test("language discipline (§8.1): the tool's own voice never claims compliance", async () => {
    const result = await generateEvidence(opts(sdaia));
    // Quoted control requirements are transcribed source text (SDAIA's own
    // "is compliant with" wording), so only the generator-authored prose is in
    // scope: strip the requirement table rows before checking.
    const own = result.artifacts
      .flatMap((a) => a.markdown.split("\n"))
      .filter((line) => !line.startsWith("| `"))
      .join("\n")
      .toLowerCase();
    expect(own).not.toContain("compliant");
    expect(own).not.toContain("certified");
    expect(own).toContain("does not certify");
  });

  test("honours a control filter", async () => {
    const result = await generateEvidence(
      opts(pdplIr, { controlIds: ["PDPLIR-ART-24", "PDPLIR-ART-33"] }),
    );
    expect(result.artifacts.flatMap((a) => a.controls).sort()).toEqual([
      "PDPLIR-ART-24",
      "PDPLIR-ART-33",
    ]);
  });

  test("rejects an unparseable generatedAt rather than printing a wrong date", async () => {
    await expect(
      generateEvidence(opts(sdaia, { generatedAt: "yesterday" })),
    ).rejects.toThrow(/ISO date/);
  });

  test("the index lists every artifact file and its controls", async () => {
    const result = await generateEvidence(opts(cbuae));
    const index = JSON.parse(evidenceIndex(result)) as {
      artifacts: { file: string; controls: string[] }[];
      note: string;
    };
    expect(index.artifacts).toHaveLength(result.artifacts.length);
    expect(index.artifacts[0]!.file).toMatch(/\.md$/);
    expect(index.note).toContain("named human approves");
  });
});
