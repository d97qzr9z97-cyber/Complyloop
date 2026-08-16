import { describe, expect, test } from "vitest";
import { DocumentsFile, mergeDocumentEntries } from "../src/documents.js";

describe("DocumentsFile", () => {
  test("accepts a valid document-states file", () => {
    expect(
      DocumentsFile.parse({
        client: "acme-fintech",
        assessed_at: "2026-07-21T00:00:00.000Z",
        documents: {
          "ai-governance-policy": "satisfied",
          "impact-assessment": "partial",
        },
      }),
    ).toBeTruthy();
  });

  test("rejects an unknown artifact type", () => {
    expect(
      DocumentsFile.safeParse({
        client: "acme-fintech",
        assessed_at: "2026-07-21T00:00:00.000Z",
        documents: { "not-an-artifact": "satisfied" },
      }).success,
    ).toBe(false);
  });

  test("rejects an invalid state", () => {
    expect(
      DocumentsFile.safeParse({
        client: "acme-fintech",
        assessed_at: "2026-07-21T00:00:00.000Z",
        documents: { "ai-governance-policy": "maybe" },
      }).success,
    ).toBe(false);
  });

  test("preserves per-control verdicts for analyzed documents", () => {
    const parsed = DocumentsFile.parse({
      client: "acme-fintech",
      assessed_at: "2026-07-21T00:00:00.000Z",
      documents: {
        "impact-assessment": {
          state: "partial",
          provenance: "analyzed",
          judgement: {
            analyzer: "lexical",
            prompt_version: "v1",
            rubric_version: "v1",
            output_hash: `sha256:${"a".repeat(64)}`,
            judged_at: "2026-07-21T00:00:00.000Z",
          },
          per_control: { "SDAIA-PD-14": "satisfied" },
        },
      },
    });
    expect(parsed.documents["impact-assessment"]?.per_control).toEqual({
      "SDAIA-PD-14": "satisfied",
    });
  });

  test("human document verdict outranks analyzed verdict", () => {
    const analyzed = {
      state: "partial" as const,
      provenance: "analyzed" as const,
      judgement: {
        analyzer: "lexical",
        prompt_version: "v1",
        rubric_version: "v1",
        output_hash: `sha256:${"a".repeat(64)}`,
        judged_at: "2026-07-21T00:00:00.000Z",
      },
      evidence: [],
    };
    const human = {
      state: "satisfied" as const,
      provenance: "human" as const,
      reviewer: "reviewer@example.test",
      reviewed_at: "2026-07-21T00:00:00.000Z",
      evidence: [],
    };
    expect(mergeDocumentEntries(analyzed, human)).toBe(human);
    expect(mergeDocumentEntries(human, analyzed)).toBe(human);
  });
});
