import { describe, expect, test } from "vitest";
import { DocumentsFile } from "../src/documents.js";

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
});
