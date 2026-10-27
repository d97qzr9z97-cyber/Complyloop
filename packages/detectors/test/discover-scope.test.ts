import { describe, expect, test } from "vitest";
import {
  discoverDocuments,
  discoverPersonalData,
  extractHeadings,
  type ScannedFile,
} from "../src/index.js";

const files = (map: Record<string, string>): ScannedFile[] =>
  Object.entries(map).map(([path, content]) => ({ path, content }));

describe("discoverPersonalData", () => {
  test("finds direct identifiers, contact data and auth infrastructure", () => {
    const src = files({
      "src/models/user.ts": [
        "export interface User {",
        "  nationalId: string;",
        "  email: string;",
        "}",
      ].join("\n"),
      "src/auth.ts": "import NextAuth from 'next-auth';",
    });
    const { categories, signals } = discoverPersonalData(src);
    expect(categories).toContain("identifiers");
    expect(categories).toContain("contact_data");
    expect(categories).toContain("authentication");
    // every signal carries where it came from, so the client can check us
    for (const s of signals) {
      expect(s.path).toBeTruthy();
      expect(s.line).toBeGreaterThan(0);
    }
  });

  test("finds Arabic personal-data terms, not just English", () => {
    const src = files({ "src/i18n/ar.ts": "export const ar = { label: 'رقم الجوال' };" });
    expect(discoverPersonalData(src).categories).toContain("contact_data");
  });

  test("recognizes third-party processors of personal data", () => {
    const src = files({ "server/billing.js": "const r = await fetch('https://api.stripe.com/v1/customers');" });
    expect(discoverPersonalData(src).categories).toContain("third_party_processor");
  });

  test("special categories (biometric, health) are called out separately", () => {
    const src = files({
      "src/a.ts": "const faceRecognition = true;",
      "src/b.ts": "const medicalRecord = load();",
    });
    const cats = discoverPersonalData(src).categories;
    expect(cats).toContain("special_category");
    expect(cats).toContain("health_data");
  });

  test("one signal per file per category — a hot table does not drown the evidence", () => {
    const src = files({
      "src/db.ts": Array.from({ length: 50 }, () => "db.collection('users').find();").join("\n"),
    });
    const { signals } = discoverPersonalData(src);
    expect(signals.filter((s) => s.category === "user_records")).toHaveLength(1);
  });

  test("vendored and build trees are ignored", () => {
    const src = files({
      "node_modules/pkg/index.js": "const email = 1; const nationalId = 2;",
      "dist/bundle.js": "const email = 1;",
    });
    expect(discoverPersonalData(src).signals).toEqual([]);
  });

  test("finding nothing yields NO signals — and that is explicitly not a verdict", () => {
    // The absence of signals must never be read as "no personal data"; the scope
    // advisor still proposes PDPL as applying. This test pins the shape only.
    const src = files({ "src/math.ts": "export const add = (a: number, b: number) => a + b;" });
    const out = discoverPersonalData(src);
    expect(out.signals).toEqual([]);
    expect(out.categories).toEqual([]);
  });
});

describe("discoverDocuments", () => {
  test("matches policy-shaped filenames to artifact types", () => {
    const found = discoverDocuments([
      "docs/ai-governance-policy.md",
      "docs/impact-assessment.pdf",
      "policies/privacy-policy.md",
      "compliance/vendor-register.docx",
      "docs/incident-log.md",
    ]);
    const byType = Object.fromEntries(found.map((f) => [f.artifact_type, f.path]));
    expect(byType["ai-governance-policy"]).toBe("docs/ai-governance-policy.md");
    expect(byType["impact-assessment"]).toBe("docs/impact-assessment.pdf");
    expect(byType["data-protection-record"]).toBe("policies/privacy-policy.md");
    expect(byType["vendor-register"]).toBe("compliance/vendor-register.docx");
    expect(byType["incident-register"]).toBe("docs/incident-log.md");
  });

  test("a doc-shaped name inside docs/ or policies/ scores higher than one adrift", () => {
    const inDir = discoverDocuments(["docs/privacy-policy.md"])[0]!;
    const adrift = discoverDocuments(["misc/privacy-policy.md"])[0]!;
    expect(inDir.confidence).toBe("high");
    expect(adrift.confidence).toBe("medium");
  });

  test("falls back to headings when the filename says nothing", () => {
    const found = discoverDocuments(["docs/notes-2024.md"], {
      "docs/notes-2024.md": ["Personal Data Impact Assessment", "Scope"],
    });
    expect(found).toHaveLength(1);
    expect(found[0]!.artifact_type).toBe("impact-assessment");
    expect(found[0]!.matched_on).toBe("heading");
  });

  test("negative: README, LICENSE and code docs are never artifacts", () => {
    expect(
      discoverDocuments(["README.md", "LICENSE", "CONTRIBUTING.md", "docs/api.md", "SECURITY.md"]),
    ).toEqual([]);
  });

  test("negative: non-document extensions and vendored trees are skipped", () => {
    expect(
      discoverDocuments(["src/privacy-policy.ts", "node_modules/x/docs/privacy-policy.md"]),
    ).toEqual([]);
  });

  test("a DPIA is not swallowed by the generic policy matcher", () => {
    const found = discoverDocuments(["docs/dpia.md"]);
    expect(found[0]!.artifact_type).toBe("impact-assessment");
  });

  test("extractHeadings pulls markdown headings in order", () => {
    const md = ["# Privacy Policy", "some text", "## Scope", "### Detail"].join("\n");
    expect(extractHeadings(md)).toEqual(["Privacy Policy", "Scope", "Detail"]);
  });
});
