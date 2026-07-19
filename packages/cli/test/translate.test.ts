import { describe, expect, test } from "vitest";
import {
  collectDetections,
  detectionsToAiFiles,
  detectionsToCallSites,
  detectionsToSystems,
  systemForPath,
  toRepoPath,
} from "../src/index.js";
import { fakeDetection, fakeScanResult } from "./helpers.js";

describe("toRepoPath", () => {
  test("strips the scan path prefix from absolute paths", () => {
    expect(toRepoPath("/repo", "/repo/src/a.ts")).toBe("src/a.ts");
  });
  test("joins and normalizes relative engine paths", () => {
    expect(toRepoPath("/repo", "src/a.ts")).toBe("src/a.ts");
  });
  test("keeps paths outside the repo untouched", () => {
    expect(toRepoPath("/repo", "/elsewhere/a.ts")).toBe("/elsewhere/a.ts");
  });
});

describe("collectDetections", () => {
  test("merges declared-system and undeclared-system detections", () => {
    const result = fakeScanResult([fakeDetection()]);
    result.systems.push({
      systemId: "s1",
      systemName: "declared-one",
      classification: { riskLevel: "high" },
      detections: [fakeDetection({ filePath: "src/other.ts" })],
      complianceResults: [],
      advisoryResults: [],
      classificationMismatches: [],
      findings: [],
      advisoryFindings: [],
      complianceScore: 0,
    });
    expect(collectDetections(result)).toHaveLength(2);
  });
});

describe("detectionsToCallSites", () => {
  const file = (content: string) => [{ path: "src/score.ts", content }];

  test("resolves the REAL invocation line, not the engine's import line", () => {
    // The engine reports lineNumber 13 (the import). The call is on line 4.
    const sites = detectionsToCallSites(
      "/repo",
      [fakeDetection()],
      file(["import OpenAI from 'openai';", "", "const c = new OpenAI();", "await c.chat.completions.create({});"].join("\n")),
    );
    expect(sites).toHaveLength(1);
    expect(sites[0]).toEqual({
      path: "src/score.ts",
      line: 4,
      frameworkId: "openai",
      matchedText: ".chat.completions.create(",
    });
  });

  test("regression: large file with the import far from the call (career-ops shape)", () => {
    // Import line 49, call line 296 — the case that produced 3 false positives.
    const lines = Array.from({ length: 400 }, () => "// filler");
    lines[48] = "import { GoogleGenerativeAI } from '@google/generative-ai';";
    lines[282] = "console.log('Calling Gemini...');";
    lines[295] = "  const result = await model.generateContent([prompt]);";
    const sites = detectionsToCallSites(
      "/repo",
      [fakeDetection({ lineNumber: 49, frameworkId: "google-generativeai" })],
      file(lines.join("\n")),
    );
    expect(sites.map((s) => s.line)).toEqual([296]);
  });

  test("emits one site per invocation in a file", () => {
    const sites = detectionsToCallSites(
      "/repo",
      [fakeDetection()],
      file(["import OpenAI from 'openai';", "a.chat.completions.create({});", "b.embeddings.create({});"].join("\n")),
    );
    expect(sites.map((s) => s.line)).toEqual([2, 3]);
  });

  test("an import with no call produces no site (re-export / type-only import)", () => {
    const sites = detectionsToCallSites(
      "/repo",
      [fakeDetection()],
      file("export type { ChatCompletion } from 'openai/resources';"),
    );
    expect(sites).toEqual([]);
  });

  test("dependency/config detections never produce sites", () => {
    const sites = detectionsToCallSites(
      "/repo",
      [
        fakeDetection({ detectionType: "dependency", filePath: "package.json" }),
        fakeDetection({ detectionType: "config", filePath: "config.yml" }),
      ],
      file("await c.chat.completions.create({});"),
    );
    expect(sites).toEqual([]);
  });

  test("generic members are not treated as invocations (precision guard)", () => {
    const sites = detectionsToCallSites(
      "/repo",
      [fakeDetection()],
      file(["import OpenAI from 'openai';", "testRunner.run();", "handler.call(this);"].join("\n")),
    );
    expect(sites).toEqual([]);
  });
});

describe("detectionsToAiFiles", () => {
  test("lists import-level AI files so repo-level detectors still fire", () => {
    expect(
      detectionsToAiFiles("/repo", [
        fakeDetection(),
        fakeDetection({ filePath: "src/other.ts" }),
        fakeDetection({ detectionType: "dependency", filePath: "package.json" }),
      ]),
    ).toEqual(["src/other.ts", "src/score.ts"]);
  });
});

describe("detectionsToSystems", () => {
  test("groups undeclared detections into an auto-detected system", () => {
    const systems = detectionsToSystems(
      "/repo",
      fakeScanResult([fakeDetection(), fakeDetection({ frameworkId: "langchain", filePath: "src/b.ts" })]),
    );
    expect(systems).toHaveLength(1);
    expect(systems[0]).toMatchObject({
      id: "sys-1",
      kind: "llm_api",
      frameworks_detected: ["langchain", "openai"],
      entry_points: ["src/b.ts", "src/score.ts"],
    });
    expect(systems[0]!.label).toContain("auto-detected");
  });

  test("agent frameworks outrank llm providers for system kind", () => {
    const systems = detectionsToSystems(
      "/repo",
      fakeScanResult([
        fakeDetection(),
        fakeDetection({ frameworkId: "langgraph", frameworkCategory: "agent_framework" }),
      ]),
    );
    expect(systems[0]!.kind).toBe("agent");
  });

  test("declared systems keep their names and come first", () => {
    const result = fakeScanResult([fakeDetection({ filePath: "src/u.ts" })]);
    result.systems.push({
      systemId: "s1",
      systemName: "credit-scorer",
      classification: { riskLevel: "high" },
      detections: [fakeDetection({ frameworkCategory: "ml_framework" })],
      complianceResults: [],
      advisoryResults: [],
      classificationMismatches: [],
      findings: [],
      advisoryFindings: [],
      complianceScore: 0,
    });
    const systems = detectionsToSystems("/repo", result);
    expect(systems.map((s) => s.label)).toEqual(["credit-scorer", expect.stringContaining("auto-detected")]);
    expect(systems[0]!.kind).toBe("ml_model");
  });

  test("systemForPath attaches via entry points only", () => {
    const systems = detectionsToSystems("/repo", fakeScanResult([fakeDetection()]));
    expect(systemForPath(systems, "src/score.ts")).toBe("sys-1");
    expect(systemForPath(systems, "src/unrelated.ts")).toBeUndefined();
    expect(systemForPath(systems, undefined)).toBeUndefined();
  });
});

describe("empty engine groups", () => {
  test("a system group with no detections never enters the inventory", () => {
    const result = fakeScanResult([]);
    // engine sometimes reports a group with zero detections; it would otherwise
    // render as a system with no frameworks and no entry points in the report
    result.undeclaredSystems = [{ detections: [], suggestedRiskLevel: "high", reason: "empty" }];
    expect(detectionsToSystems("/repo", result)).toEqual([]);
  });
});
