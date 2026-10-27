import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { detectProjectState, suggestNextStep } from "../src/project-state.js";
import { DocumentsFile } from "@complyloop/shared";

async function scaffold(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-state-"));
  return dir;
}

describe("detectProjectState", () => {
  test("empty project: nothing scanned", async () => {
    const dir = await scaffold();
    try {
      const s = detectProjectState(dir);
      expect(s.scanned).toBe(false);
      expect(s.documentCount).toBe(0);
      expect(s.draftCount).toBe(0);
      expect(s.hasReport).toBe(false);
      expect(suggestNextStep(s)).toBe("complyloop scan .");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("scanned but no documents: suggests assist", async () => {
    const dir = await scaffold();
    try {
      const dot = join(dir, ".complyloop");
      await mkdir(dot, { recursive: true });
      await writeFile(
        join(dot, "findings.json"),
        JSON.stringify({ findings: [{ id: "c1", satisfied_by: {} }] }),
        "utf-8",
      );
      const s = detectProjectState(dir);
      expect(s.scanned).toBe(true);
      expect(s.documentCount).toBe(0);
      expect(suggestNextStep(s)).toContain("assist");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("documents recorded but no report: suggests report", async () => {
    const dir = await scaffold();
    try {
      const dot = join(dir, ".complyloop");
      await mkdir(dot, { recursive: true });
      await writeFile(
        join(dot, "findings.json"),
        JSON.stringify({ findings: [] }),
        "utf-8",
      );
      const docs: DocumentsFile = {
        client: "acme",
        assessed_at: "2026-01-01T00:00:00Z",
        documents: {
          "ai-governance-policy": {
            state: "partial",
            provenance: "declared",
            evidence: [],
          },
        },
      };
      await writeFile(join(dot, "documents.json"), JSON.stringify(docs), "utf-8");
      const s = detectProjectState(dir);
      expect(s.documentCount).toBe(1);
      expect(s.hasReport).toBe(false);
      expect(suggestNextStep(s)).toBe("complyloop report");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("report present: counts drafts and suggests re-running report", async () => {
    const dir = await scaffold();
    try {
      const dot = join(dir, ".complyloop");
      const drafts = join(dot, "drafts");
      await mkdir(drafts, { recursive: true });
      await writeFile(join(dot, "findings.json"), JSON.stringify({ findings: [] }), "utf-8");
      await writeFile(
        join(dot, "documents.json"),
        JSON.stringify({
          client: "acme",
          assessed_at: "2026-01-01T00:00:00Z",
          documents: { "ai-governance-policy": { state: "partial", provenance: "declared", evidence: [] } },
        }),
        "utf-8",
      );
      await writeFile(join(drafts, "ai-governance-policy.md"), "# draft", "utf-8");
      await writeFile(join(dot, "findings-report.html"), "<html></html>", "utf-8");
      const s = detectProjectState(dir);
      expect(s.draftCount).toBe(1);
      expect(s.hasReport).toBe(true);
      expect(suggestNextStep(s)).toBe("complyloop report   # re-run to refresh the latest readiness report");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
