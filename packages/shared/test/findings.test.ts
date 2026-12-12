import { describe, expect, test } from "vitest";
import { FindingsFile, MAX_CONTEXT_CHARS } from "../src/findings.js";

const validFile = () => ({
  complyloop_findings: "1.0",
  scan: {
    tool_version: "0.1.0",
    started_at: "2026-07-19T10:00:00.000Z",
    repo_label: "acme/backend",
    commit: "abc1234",
    file_count: 1240,
    context_included: true,
  },
  systems: [
    {
      id: "sys-1",
      label: "credit-scoring-v2",
      kind: "ml_model",
      frameworks_detected: ["openai", "sklearn"],
      entry_points: ["src/scoring/model.py"],
    },
  ],
  findings: [
    {
      id: "f-001",
      detector: "unlogged-model-call",
      system: "sys-1",
      severity: "high",
      locations: [{ path: "src/api/score.ts", line: 88 }],
      count: 14,
      context: "openai.chat.completions.create(...)",
      data: {},
    },
  ],
});

describe("FindingsFile", () => {
  test("accepts a valid findings file", () => {
    expect(FindingsFile.parse(validFile())).toBeTruthy();
  });

  test("rejects a finding referencing an unknown system", () => {
    const f = validFile();
    f.findings[0]!.system = "sys-ghost";
    const r = FindingsFile.safeParse(f);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.success ? "" : r.error.issues)).toContain("unknown system");
  });

  test("rejects context when scan declares context_included: false", () => {
    const f = validFile();
    f.scan.context_included = false;
    expect(FindingsFile.safeParse(f).success).toBe(false);
  });

  test("rejects context longer than the trust-boundary limit", () => {
    const f = validFile();
    f.findings[0]!.context = "x".repeat(MAX_CONTEXT_CHARS + 1);
    expect(FindingsFile.safeParse(f).success).toBe(false);
  });

  test("rejects unknown format version", () => {
    const f = validFile();
    (f as Record<string, unknown>)["complyloop_findings"] = "2.0";
    expect(FindingsFile.safeParse(f).success).toBe(false);
  });

  test("accepts discovered endpoints and defaults their risk flags", () => {
    const f = validFile() as Record<string, unknown>;
    f["discovered"] = {
      personal_data: [],
      documents: [],
      endpoints: [
        {
          method: "GET",
          route: "/api/orders",
          framework: "express",
          path: "src/server.ts",
          line: 12,
        },
      ],
    };
    const parsed = FindingsFile.parse(f);
    const eps = parsed.discovered?.endpoints ?? [];
    expect(eps).toHaveLength(1);
    expect(eps[0]).toMatchObject({
      method: "GET",
      route: "/api/orders",
      ai_related: false,
      personal_data_related: false,
      auth_signal: false,
      rate_limit_signal: false,
    });
  });

  test("rejects an endpoint method that is not uppercase", () => {
    const f = validFile() as Record<string, unknown>;
    f["discovered"] = {
      personal_data: [],
      documents: [],
      endpoints: [
        {
          method: "get",
          route: "/api/orders",
          framework: "express",
          path: "src/server.ts",
          line: 12,
        },
      ],
    };
    expect(FindingsFile.safeParse(f).success).toBe(false);
  });
});
