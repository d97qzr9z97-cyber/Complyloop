import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { FindingsFile, type FindingsFile as FindingsFileT } from "@complyloop/shared";
import {
  CERTIFY_DISCLAIMER,
  buildCertifyReport,
  renderCertify,
  runCertify,
} from "../src/certify.js";

const tmpDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const findings = (over: Partial<FindingsFileT> = {}): FindingsFileT =>
  FindingsFile.parse({
    complyloop_findings: "1.0",
    scan: {
      tool_version: "0.2.1",
      started_at: "2026-12-13T00:00:00.000Z",
      repo_label: "acme",
      file_count: 10,
      context_included: false,
      detectors_run: [],
    },
    systems: [],
    findings: [],
    ...over,
  });

describe("buildCertifyReport — the whole Saudi stack, as data", () => {
  test("covers every authority a Saudi AI product hits, in order", () => {
    const report = buildCertifyReport(undefined);
    expect(report.steps.map((s) => s.id)).toEqual([
      "company-registration",
      "ai-system-classification",
      "sdaia-ethics",
      "sdaia-genai",
      "pdpl",
      "ndmo-data-governance",
      "data-residency",
      "cybersecurity",
      "sector-regulator",
      "independent-assurance",
      "adoption-maturity",
      "monitor",
    ]);
    expect(report.steps.map((s) => s.authority).join(" ")).toContain("SDAIA");
    expect(report.steps.map((s) => s.authority).join(" ")).toContain("National Cybersecurity Authority");
  });

  test("every step is actionable: trigger, evidence, tool coverage, source and a bounded duration", () => {
    const report = buildCertifyReport(undefined);
    for (const step of report.steps) {
      expect(step.applies_when.length).toBeGreaterThan(20);
      expect(step.why.length).toBeGreaterThan(40);
      expect(step.evidence_needed.length).toBeGreaterThan(0);
      expect(step.complyloop_detail.length).toBeGreaterThan(20);
      expect(step.typical_weeks[0]).toBeGreaterThanOrEqual(1);
      expect(step.typical_weeks[0]).toBeLessThanOrEqual(step.typical_weeks[1]);
      expect(() => new URL(step.official_url)).not.toThrow();
      expect(["mandatory", "conditional", "recommended", "optional"]).toContain(step.requirement);
      expect(["covered", "partial", "not_covered"]).toContain(step.complyloop);
    }
  });

  test("is honest about the gaps that are not shipped packs", () => {
    const report = buildCertifyReport(undefined);
    const ids = report.gaps.map((g) => g.id);
    expect(ids).toContain("ndmo-remaining-domains");
    expect(ids).toContain("official-self-assessment");
    expect(ids).toContain("sector-packs");
    expect(ids).toContain("certification-audit");
    expect(ids).toContain("uae-cbuae");
    for (const gap of report.gaps) {
      expect(gap.how_to_close.length).toBeGreaterThan(30);
      expect(() => new URL(gap.official_url)).not.toThrow();
    }
  });

  test("coverage counts add up and the timelines are stated as elapsed time", () => {
    const report = buildCertifyReport(undefined);
    const c = report.coverage;
    expect(c.total).toBe(report.steps.length);
    expect(c.covered + c.partial + c.not_covered).toBe(c.total);
    expect(c.partial).toBeGreaterThan(0);
    expect(c.not_covered).toBeGreaterThan(0);
    expect(report.timeline.smb_saas_weeks).toEqual([6, 12]);
    expect(report.timeline.regulated_weeks).toEqual([16, 36]);
    expect(report.timeline.note).toContain("not billable effort");
  });

  test("the disclosure says no single licence exists and a tool cannot certify", () => {
    expect(CERTIFY_DISCLAIMER).toContain("No single Saudi AI licence");
    expect(CERTIFY_DISCLAIMER).toContain("cannot register, audit, certify");
  });
});

describe("buildCertifyReport — sizes the system from a findings file", () => {
  test("counts AI systems, generative systems, personal data, endpoints and documents", () => {
    const report = buildCertifyReport(
      findings({
        systems: [
          {
            id: "sys-1",
            label: "support assistant",
            kind: "llm_api",
            frameworks_detected: ["openai"],
            entry_points: ["src/chat.ts"],
          },
          {
            id: "sys-2",
            label: "fraud model",
            kind: "ml_model",
            frameworks_detected: ["sklearn"],
            entry_points: ["src/fraud.py"],
          },
        ],
        discovered: {
          personal_data: [
            { category: "user_records", path: "src/db.ts", line: 4, match: "users" },
          ],
          documents: [
            {
              path: "docs/impact-assessment.md",
              artifact_type: "impact-assessment",
              confidence: "high",
              matched_on: "filename",
              match: "impact-assessment",
            },
          ],
          endpoints: [
            {
              method: "POST",
              route: "/chat",
              framework: "express",
              path: "src/api.ts",
              line: 12,
              ai_related: true,
              personal_data_related: false,
              auth_signal: true,
              rate_limit_signal: false,
            },
          ],
        },
      }),
    );
    expect(report.facts).toEqual({
      scanned: true,
      ai_systems: 2,
      generative_systems: 1,
      personal_data_signals: 1,
      endpoints: 1,
      documents_found: 1,
    });
  });

  test("no findings means no scan claim, never a false clean", () => {
    const report = buildCertifyReport(undefined);
    expect(report.facts.scanned).toBe(false);
    expect(report.facts.ai_systems).toBe(0);
    expect(renderCertify(report)).toContain("no scan found");
  });
});

describe("renderCertify — readable, honest, deterministic", () => {
  test("names every step, the coverage split, the gaps and the next commands", () => {
    const report = buildCertifyReport(findings());
    const text = renderCertify(report, "Acme");
    expect(text).toContain("Path to operate and certify an AI product in Saudi Arabia");
    expect(text).toContain("Client: Acme");
    for (const step of report.steps) expect(text).toContain(step.title);
    expect(text).toContain("Coverage");
    expect(text).toContain("Not covered, and why");
    expect(text).toContain("Typical timeline");
    expect(text).toContain("complyloop scan .");
    expect(text).toContain("complyloop plan");
    expect(text).toContain("not legal advice");
  });

  test("language discipline: never says 'compliant'", () => {
    const text = renderCertify(buildCertifyReport(findings()));
    expect(text.toLowerCase()).not.toContain("compliant");
    expect(text.toLowerCase()).toContain("evidence-readiness");
  });

  test("two builds are byte-identical — no clock or randomness", () => {
    const a = buildCertifyReport(findings());
    const b = buildCertifyReport(findings());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(renderCertify(a)).toBe(renderCertify(b));
  });
});

describe("runCertify — reads the conventional findings file when present", () => {
  test("loads and validates a findings file, and still works when it is absent", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-certify-"));
    tmpDirs.push(dir);
    const path = join(dir, "findings.json");
    await writeFile(path, JSON.stringify(findings()), "utf-8");

    const withFile = await runCertify({ findingsPath: path });
    expect(withFile.report.facts.scanned).toBe(true);

    const withoutFile = await runCertify({ findingsPath: join(dir, "missing.json") });
    expect(withoutFile.report.facts.scanned).toBe(false);
    expect(withoutFile.text).toContain("no scan found");
  });
});
