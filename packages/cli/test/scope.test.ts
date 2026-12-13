import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { FindingsFile, FrameworkPack, type FindingsFile as FindingsFileT } from "@complyloop/shared";
import { KNOWN_FRAMEWORKS, proposeScope, renderScope, type ScopeFrameworkInput } from "../src/index.js";

const packs = Object.fromEntries(
  KNOWN_FRAMEWORKS.map((f) => [f.id, FrameworkPack.parse(JSON.parse(readFileSync(f.packPath, "utf-8")))]),
);

const frameworks = (confirmed?: Record<string, boolean>): ScopeFrameworkInput[] =>
  KNOWN_FRAMEWORKS.map((f) => ({
    id: f.id,
    label: f.label,
    pack: packs[f.id]!,
    applies_when: f.appliesWhen,
    ...(confirmed && f.id in confirmed && { confirmed: confirmed[f.id]! }),
  }));

const findings = (over: Partial<FindingsFileT> = {}): FindingsFileT =>
  FindingsFile.parse({
    complyloop_findings: "1.0",
    scan: {
      tool_version: "0.3.1",
      started_at: "2026-07-25T00:00:00.000Z",
      repo_label: "acme",
      file_count: 10,
      context_included: false,
    },
    systems: [],
    findings: [],
    ...over,
  });

