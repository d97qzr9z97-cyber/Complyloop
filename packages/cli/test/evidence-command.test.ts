import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { PACK_PATH } from "@complyloop/framework-pdpl-ir";
import { renderEvidence, runEvidenceCommand } from "../src/evidence-command.js";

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
