import { mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { DocumentsFile } from "@complyloop/shared";
import { isArtifactType, runDocs } from "../src/docs.js";
import { runScore } from "../src/score.js";

/** `complyloop docs` — the client-facing end of PLAN §6 2.1.
 *
 * What matters here is the seam: a verdict must land in the SAME documents file
 * a declaration writes (§0.3.7), and must then actually move the two numbers
 * when `score` reads it. */

const FIXTURES = fileURLToPath(new URL("../../../e2e/fixtures/acme-fintech/docs/", import.meta.url));
const STRONG = join(FIXTURES, "impact-assessment.final.md");
const WEAK = join(FIXTURES, "impact-assessment.draft.md");
const POLICY = join(FIXTURES, "ai-governance-policy.md");
const AT = "2026-07-29T00:00:00.000Z";

const tmp = async () => mkdtemp(join(tmpdir(), "complyloop-docs-"));

describe("runDocs", () => {
  test("writes a valid documents file the score command can read", async () => {
    const dir = await tmp();
    const documentsPath = join(dir, ".complyloop", "documents.json");
    const result = await runDocs({
      paths: [STRONG, POLICY],
      documentsPath,
      client: "acme",
      analyzedAt: AT,
    });

    expect(result.analyses).toHaveLength(2);
    // runDocs mkdirs its own parent — the trap runScan leaves to callers.
    const onDisk = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(Object.keys(onDisk.documents).sort()).toEqual([
      "ai-governance-policy",
      "impact-assessment",
    ]);
    for (const entry of Object.values(onDisk.documents)) {
      expect(entry!.provenance).toBe("analyzed");
      // §8.3: no verdict without its audit trail.
      expect(entry!.judgement).toBeDefined();
      expect(entry!.judgement!.output_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    }
  });

  test("reports symlinked documents as skipped instead of following them", async () => {
    const dir = await tmp();
    const link = join(dir, "policy.md");
    await symlink(POLICY, link);
    const result = await runDocs({
      paths: [link],
      documentsPath: join(dir, "documents.json"),
      client: "acme",
      analyzedAt: AT,
    });
    expect(result.analyses).toHaveLength(0);
    expect(result.skipped[0]?.reason).toMatch(/symlink|non-regular/i);
  });

  test("a verdict lands on the same channel a declaration wrote to, and replaces it", async () => {
    const dir = await tmp();
    const documentsPath = join(dir, "documents.json");
    // The client declared it; nobody had read it.
    await writeFile(
      documentsPath,
      JSON.stringify({
        client: "acme",
        assessed_at: AT,
        documents: {
          "impact-assessment": { state: "partial", provenance: "declared", evidence: [] },
        },
      }),
    );

    await runDocs({ paths: [WEAK], documentsPath, client: "acme", analyzedAt: AT });
    const after = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    // Reading the thin draft found it does not address the rubric at all.
    expect(after.documents["impact-assessment"]).toMatchObject({
      provenance: "analyzed",
      state: "open",
    });
  });

  test("a human review survives a re-run of the analyzer (§6 2.1)", async () => {
    const dir = await tmp();
    const documentsPath = join(dir, "documents.json");
    await writeFile(
      documentsPath,
      JSON.stringify({
        client: "acme",
        assessed_at: AT,
        documents: {
          "impact-assessment": {
            state: "satisfied",
            provenance: "human",
            reviewer: "A. Reviewer",
            reviewed_at: AT,
          },
        },
      }),
    );
    await runDocs({ paths: [WEAK], documentsPath, client: "acme", analyzedAt: AT });
    const after = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(after.documents["impact-assessment"]!.provenance).toBe("human");
    expect(after.documents["impact-assessment"]!.state).toBe("satisfied");
  });

  test("an unreadable or unclassifiable file is REPORTED, never silently dropped", async () => {
    const dir = await tmp();
    const noise = join(dir, "notes.md");
    await writeFile(noise, "# Sprint notes\n\nWe shipped the login page.\n");
    const pdf = join(dir, "policy.pdf");
    await writeFile(pdf, "%PDF-1.4 not really");

    const result = await runDocs({
      paths: [noise, pdf],
      documentsPath: join(dir, "documents.json"),
      client: "acme",
      analyzedAt: AT,
    });
    expect(result.analyses).toHaveLength(0);
    expect(result.skipped.map((s) => s.path).sort()).toEqual([noise, pdf].sort());
    // A document nobody could look at must not read like one that passed.
    expect(result.summary).toContain("skipped");
    expect(result.summary).toMatch(/no extractor|could not confidently classify/);
  });

  test("--type applies to one document, not a batch", async () => {
    await expect(
      runDocs({
        paths: [STRONG, POLICY],
        documentsPath: join(await tmp(), "documents.json"),
        client: "acme",
        analyzedAt: AT,
        artifactType: "impact-assessment",
      }),
    ).rejects.toThrow(/single document/);
  });

  test("the summary states the checklist is under review and that a human can change it", async () => {
    const result = await runDocs({
      paths: [STRONG],
      documentsPath: join(await tmp(), "documents.json"),
      client: "acme",
      analyzedAt: AT,
    });
    expect(result.summary).toContain("checklist under review");
    expect(result.summary).toContain("a human review can change this result");
    // §8.1 language discipline.
    expect(result.summary.toLowerCase()).not.toContain("compliant");
  });

  test("isArtifactType rejects anything not in §4.3", () => {
    expect(isArtifactType("impact-assessment")).toBe(true);
    expect(isArtifactType("impact assessment")).toBe(false);
    expect(isArtifactType("")).toBe(false);
  });
});

describe("the verdict moves the numbers when score reads it", () => {
  const FINDINGS = fileURLToPath(
    new URL("../../../e2e/fixtures/acme-fintech/", import.meta.url),
  );

  test("a judged gate document caps the CLAIMED score, not just the evidenced one", async () => {
    const { runScan } = await import("../src/scan.js");
    const dir = await tmp();
    const findingsPath = join(dir, "findings.json");
    await runScan({
      scanPath: FINDINGS,
      outFile: findingsPath,
      includeContext: true,
      startedAt: AT,
      repoLabel: "acme-fintech",
    });

    const declaredPath = join(dir, "declared.json");
    await writeFile(
      declaredPath,
      JSON.stringify({
        client: "acme",
        assessed_at: AT,
        documents: {
          "impact-assessment": { state: "partial", provenance: "declared", evidence: [] },
        },
      }),
    );
    const declared = await runScore({ findingsPath, documentsPath: declaredPath, assessedAt: AT });

    // Now a reviewer-grade read of the same artifact, folded into the same file.
    const judgedPath = join(dir, "judged.json");
    await writeFile(judgedPath, await readFile(declaredPath, "utf-8"));
    await runDocs({ paths: [STRONG], documentsPath: judgedPath, client: "acme", analyzedAt: AT });
    const judged = await runScore({ findingsPath, documentsPath: judgedPath, assessedAt: AT });

    // Control-level verdicts are now routed to scoring, so a strong document can
    // improve the controls it actually supports instead of being flattened into
    // one artifact-wide state.
    expect(judged.assessment.score).toBeGreaterThan(declared.assessment.score);
    // But the CLAIMED number drops: a client can no longer assume the gate
    // document would clear once a judge has read it and found it short.
    expect(judged.assessment.self_declared_score!).toBeLessThan(
      declared.assessment.self_declared_score!,
    );
  }, 60_000);
});
