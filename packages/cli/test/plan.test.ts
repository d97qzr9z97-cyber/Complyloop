import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { PACK_PATH } from "@complyloop/framework-sdaia";
import { FindingsFile } from "@complyloop/shared";
import { runPlan } from "../src/plan.js";

const AT = "2026-12-13T00:00:00.000Z";

function findings(): FindingsFile {
  return FindingsFile.parse({
    complyloop_findings: "1.0",
    scan: {
      tool_version: "0.3.1",
      started_at: AT,
      repo_label: "acme-smb",
      file_count: 9,
      context_included: true,
    },
    systems: [
      {
        id: "sys-1",
        label: "chat",
        kind: "llm_api",
        frameworks_detected: ["openai"],
        entry_points: ["src/server.ts"],
      },
    ],
    findings: [
      {
        id: "f-001",
        detector: "unlogged-model-call",
        system: "sys-1",
        severity: "high",
        locations: [{ path: "src/server.ts", line: 4 }],
        count: 1,
        context: "client.chat.completions.create(...)",
      },
    ],
    discovered: {
      personal_data: [
        { category: "identifiers", path: "src/server.ts", line: 7, match: "email" },
      ],
      documents: [],
      endpoints: [
        {
          method: "POST",
          route: "/api/chat",
          framework: "express",
          path: "src/server.ts",
          line: 3,
          ai_related: true,
          personal_data_related: true,
          auth_signal: true,
          rate_limit_signal: false,
        },
      ],
    },
  });
}

async function tempFindings(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-plan-"));
  const path = join(dir, "findings.json");
  await writeFile(path, `${JSON.stringify(findings(), null, 2)}\n`, "utf-8");
  return path;
}

describe("runPlan", () => {
  test("writes a plain-language checklist and a machine-readable plan", async () => {
    const findingsPath = await tempFindings();
    const result = await runPlan({
      findingsPath,
      packPath: PACK_PATH,
      client: "Acme SMB",
      assessedAt: AT,
    });

    expect(result.markdown).toContain("# ComplyLoop action plan — Acme SMB");
    expect(result.markdown).toContain("Fix these code issues");
    expect(result.markdown).toContain("unlogged-model-call");
    expect(result.markdown).toContain("Review these endpoints");
    expect(result.markdown).toContain("POST /api/chat");
    expect(result.markdown).toContain("Create or obtain these documents");
    expect(result.markdown).toContain("Governance and process actions");
    expect(result.markdown).toContain("What to run next");
    expect(result.markdown).toContain("methodology DRAFT");

    const onDisk = await readFile(result.outPath, "utf-8");
    expect(onDisk).toBe(result.markdown);
    const json = JSON.parse(await readFile(result.jsonPath, "utf-8")) as {
      code_actions: unknown[];
      endpoint_reviews: unknown[];
      document_actions: unknown[];
      totals: { findings: number; endpoints: number };
    };
    expect(json.code_actions).toHaveLength(1);
    expect(json.endpoint_reviews).toHaveLength(1);
    expect(json.document_actions.length).toBeGreaterThan(0);
    expect(json.totals).toMatchObject({ findings: 1, endpoints: 1 });
  });

  test("an endpoint with no auth or rate-limit signal is called out for review", async () => {
    const findingsPath = await tempFindings();
    const result = await runPlan({ findingsPath, packPath: PACK_PATH, assessedAt: AT });
    expect(result.markdown).toContain("RATE LIMIT NOT FOUND");
    expect(result.markdown).toContain("rate limiting");
  });

  test("--all is accepted as the limit", async () => {
    const findingsPath = await tempFindings();
    const result = await runPlan({
      findingsPath,
      packPath: PACK_PATH,
      assessedAt: AT,
      limit: "all",
    });
    expect(result.markdown).not.toContain("more endpoint(s) hidden");
  });
});
