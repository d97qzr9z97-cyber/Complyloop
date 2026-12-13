import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { renderBrief, COMMAND_LINES, type BriefState } from "../src/brief/render.js";
import { CAPABILITIES, MODEL_CEILING_NOTE } from "../src/brief/capabilities.js";
import { renderUsage } from "../src/ui/brand.js";

const FRESH: BriefState = { scanned: false, modelReady: false };
const text = (s: BriefState): string => renderBrief(s).join("\n");

describe("the opening brief answers the question a first-time user actually has", () => {
  test('"what do I get before downloading 2.5 GB?" — almost everything', () => {
    // A scan alone evidences ~13% of SDAIA, but the questionnaire, both scores,
    // the gap plan, the report and document REJECTION all work with no model
    // and no network. Understating that to make the model look necessary would
    // be a sales tactic, not a description.
    const dry = CAPABILITIES.filter((c) => c.dryScan);
    expect(dry.length).toBeGreaterThanOrEqual(8);
    // Almost everything is dry; the optional model unlocks close document reading
    // and the conversational `assist` agent.
    expect(CAPABILITIES.filter((c) => !c.dryScan)).toHaveLength(2);
  });

  test("it leads with the trust boundary, not with features", () => {
    const lines = renderBrief(FRESH);
    expect(lines.slice(0, 3).join(" ")).toMatch(/never uploaded/);
    expect(lines.slice(0, 3).join(" ")).toMatch(/no telemetry/);
  });

  test("it states the model's ceiling next to the model's benefit", () => {
    expect(text(FRESH)).toContain(MODEL_CEILING_NOTE);
    expect(MODEL_CEILING_NOTE).toMatch(/only a human can certify/);
  });

  test("it prices the model before offering it", () => {
    expect(text(FRESH)).toContain("2.50 GB");
    expect(text(FRESH)).toContain("model install");
  });

  test("an installed model is described as installed, with no download pitch", () => {
    const installed = text({ scanned: false, modelReady: true });
    expect(installed).toContain("With the local model (installed)");
    // The pitch goes away; the COMMAND stays listed, because `model install` is
    // still a real command (it is how you recover a deleted download).
    expect(installed).not.toContain("2.50 GB");
    expect(installed).not.toMatch(/^ +complyloop model install$/m);
    expect(installed).toContain("model install");
  });
});

describe("the brief tells you where you are", () => {
  test("no scan yet → the next step is to scan", () => {
    expect(text(FRESH)).toMatch(/complyloop scan \./);
  });

  test("already scanned → the next step is to score, not to scan again", () => {
    const after = text({ scanned: true, modelReady: false });
    expect(after).toContain("complyloop score");
    expect(after).toMatch(/already have a scan/);
  });

  test("the invocation is configurable, so npx users see npx", () => {
    const npx = text({ ...FRESH, invocation: "npx @complyloop/cli" });
    expect(npx).toContain("npx @complyloop/cli scan .");
  });
});

describe("the command list", () => {
  test("mentions the wizard — the primary entry point, previously undocumented", () => {
    expect(text(FRESH)).toMatch(/no arguments for a guided setup/);
  });

  test("every advertised command is one main.ts actually dispatches", () => {
    // The old hand-maintained flag list drifted from the real parseArgs tables.
    // This is the same failure mode one level up: advertising a command that
    // does not exist is worse than not advertising it.
    const dispatched = ["scan", "scope", "score", "plan", "certify", "evidence", "report", "docs", "model", "assist", "wizard"];
    for (const group of COMMAND_LINES) {
      for (const c of group.commands) {
        expect(dispatched, `${c.name} is advertised`).toContain(c.name.split(" ")[0]);
      }
    }
  });

  test("every command summary starts at the same column", () => {
    // The previous renderer padded `scan <path>` and `score [findings]` to
    // different widths, so the descriptions stair-stepped down the screen.
    const lines = renderBrief(FRESH).filter((l) => /^ {4}\S/.test(l));
    expect(lines.length).toBeGreaterThan(5);
    const summaryColumns = new Set(
      lines.map((l) => {
        const m = /^ {4}\S.*?\s{2,}(?=\S)/.exec(l);
        return m === null ? -1 : m[0].length;
      }),
    );
    expect(summaryColumns.size).toBe(1);
    expect(summaryColumns.has(-1)).toBe(false);
  });
});

describe("§8.1 — the brief never claims compliance", () => {
  test("in any state", () => {
    const all = [
      text(FRESH),
      text({ scanned: true, modelReady: true }),
      renderUsage({ tty: false }),
      renderUsage({ tty: true }),
    ].join("\n");
    expect(all.toLowerCase()).not.toContain("compliant");
    expect(all.toLowerCase()).not.toContain("compliance achieved");
  });
});

describe("renderUsage paints the brief without changing it", () => {
  test("plain output contains every line of the brief verbatim", () => {
    const plain = renderUsage({ tty: false, state: FRESH });
    for (const line of renderBrief(FRESH)) {
      if (line.trim().length > 0) expect(plain).toContain(line);
    }
  });

  test("the wordmark and version rule still lead", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf-8"),
    ) as { version: string };
    const majorMinor = `v${pkg.version.split(".").slice(0, 2).join(".")}`;
    expect(renderUsage({ tty: false })).toContain(`ComplyLoop ${majorMinor}`);
  });
});