describe("proposeScope — applicability", () => {
  test("an unconditional framework applies with no confirmation needed", () => {
    const sdaia = proposeScope(findings(), frameworks()).frameworks.find((f) => f.id === "sdaia")!;
    expect(sdaia.applies).toBe(true);
    expect(sdaia.basis).toBe("unconditional");
    expect(sdaia.needs_confirmation).toBe(false);
  });

  test("personal-data signals make PDPL applicability EVIDENCED, and name the evidence", () => {
    const withSignals = findings({
      discovered: {
        personal_data: [
          { category: "user_records", path: "src/db.ts", line: 4, match: "collection('users')" },
          { category: "financial_data", path: "src/pay.ts", line: 9, match: "billing_address" },
        ],
        documents: [],
      },
    });
    const pdpl = proposeScope(withSignals, frameworks()).frameworks.find((f) => f.id === "pdpl-ksa")!;
    expect(pdpl.applies).toBe(true);
    expect(pdpl.basis).toBe("evidenced");
    expect(pdpl.reason).toContain("user records");
    expect(pdpl.reason).toContain("financial data");
    expect(pdpl.needs_confirmation).toBe(true);
  });

  // The core safety property of this module.
  test("scanned-but-clean still proposes PDPL as applying — absence of evidence is not evidence of absence", () => {
    const scannedClean = findings({ discovered: { personal_data: [], documents: [] } });
    const pdpl = proposeScope(scannedClean, frameworks()).frameworks.find((f) => f.id === "pdpl-ksa")!;
    expect(pdpl.applies).toBe(true);
    expect(pdpl.basis).toBe("no_signals_found");
    expect(pdpl.reason).toContain("cannot prove their absence");
    expect(pdpl.needs_confirmation).toBe(true);
  });

  test("a findings file with no discovery block says nothing looked — not that nothing was found", () => {
    // Old findings files (and hand-written ones) carry no `discovered` block.
    // Reporting those as "we found no personal data" would be a false clean.
    const pdpl = proposeScope(findings(), frameworks()).frameworks.find((f) => f.id === "pdpl-ksa")!;
    expect(pdpl.applies).toBe(true);
    expect(pdpl.basis).toBe("not_assessed");
    expect(pdpl.reason).toContain("nothing has checked yet");
    expect(pdpl.reason).not.toContain("found no personal-data signals");
  });

  test("only an explicit human 'no' removes a conditional framework from scope", () => {
    const denied = proposeScope(findings(), frameworks({ "pdpl-ksa": false }));
    const pdpl = denied.frameworks.find((f) => f.id === "pdpl-ksa")!;
    expect(pdpl.applies).toBe(false);
    expect(pdpl.needs_confirmation).toBe(false);
  });

  test("generative-AI systems make the GenAI guidelines EVIDENCED and name the system", () => {
    const withLlm = findings({
      systems: [
        {
          id: "sys-1",
          label: "support assistant",
          kind: "llm_api",
          frameworks_detected: ["openai"],
          entry_points: ["src/chat.ts"],
        },
      ],
    });
    const genai = proposeScope(withLlm, frameworks()).frameworks.find((f) => f.id === "sdaia-genai")!;
    expect(genai.applies).toBe(true);
    expect(genai.basis).toBe("evidenced");
    expect(genai.reason).toContain("support assistant");
    expect(genai.needs_confirmation).toBe(true);
  });

  test("a scan with no GenAI still proposes the guidelines — it cannot prove absence", () => {
    const genai = proposeScope(findings(), frameworks()).frameworks.find((f) => f.id === "sdaia-genai")!;
    expect(genai.applies).toBe(true);
    expect(genai.basis).toBe("no_signals_found");
    expect(genai.reason).toContain("cannot prove its absence");
  });

  test("the NDMO standards are proposed until a human confirms government data", () => {
    const ndmo = proposeScope(findings(), frameworks()).frameworks.find((f) => f.id === "ndmo")!;
    expect(ndmo.applies).toBe(true);
    expect(ndmo.basis).toBe("no_signals_found");
    expect(ndmo.reason).toContain("government data");
    expect(ndmo.needs_confirmation).toBe(true);
  });

  test("a human 'no' can remove the NDMO standards from scope", () => {
    const ndmo = proposeScope(findings(), frameworks({ ndmo: false })).frameworks.find(
      (f) => f.id === "ndmo",
    )!;
    expect(ndmo.applies).toBe(false);
    expect(ndmo.needs_confirmation).toBe(false);
  });

  test("the CBUAE pack stays unproposed for a Saudi-only scan", () => {
    const cbuae = proposeScope(findings(), frameworks()).frameworks.find((f) => f.id === "cbuae-ai")!;
    expect(cbuae.applies).toBe(false);
    expect(cbuae.basis).toBe("no_signals_found");
    expect(cbuae.needs_confirmation).toBe(false);
    expect(cbuae.reason).toContain("--pack cbuae-ai");
  });

  test("a UAE signal in the repo label evidences the CBUAE pack", () => {
    const uae = findings({
      scan: {
        tool_version: "0.3.1",
        started_at: "2026-07-25T00:00:00.000Z",
        repo_label: "acme-dubai",
        file_count: 10,
        context_included: false,
        detectors_run: [],
      },
    });
    const cbuae = proposeScope(uae, frameworks()).frameworks.find((f) => f.id === "cbuae-ai")!;
    expect(cbuae.applies).toBe(true);
    expect(cbuae.basis).toBe("evidenced");
    expect(cbuae.reason).toContain("acme-dubai");
    expect(cbuae.needs_confirmation).toBe(false);
  });

  test("an explicit human 'yes' can add the CBUAE pack with no scan signal", () => {
    const cbuae = proposeScope(findings(), frameworks({ "cbuae-ai": true })).frameworks.find(
      (f) => f.id === "cbuae-ai",
    )!;
    expect(cbuae.applies).toBe(true);
  });

  test("a human 'no' removes the CBUAE pack", () => {
    const uae = findings({
      scan: {
        tool_version: "0.3.1",
        started_at: "2026-07-25T00:00:00.000Z",
        repo_label: "acme-dubai",
        file_count: 10,
        context_included: false,
        detectors_run: [],
      },
    });
    const cbuae = proposeScope(uae, frameworks({ "cbuae-ai": false })).frameworks.find(
      (f) => f.id === "cbuae-ai",
    )!;
    expect(cbuae.applies).toBe(false);
  });

  test("the EU AI Act stays unproposed for a scan with no EU signal", () => {
    const eu = proposeScope(findings(), frameworks()).frameworks.find((f) => f.id === "eu-ai-act")!;
    expect(eu.applies).toBe(false);
    expect(eu.basis).toBe("no_signals_found");
    expect(eu.reason).toContain("--pack eu-ai-act");
  });

  test("an EU endpoint evidences the EU AI Act", () => {
    const euFindings = findings({
      discovered: {
        personal_data: [],
        documents: [],
        endpoints: [
          {
            method: "POST",
            route: "/v1/chat",
            framework: "express",
            path: "src/server.ts",
            line: 3,
            ai_related: true,
            personal_data_related: false,
            auth_signal: false,
            rate_limit_signal: false,
          },
        ],
      },
      scan: {
        tool_version: "0.4.0",
        started_at: "2026-07-25T00:00:00.000Z",
        repo_label: "acme-eu-west",
        file_count: 10,
        context_included: false,
        detectors_run: [],
      },
    });
    const eu = proposeScope(euFindings, frameworks()).frameworks.find((f) => f.id === "eu-ai-act")!;
    expect(eu.applies).toBe(true);
    expect(eu.basis).toBe("evidenced");
  });

  test("a human 'no' can remove the GenAI guidelines from scope", () => {
    const denied = proposeScope(findings(), frameworks({ "sdaia-genai": false }));
    const genai = denied.frameworks.find((f) => f.id === "sdaia-genai")!;
    expect(genai.applies).toBe(false);
    expect(genai.needs_confirmation).toBe(false);
  });

  test("dropping PDPL from scope drops its documents and questions from the needs list", () => {
    const both = proposeScope(findings(), frameworks({ "pdpl-ksa": true }));
    const sdaiaOnly = proposeScope(findings(), frameworks({ "pdpl-ksa": false }));
    expect(sdaiaOnly.open_questions).toBeLessThan(both.open_questions);
    expect(sdaiaOnly.documents.need.length).toBeLessThanOrEqual(both.documents.need.length);
  });
});

