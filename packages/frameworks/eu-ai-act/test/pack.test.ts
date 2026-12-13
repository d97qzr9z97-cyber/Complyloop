import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { ARTIFACT_TYPES, FrameworkPack } from "@complyloop/shared";

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "controls",
  "eu-ai-act.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

/** Pin the pack to the archived Official Journal text. The numbers a
 * supervisor checks first — the 10-year documentation retention, the 6-month
 * log retention, the 15/2/10-day incident clocks and the two-person
 * verification for Annex III 1(a) — are asserted verbatim from the article. */
describe("eu-ai-act pack — Regulation (EU) 2024/1689", () => {
  test("validates against the FrameworkPack schema", () => {
    expect(pack.framework).toBe("eu-ai-act");
    expect(pack.pack_version).toBe("2024.1");
    expect(pack.status).toBe("draft");
  });

  test("ships 32 controls across the eight declared pillars", () => {
    expect(pack.controls).toHaveLength(32);
    for (const c of pack.controls) expect(pack.pillars).toContain(c.pillar);
    const used = new Set(pack.controls.map((c) => c.pillar));
    expect(used.size).toBe(pack.pillars.length);
  });

  test("cites every article of the archived OJ regulation", () => {
    for (const c of pack.controls) {
      expect(c.citation.doc).toContain("Regulation (EU) 2024/1689");
      expect(c.citation.section).toMatch(/Article \d+/);
      expect(c.citation.url).toBe("http://data.europa.eu/eli/reg/2024/1689/oj");
      expect(c.citation.retrieved).toBe("2026-12-14");
    }
    const articles = pack.controls.map((c) => /Article (\d+)/.exec(c.citation.section)![1]);
    expect(articles).toContain("5");
    expect(articles).toContain("9");
    expect(articles).toContain("26");
    expect(articles).toContain("50");
    expect(articles).toContain("73");
  });

  test("keeps the operative numbers verbatim", () => {
    const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
    expect(byId["EUAI-DK-18"]!.requirement_en).toContain("10 years");
    expect(byId["EUAI-LR-19"]!.requirement_en).toContain("six months");
    expect(byId["EUAI-DLR-26"]!.requirement_en).toContain("six months");
    expect(byId["EUAI-INC-73"]!.requirement_en).toContain("15 days");
    expect(byId["EUAI-INC-73"]!.requirement_en).toContain("2 days");
    expect(byId["EUAI-INC-73"]!.requirement_en).toContain("10 days");
    expect(byId["EUAI-HO-14"]!.requirement_en).toContain("at least two natural persons");
    expect(byId["EUAI-FRIA-27"]!.requirement_en).toContain("fundamental rights impact assessment");
  });

  test("screens all eight prohibited practices, not a summary", () => {
    const prohibited = pack.controls.find((c) => c.id === "EUAI-PR-05")!;
    for (const point of ["(a)", "(b)", "(c)", "(d)", "(e)", "(f)", "(g)", "(h)"]) {
      expect(prohibited.requirement_en).toContain(point);
    }
    expect(prohibited.requirement_en).toContain("social scoring");
    expect(prohibited.requirement_en).toContain("facial");
    expect(prohibited.requirement_en).toContain("emotions");
  });

  test("maps the observable duties to shipped detectors", () => {
    const byId = Object.fromEntries(pack.controls.map((c) => [c.id, c]));
    expect(byId["EUAI-LOG-12"]!.satisfied_by.detectors).toEqual(["unlogged-model-call"]);
    expect(byId["EUAI-HO-14"]!.satisfied_by.detectors).toEqual(["no-human-checkpoint"]);
    expect(byId["EUAI-AR-15"]!.satisfied_by.detectors).toEqual(["no-eval-tests"]);
    expect(byId["EUAI-CHAT-50"]!.satisfied_by.detectors).toEqual(["missing-disclosure"]);
    expect(byId["EUAI-PN-26"]!.satisfied_by.detectors).toEqual(["missing-disclosure"]);
  });

  test("every control is actionable, evidenceable and draft", () => {
    for (const c of pack.controls) {
      expect(c.action_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.artifact_en?.trim().length ?? 0).toBeGreaterThan(10);
      expect(c.acceptance_en?.trim().length ?? 0).toBeGreaterThan(20);
      expect(c.owner_role).toBeTruthy();
      expect(c.effort_days).toBeGreaterThan(0);
      expect(c.status).toBe("draft");
      for (const a of c.satisfied_by.artifact_types) expect(ARTIFACT_TYPES).toContain(a);
    }
  });

  test("gates the prohibited-practice screen, risk management, QMS and incident clock", () => {
    expect(pack.controls.filter((c) => c.gate).map((c) => c.id)).toEqual([
      "EUAI-PR-05",
      "EUAI-RMF-09",
      "EUAI-QMS-17",
      "EUAI-INC-73",
    ]);
  });

  test("uses unique ids", () => {
    const ids = pack.controls.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
