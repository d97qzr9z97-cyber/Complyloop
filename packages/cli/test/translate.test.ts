import { describe, expect, test } from "vitest";
import {
  collectDetections,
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
  test("keeps only import detections (dependency/config carry no call line)", () => {
    const sites = detectionsToCallSites("/repo", [
      fakeDetection(),
      fakeDetection({ detectionType: "dependency", lineNumber: 1 }),
      fakeDetection({ detectionType: "config", lineNumber: 1 }),
    ]);
    expect(sites).toHaveLength(1);
    expect(sites[0]).toEqual({
      path: "src/score.ts",
      line: 13,
      frameworkId: "openai",
      matchedText: "client.chat.completions.create",
    });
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