describe("proposeScope — evidence you have vs need", () => {
  test("a discovered document moves an artifact from 'need' to 'have'", () => {
    const withDoc = findings({
      discovered: {
        personal_data: [],
        documents: [
          {
            path: "docs/impact-assessment.md",
            artifact_type: "impact-assessment",
            confidence: "high",
            matched_on: "filename",
            match: "impact-assessment",
          },
        ],
      },
    });
    const before = proposeScope(findings(), frameworks());
    const after = proposeScope(withDoc, frameworks());
    expect(before.documents.need).toContain("impact-assessment");
    expect(after.documents.need).not.toContain("impact-assessment");
    expect(after.documents.have.map((d) => d.artifact_type)).toContain("impact-assessment");
  });

  test("a document no in-scope pack asks for is not counted as evidence", () => {
    const irrelevant = findings({
      discovered: {
        personal_data: [],
        documents: [
          {
            path: "docs/training-record.md",
            artifact_type: "training-record",
            confidence: "high",
            matched_on: "filename",
            match: "training-record",
          },
        ],
      },
    });
    // SDAIA alone requires training-record; with PDPL denied it is still in scope,
    // so assert the general rule instead against a made-up type.
    const bogus = findings({
      discovered: {
        personal_data: [],
        documents: [
          {
            path: "docs/whatever.md",
            artifact_type: "not-an-artifact-any-pack-wants",
            confidence: "medium",
            matched_on: "filename",
            match: "whatever",
          },
        ],
      },
    });
    expect(proposeScope(bogus, frameworks()).documents.have).toEqual([]);
    expect(proposeScope(irrelevant, frameworks()).documents.have.length).toBeGreaterThan(0);
  });
});

describe("renderScope", () => {
  test("names what applies, what exists, what is missing, and the question count", () => {
    const text = renderScope(proposeScope(findings(), frameworks()));
    expect(text).toContain("What applies to you");
    expect(text).toContain("Evidence you already have");
    expect(text).toContain("none found in this repo");
    expect(text).toContain("Evidence still needed");
    expect(text).toContain("Questions only you can answer");
  });

  test("language discipline (§8.1): never says 'compliant'", () => {
    const text = renderScope(proposeScope(findings(), frameworks()));
    expect(text.toLowerCase()).not.toContain("compliant");
  });
});
