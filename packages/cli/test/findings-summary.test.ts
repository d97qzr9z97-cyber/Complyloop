import { describe, expect, test } from "vitest";
import { FindingsFile } from "@complyloop/shared";
import { findingsSummary, renderFindingsSummary, summarizeFindings } from "../src/findings-summary.js";

const baseFile = (): FindingsFile =>
  FindingsFile.parse({
    complyloop_findings: "1.0",
    scan: {
      tool_version: "0.3.1",
      started_at: "2026-07-19T12:00:00.000Z",
      repo_label: "acme/backend",
      commit: "abc123",
      file_count: 120,
      context_included: true,
    },
    systems: [
      {
        id: "sys-1",
        label: "scoring-model",
        kind: "ml_model",
        frameworks_detected: ["sklearn"],
        entry_points: ["src/model.py"],
      },
    ],
    findings: [
      {
        id: "f-001",
        detector: "unlogged-model-call",
        system: "sys-1",
        severity: "high",
        locations: [{ path: "src/api.py", line: 12 }],
        count: 3,
        context: "model.predict(features)",
        data: {},
      },
      {
        id: "f-002",
        detector: "pii-in-prompt",
        severity: "medium",
        locations: [{ path: "src/chat.ts", line: 44 }],
        count: 1,
        data: {},
      },
    ],
    discovered: {
      personal_data: [
        {
          category: "identifiers",
          path: "src/db.ts",
          line: 8,
          match: "email",
          context: "const email = user.email",
        },
      ],
      documents: [
        {
          path: "docs/impact-assessment.md",
          artifact_type: "impact-assessment",
          confidence: "high",
          matched_on: "filename",
          match: "impact-assessment.md",
        },
      ],
      endpoints: [
        {
          method: "POST",
          route: "/api/chat",
          framework: "express",
          path: "src/chat.ts",
          line: 44,
          ai_related: true,
          personal_data_related: true,
          auth_signal: false,
          rate_limit_signal: false,
        },
      ],
    },
  });

describe("summarizeFindings", () => {
  test("counts findings, systems, personal-data signals, and document candidates", () => {
    const counts = summarizeFindings(baseFile());
    expect(counts.repo_label).toBe("acme/backend");
    expect(counts.file_count).toBe(120);
    expect(counts.systems).toBe(1);
    expect(counts.findings).toBe(2);
    expect(counts.findings_by_severity).toEqual({ high: 1, medium: 1 });
    expect(counts.personal_data_signals).toBe(1);
    expect(counts.document_candidates).toBe(1);
    expect(counts.endpoints).toBe(1);
    expect(counts.ai_endpoints).toBe(1);
    expect(counts.personal_data_endpoints).toBe(1);
  });

  test("counts context lines from both findings and personal-data signals", () => {
    const counts = summarizeFindings(baseFile());
    expect(counts.context_included).toBe(true);
    expect(counts.context_lines).toBe(2);
  });

  test("with context stripped, the count is zero and the schema enforces no context", () => {
    const file = baseFile();
    file.scan.context_included = false;
    delete (file.findings[0] as { context?: string }).context;
    delete (file.discovered!.personal_data[0] as { context?: string }).context;

    const counts = summarizeFindings(file);
    expect(counts.context_included).toBe(false);
    expect(counts.context_lines).toBe(0);
  });

  test("tolerates files written before the discovered block existed", () => {
    const file = baseFile();
    delete (file as { discovered?: unknown }).discovered;
    const counts = summarizeFindings(file);
    expect(counts.personal_data_signals).toBe(0);
    expect(counts.document_candidates).toBe(0);
    expect(counts.endpoints).toBe(0);
    expect(counts.context_lines).toBe(1); // only the finding context remains
  });
});

describe("renderFindingsSummary", () => {
  test("states what the file contains", () => {
    const text = renderFindingsSummary(summarizeFindings(baseFile()));
    expect(text).toContain("acme/backend");
    expect(text).toContain("120 file(s)");
    expect(text).toContain("1 AI-enabled area(s)");
    expect(text).toContain("2 potential issue(s) linked to assessment requirements");
    expect(text).toContain("1 possible personal-information signal(s)");
    expect(text).toContain("1 possible governance document(s) found");
    expect(text).toContain(
      "1 application endpoint(s) discovered (1 AI-related, 1 personal-data-related)",
    );
    expect(text).toContain("Source context: 2 line(s)");
  });

  test("states what the file does NOT contain", () => {
    const text = renderFindingsSummary(summarizeFindings(baseFile()));
    expect(text).toContain("What stays private");
    expect(text).toContain("Source code beyond the optional context lines above");
    expect(text).toContain("Full files, credentials, or business logic");
    expect(text).toContain("Any upload, telemetry, or analytics payload");
  });

  test("with context stripped, the wording reflects the zero-context guarantee", () => {
    const file = baseFile();
    file.scan.context_included = false;
    delete (file.findings[0] as { context?: string }).context;
    delete (file.discovered!.personal_data[0] as { context?: string }).context;

    const text = renderFindingsSummary(summarizeFindings(file));
    expect(text).toContain("No source context is included");
    expect(text).toContain("--no-context");
  });
});

describe("findingsSummary", () => {
  test("is the rendered form of summarizeFindings", () => {
    const file = baseFile();
    expect(findingsSummary(file)).toBe(renderFindingsSummary(summarizeFindings(file)));
  });
});
