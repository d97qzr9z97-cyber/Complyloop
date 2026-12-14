import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { PACK_PATH } from "@complyloop/framework-pdpl-ir";
import { modelSendNotice, renderEvidence, runEvidenceCommand } from "../src/evidence-command.js";

const AT = "2026-12-13T00:00:00.000Z";

const outDir = () => mkdtemp(join(tmpdir(), "complyloop-evidence-"));

describe("runEvidenceCommand — drafts on disk, index, summary", () => {
  test("writes one draft per artifact plus an index, all marked DRAFT", async () => {
    const dir = await outDir();
    const result = await runEvidenceCommand({
      packPath: PACK_PATH,
      client: "Acme",
      outDir: dir,
      generatedAt: AT,
      toolVersion: "0.4.0",
    });

    const files = await readdir(dir);
    expect(files).toContain("index.json");
    for (const artifact of result.result.artifacts) expect(files).toContain(artifact.filename);

    const breach = await readFile(join(dir, "incident-register.md"), "utf-8");
    expect(breach).toContain("DRAFT — not approved");
    expect(breach).toContain("PDPLIR-ART-24");
    expect(breach).toContain("Approved by (name, role)");

    const index = JSON.parse(await readFile(join(dir, "index.json"), "utf-8"));
    expect(index.framework).toBe("pdpl-ir");
    expect(index.note).toContain("named human approves");
    expect(index.artifacts).toHaveLength(result.result.artifacts.length);
  });

  test("the summary names the drafts and states they are unfinished", async () => {
    const dir = await outDir();
    const result = await runEvidenceCommand({
      packPath: PACK_PATH,
      outDir: dir,
      generatedAt: AT,
      toolVersion: "0.4.0",
    });
    const text = renderEvidence(result);
    expect(text).toContain("pdpl-ir@2023.2");
    expect(text).toContain("DRAFT");
    expect(text).toContain("A named person must");
    expect(text.toLowerCase()).not.toContain("compliant");
  });

  test("honours a control filter and a missing findings file", async () => {
    const dir = await outDir();
    const result = await runEvidenceCommand({
      packPath: PACK_PATH,
      outDir: dir,
      generatedAt: AT,
      toolVersion: "0.4.0",
      controlIds: ["PDPLIR-ART-24"],
      findingsPath: join(dir, "does-not-exist.json"),
    });
    expect(result.result.artifacts).toHaveLength(1);
    expect(result.result.artifacts[0]!.artifact_type).toBe("incident-register");
    // No findings → no facts block, rather than a fabricated clean scan.
    expect(result.result.artifacts[0]!.markdown).not.toContain("Files scanned");
  });
});

describe("runEvidenceCommand — opt-in model revise", () => {
  test("records the transport, the per-artifact coverage and the assisted flag", async () => {
    const dir = await outDir();
    // A stub that keeps the structure and adds rubric cues as prose, which is
    // what a competent model would do; acceptance is still decided by the judge.
    const result = await runEvidenceCommand({
      packPath: PACK_PATH,
      client: "Acme",
      outDir: dir,
      generatedAt: AT,
      toolVersion: "0.6.0",
      revise: {
        client: async (prompt) => {
          const draft = prompt.slice(prompt.indexOf("# "));
          return draft.replace(
            "## Reviewer checklist",
            "## Completed sections\n\naccess control, retention, breach response, log review, named owner, escalation, incident register, tabletop test\n\n## Reviewer checklist",
          );
        },
        info: { transport: "http", target: "https://example.invalid/v1/chat/completions", model: "stub-model" },
        maxPasses: 1,
      },
    });
    expect(result.revision).toBeDefined();
    expect(result.revision!.transport).toBe("http");
    const index = JSON.parse(await readFile(result.indexPath, "utf-8"));
    expect(index.revision.model).toBe("stub-model");
    expect(index.note).toContain("model-assisted");
    expect(index.artifacts.some((a: { model_assisted: boolean }) => a.model_assisted)).toBe(true);
    expect(renderEvidence(result)).toContain("model transport: http");
  });

  test("the send notice names exactly what leaves the machine", () => {
    const notice = modelSendNotice();
    expect(notice).toContain("No source files and no file contents are sent");
    expect(notice).toContain("scan facts");
  });
});
