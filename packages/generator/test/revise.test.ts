import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { loadAllRubrics, type ArtifactRubric } from "@complyloop/docanalysis";
import { FrameworkPack } from "@complyloop/shared";
import { buildRevisionPrompt, generateEvidence, reviseArtifacts } from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pack = FrameworkPack.parse(
  JSON.parse(readFileSync(join(root, "frameworks/pdpl-ir/controls/pdpl-ir.json"), "utf-8")),
);

const build = async () => {
  const rubrics = (await loadAllRubrics()) as Record<string, ArtifactRubric>;
  const generated = await generateEvidence({
    pack,
    client: "Acme",
    generatedAt: "2026-12-13",
    tool_version: "0.6.0",
  });
  const artifact = generated.artifacts.find((a) => a.artifact_type === "incident-register")!;
  return { rubrics, artifact, rubric: rubrics["incident-register"]! };
};

describe("reviseArtifacts — the model-driven pass is gated by measurement", () => {
  test("accepts a rewrite only when re-judged coverage improves, and marks it", async () => {
    const { rubrics, artifact, rubric } = await build();
    const cues = rubric.criteria.flatMap((c) => c.cues).join(", ");
    const client = async () =>
      artifact.markdown.replace(
        "## Reviewer checklist",
        `## Completed sections\n\n${cues}\n\n## Reviewer checklist`,
      );

    const revised = await reviseArtifacts({
      artifacts: [artifact],
      rubrics,
      client,
      provider: { transport: "http", target: "https://example.invalid/v1/chat/completions", model: "stub-model" },
      maxPasses: 1,
    });

    const out = revised.artifacts[0]!;
    expect(out.model_assisted).toBe(true);
    expect(out.revision.final_coverage).toBeGreaterThan(out.revision.baseline_coverage);
    expect(out.markdown).toContain("MODEL-ASSISTED — UNREVIEWED");
    expect(out.markdown).toContain("stub-model");
    // The control table and the approval block survive the rewrite.
    expect(out.markdown).toContain("PDPLIR-ART-24");
    expect(out.markdown).toContain("Approved by (name, role)");
  });

  test("rejects a rewrite that drops the approval block", async () => {
    const { rubrics, artifact } = await build();
    const client = async () => artifact.markdown.replace("Approved by (name, role)", "—");
    const revised = await reviseArtifacts({
      artifacts: [artifact],
      rubrics,
      client,
      provider: { transport: "command", target: "/bin/agent" },
      maxPasses: 1,
    });
    const out = revised.artifacts[0]!;
    expect(out.model_assisted).toBe(false);
    expect(out.revision.passes[0]!.rejected_reason).toContain("Approved by (name, role)");
    expect(out.markdown).not.toContain("MODEL-ASSISTED");
  });

  test("rejects a rewrite that changes nothing measurable", async () => {
    const { rubrics, artifact } = await build();
    const client = async () => artifact.markdown;
    const revised = await reviseArtifacts({
      artifacts: [artifact],
      rubrics,
      client,
      provider: { transport: "http", target: "https://example.invalid/v1/chat/completions", model: "stub-model" },
      maxPasses: 1,
    });
    const out = revised.artifacts[0]!;
    expect(out.model_assisted).toBe(false);
    expect(out.revision.passes[0]!.rejected_reason).toContain("did not improve");
  });

  test("a failing model call stops the loop and records why", async () => {
    const { rubrics, artifact } = await build();
    const client = async () => {
      throw new Error("401 unauthorized");
    };
    const revised = await reviseArtifacts({
      artifacts: [artifact],
      rubrics,
      client,
      provider: { transport: "http", target: "https://example.invalid/v1/chat/completions", model: "stub-model" },
      maxPasses: 2,
    });
    const out = revised.artifacts[0]!;
    expect(out.model_assisted).toBe(false);
    expect(out.revision.passes).toHaveLength(1);
    expect(out.revision.passes[0]!.rejected_reason).toContain("401 unauthorized");
  });

  test("with no client the template is untouched", async () => {
    const { rubrics, artifact } = await build();
    const revised = await reviseArtifacts({
      artifacts: [artifact],
      rubrics,
      client: async () => artifact.markdown,
      provider: { transport: "http", target: "https://example.invalid/v1/chat/completions", model: "stub" },
      maxPasses: 0,
    });
    expect(revised.artifacts[0]!.markdown).toBe(artifact.markdown);
    expect(revised.artifacts[0]!.model_assisted).toBe(false);
  });
});

describe("buildRevisionPrompt — the audit trail", () => {
  test("carries the document, the unmet criteria and the anti-fabrication rules", async () => {
    const { artifact, rubric } = await build();
    const prompt = buildRevisionPrompt(artifact, rubric, [
      { id: "IR-01", requirement_en: "Name the filing authority." },
    ]);
    expect(prompt).toContain("Name the filing authority.");
    expect(prompt).toContain("PDPLIR-ART-24");
    expect(prompt).toContain("[NEEDS INPUT: ...]");
    expect(prompt).toContain("Never invent a name, a date, a number");
    expect(prompt).toContain("Never state that the organization is compliant");
    expect(prompt).toContain(artifact.markdown.trim().slice(0, 40));
  });
});
