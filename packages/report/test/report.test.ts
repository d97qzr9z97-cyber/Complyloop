import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  FrameworkPack,
  type AssessmentResult,
  type Control,
  type FrameworkPack as FrameworkPackType,
} from "@complyloop/shared";
import { renderHtml, renderHtmlSync, loadStrings } from "../src/index.js";

/** Build a tiny pack exercising every layout path: 4 lifecycle stages, two
 * gates, two third-party-binding controls, and draft status. Five controls
 * so the grouped overview shows all four SDAIA stages in order. */
function fixturePack(): FrameworkPackType {
  const baseCitation = "https://sdaia.gov.sa/en/SDAIA/about/Documents/ai-principles.pdf";
  let idx = 0;
  const mk = (over: Partial<Control> & Pick<Control, "id" | "pillar" | "evidence_source">): Control => {
    const prefix = over.id.split("-")[1]!;
    const num = over.id.split("-")[2]!.replace(/^0+/, "");
    const code = `${prefix}.${num}`;
    idx += 1;
    // Title must NOT contain the internal id (`SDAIA-PD-03`), so the negative
    // assertion can prove the renderer prints the question code (`PD.3`) only.
    return {
      pack_version: "2025.2",
      framework: "sdaia-ethics",
      title_en: `Title ${idx} (${code})`,
      requirement_en: `Requirement ${idx} (${code})`,
      citation: {
        doc: "SDAIA AI Ethics Principles (2025 edition)",
        section: `Annexure C: AI Ethics Checklist, question ${code} (placeholder)`,
        url: baseCitation,
        retrieved: "2026-07-19",
      },
      satisfied_by: {
        detectors: over.evidence_source === "scan" ? ["fake-detector"] : [],
        intake_questions: over.evidence_source === "intake" ? ["Q-X-01"] : [],
        artifact_types: over.evidence_source === "document" ? ["ai-governance-policy"] : [],
      },
      applicability: {
        risk_tiers: ["high", "limited", "minimal"],
        system_kinds: ["ml_model", "llm_api", "agent", "other"],
      },
      weight: 7,
      gate: false,
      effort_days: 2.0,
      remediation_type: "process",
      remediation_en: `Remediation ${idx} for control ${code}`,
      status: "draft",
      ...over,
    } as Control;
  };
  const controls: Control[] = [
    mk({ id: "SDAIA-PD-03", pillar: "accountability", evidence_source: "document", lifecycle_stage: "plan_design", third_party_binding: true, gate: true, weight: 9, effort_days: 3.0, remediation_type: "document", remediation_en: "Author the accountable-AI-owner section of the AI governance policy." }),
    mk({ id: "SDAIA-PD-14", pillar: "accountability", evidence_source: "document", lifecycle_stage: "plan_design", gate: true, weight: 9, effort_days: 4.0, remediation_type: "document", remediation_en: "Produce an impact assessment for the credit-scoring model." }),
    mk({ id: "SDAIA-PID-01", pillar: "privacy_security", evidence_source: "intake", lifecycle_stage: "prepare_input_data", third_party_binding: true, weight: 5, effort_days: 1.5, remediation_type: "process" }),
    mk({ id: "SDAIA-BV-01", pillar: "reliability_safety", evidence_source: "scan", lifecycle_stage: "build_validate", weight: 6, effort_days: 2.0, remediation_type: "code" }),
    mk({ id: "SDAIA-DM-01", pillar: "transparency", evidence_source: "scan", lifecycle_stage: "deploy_monitor", third_party_binding: true, weight: 5, effort_days: 1.0, remediation_type: "code" }),
  ];
  return FrameworkPack.parse({
    framework: "sdaia-ethics",
    pack_version: "2025.2",
    name_en: "SDAIA AI Ethics Principles (fixture)",
    pillars: ["accountability", "privacy_security", "transparency", "reliability_safety"],
    status: "draft",
    controls,
  });
}

/** All five controls open — gates rank first. Score 19, capped by PD-03+PD-14.
 * Each gap worth 10 points so the projected total is min(100, 19+50)=69. */
function fixtureAssessment(pack: FrameworkPackType): AssessmentResult {
  const openControls = pack.controls;
  const gateFirst = [...openControls].sort((a, b) => Number(b.gate) - Number(a.gate));
  const gapPlan = gateFirst.map((c, idx) => ({
    control: c.id,
    points: 10,
    effort_days: c.effort_days,
    remediation_type: c.remediation_type,
    unlocks_cap: c.gate,
    rank: idx + 1,
  }));
  return {
    client: "acme-fintech",
    pack: "sdaia-ethics@2025.2",
    assessed_at: "2026-07-19T12:00:00.000Z",
    inputs: { findings_file: "sha256:" + "a".repeat(64), documents: [] },
    score: 19,
    raw_score: 50, // 50 + 5×10 gap points reconciles to 100
    zone: "red",
    capped_by_gates: ["SDAIA-PD-03", "SDAIA-PD-14"],
    pillars: pack.pillars.map((p) => ({ pillar: p, score: 10, max: 100 as const })),
    controls: openControls.map((c) => ({ id: c.id, state: "open" as const, open_reason: "confirmed_gap" as const, points_available: 10, evidence: [] })),
    gap_plan: gapPlan,
  } as AssessmentResult;
}

const ASSESSMENT = fixtureAssessment(fixturePack());
const PACK = fixturePack();

describe("renderHtml — golden content (English, draft pack)", () => {
  test("headline score, zone label, zone ticks, marker", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain(`<span class="score-number">19`);
    expect(html).toContain("not tender-ready");
    expect(html).toContain(`zone-label zone-red`);
    expect(html).toContain(`left:49%`);
    expect(html).toContain(`left:79%`);
    expect(html).toContain(`left:19%"`); // marker at score
  });

  test("gate banner names every capped gate by SDAIA question code (PD.3, PD.14)", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain(`class="gate-banner"`);
    expect(html).toContain("PD.3");
    expect(html).toContain("PD.14");
    expect(html).toContain("capped at 49");
  });

  test("one pillar card per pack.pillars entry, named from en.json", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain("Accountability &amp; Responsibility");
    expect(html).toContain("Privacy &amp; Security");
    expect(html).toContain("Transparency");
    expect(html).toContain("Reliability &amp; Safety");
    // no sixth pillar — derived from pack, not hardcoded
    expect(html).not.toContain("Social Benefit");
  });

  test("priority actions rows show rank, +points, source question code, effort, remediation type, badges", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain("Priority actions");
    expect(html).toContain("+10");
    expect(html).toContain("PD.3");
    expect(html).toContain("PD.14");
    expect(html).toContain("PID.1");
    expect(html).toContain("BV.1");
    expect(html).toContain("DM.1");
    expect(html).toContain("Code fix");
    expect(html).toContain(">Document<");
    expect(html).toContain(`class="badge gate"`);
    expect(html).toContain(`class="badge binding"`);
  });

  test("third-party binding priority view lists the binding subset only", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain("Third-party binding priority");
    // binding-only subset includes PD-03, PID-01, DM-01 — not PD-14, BV-01
    const bindingSection = html.split("Third-party binding priority")[1] ?? "";
    expect(bindingSection).toContain("PD.3");
    expect(bindingSection).toContain("PID.1");
    expect(bindingSection).toContain("DM.1");
    // BV.1 is not binding; it should not appear in the binding-priority table body
    // (it may appear elsewhere). Slice to rows of the binding table only by
    // stopping at the next section heading.
    const bindingTable = bindingSection.split("Gap plan overview")[0] ?? "";
    expect(bindingTable).not.toContain("BV.1");
    expect(bindingTable).not.toContain("PD.14");
  });

  test("gap overview groups by SDAIA lifecycle stage with per-stage subtotals", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain("Gap plan overview by lifecycle stage");
    expect(html).toContain(">Plan &amp; Design<");
    expect(html).toContain(">Prepare Input Data<");
    expect(html).toContain(">Build &amp; Validate<");
    expect(html).toContain(">Deploy &amp; Monitor<");
    // Plan & Design has both gates (PD-03, PD-14): 2 open
    expect(html).toContain(`class="num open">2`);
  });

  test("third-party callout reports pack total + open binding count", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    // 3 of 5 fixture controls are third-party binding
    expect(html).toContain("3 of 5 controls in this pack bind third parties");
    expect(html).toContain("3 of your open gaps are third-party binding");
  });

  test("renders draft watermark when pack.status !== 'reviewed' (fail safe)", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain(`class="watermark"`);
    expect(html).toContain("METHODOLOGY DRAFT");
    expect(html).toContain(`name="methodology" content="draft"`);
  });

  test("no watermark when pack is reviewed", async () => {
    const reviewedPack = { ...PACK, status: "reviewed" as const, controls: PACK.controls.map((c) => ({ ...c, status: "reviewed" as const })) };
    const html = await renderHtml({ assessment: ASSESSMENT, pack: reviewedPack, locale: "en" });
    // the CSS still defines the .watermark style; the element must be absent.
    expect(html).not.toContain(`class="watermark"`);
    expect(html).not.toContain("METHODOLOGY DRAFT");
    expect(html).not.toContain(`name="methodology" content="draft"`);
    expect(html).toContain("pack status: methodology reviewed");
  });

  test("footer projects final score ± and weeks for the full plan", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    // effort = 3+4+1.5+2+1 = 11.5 d → ceil(11.5/5) = 3 weeks
    expect(html).toContain("~3 weeks");
    // projected off raw_score: 50 + 5*10 = 100 (the full plan always reaches 100)
    expect(html).toContain("reaches 100/100");
    // top-N footer
    expect(html).toContain("Top 5 of 5 actions shown");
  });

  test("renders SDAIA question code (PD.3), not the internal id (SDAIA-PD-03)", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html).toContain("PD.3");
    expect(html).not.toMatch(/\bSDAIA-PD-03\b/);
  });

  test("Arabic locale renders dir=rtl and the Arabic title", async () => {
    const en = await loadStrings("en");
    const ar = await loadStrings("ar");
    const html = renderHtmlSync(ASSESSMENT, PACK, en, ar, "ar");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('lang="ar"');
    expect(html).toContain("تقرير جاهزية الذكاء الاصطناعي");
  });
});

describe("renderHtml — language discipline (§8.1)", () => {
  test("English output never contains the word 'compliant'", async () => {
    const html = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(html.toLowerCase()).not.toContain("compliant");
  });

  test("Arabic output also never contains 'compliant'", async () => {
    const en = await loadStrings("en");
    const ar = await loadStrings("ar");
    const html = renderHtmlSync(ASSESSMENT, PACK, en, ar, "ar");
    expect(html.toLowerCase()).not.toContain("compliant");
  });
});

describe("renderHtml — determinism (§8.6)", () => {
  test("same input renders byte-identical output twice (async)", async () => {
    const a = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    const b = await renderHtml({ assessment: ASSESSMENT, pack: PACK, locale: "en" });
    expect(a).toBe(b);
  });

  test("same input renders byte-identical output twice (sync)", async () => {
    const en = await loadStrings("en");
    const a = renderHtmlSync(ASSESSMENT, PACK, en, undefined, "en");
    const b = renderHtmlSync(ASSESSMENT, PACK, en, undefined, "en");
    expect(a).toBe(b);
  });

  test("golden snapshot", async () => {
    const en = await loadStrings("en");
    const html = renderHtmlSync(ASSESSMENT, PACK, en, undefined, "en");
    expect(html).toMatchSnapshot();
  });
});

describe("renderHtml — SDAIA real pack", () => {
  const packPath = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../frameworks/sdaia/controls/sdaia-ethics.json",
  );
  const sdaiaPack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

  test("every SDAIA control's citation.section yields a recognized question code", () => {
    const re = /\bquestion\s+([A-Z]{1,4})\.(\d{1,3})\b/i;
    for (const c of sdaiaPack.controls) {
      expect(c.citation.section).toMatch(re);
    }
  });

  test("renders all 7 SDAIA pillar cards by name from en.json", async () => {
    const assessment: AssessmentResult = {
      client: "acme-fintech",
      pack: "sdaia-ethics@2025.2",
      assessed_at: "2026-07-19T12:00:00.000Z",
      inputs: { documents: [] },
      score: 0,
      raw_score: 0,
      zone: "red",
      capped_by_gates: ["SDAIA-PD-03", "SDAIA-PD-14"],
      pillars: sdaiaPack.pillars.map((p) => ({ pillar: p, score: 10, max: 100 as const })),
      controls: sdaiaPack.controls.map((c) => ({ id: c.id, state: "open" as const, open_reason: "confirmed_gap" as const, points_available: 1, evidence: [] })),
      gap_plan: sdaiaPack.controls.slice(0, 3).map((c, i) => ({
        control: c.id,
        points: 1,
        effort_days: c.effort_days,
        remediation_type: c.remediation_type,
        unlocks_cap: c.gate,
        rank: i + 1,
      })),
    } as AssessmentResult;
    const html = await renderHtml({ assessment, pack: sdaiaPack, locale: "en" });
    for (const expected of [
      "Fairness", "Privacy &amp; Security", "Humanity", "Social Benefit",
      "Transparency", "Accountability &amp; Responsibility", "Reliability &amp; Safety",
    ]) {
      expect(html).toContain(expected);
    }
    // both SDAIA gates named by question code in the banner
    expect(html).toContain("PD.3");
    expect(html).toContain("PD.14");
  });

  test("action rows carry an imperative action, deliverable, done-when, and owner — not the question restated", () => {
    const assessment: AssessmentResult = {
      client: "acme", pack: "sdaia-ethics@2025.2", assessed_at: "2026-07-19T12:00:00.000Z",
      inputs: { documents: [] }, score: 9, raw_score: 9, zone: "red",
      capped_by_gates: ["SDAIA-PD-03", "SDAIA-PD-14"],
      pillars: sdaiaPack.pillars.map((p) => ({ pillar: p, score: 10, max: 100 as const })),
      controls: sdaiaPack.controls.map((c) => ({
        id: c.id, state: "open" as const, open_reason: "confirmed_gap" as const,
        points_available: 91 / sdaiaPack.controls.length, evidence: [],
      })),
      gap_plan: sdaiaPack.controls.map((c, i) => ({
        control: c.id, points: 91 / sdaiaPack.controls.length, effort_days: c.effort_days,
        remediation_type: c.remediation_type, unlocks_cap: c.gate, rank: i + 1,
      })),
    } as AssessmentResult;
    return renderHtml({ assessment, pack: sdaiaPack, locale: "en" }).then((html) => {
      // the PD.3 gate's authored imperative action appears, not the raw question
      expect(html).toContain("Define human-oversight processes with named KPIs");
      // deliverable / acceptance / owner labels are present
      expect(html).toContain("Deliverable");
      expect(html).toContain("Done when");
      expect(html).toContain("Owner");
      // the old duplicated "Evidence SDAIA checklist question …" detail is gone
      expect(html).not.toContain("Evidence SDAIA checklist question");
    });
  });

  test("under-covered assessments withhold the headline number and say why", async () => {
    // A scan-only PDPL run assesses 1 of 26 controls. Printing "0/100" there
    // states a verdict where there is only an absence of measurement.
    const assessment: AssessmentResult = {
      client: "acme", pack: "sdaia-ethics@2025.2", assessed_at: "2026-07-19T12:00:00.000Z",
      inputs: { documents: [] }, score: 0, raw_score: 0, zone: "red",
      coverage: {
        applicable_controls: 26,
        assessed_controls: 1,
        assessed_weight_share: 0.054,
        scoreable: false,
      },
      capped_by_gates: ["SDAIA-PD-03"],
      pillars: sdaiaPack.pillars.map((p) => ({ pillar: p, score: 0, max: 100 as const })),
      controls: sdaiaPack.controls.map((c) => ({
        id: c.id, state: "open" as const, open_reason: "unassessed",
        points_available: 100 / sdaiaPack.controls.length, evidence: [],
      })),
      gap_plan: sdaiaPack.controls.map((c, i) => ({
        control: c.id, points: 100 / sdaiaPack.controls.length, effort_days: c.effort_days,
        remediation_type: c.remediation_type, unlocks_cap: c.gate, rank: i + 1,
      })),
    } as AssessmentResult;
    const html = await renderHtml({ assessment, pack: sdaiaPack, locale: "en" });

    expect(html).toContain("Not yet scoreable");
    expect(html).toContain("1 of 26 controls assessed");
    expect(html).toContain("5% of the applicable weight");
    // the bare headline number and the zone verdict are both withheld
    expect(html).not.toContain(`<span class="score-number">`);
    expect(html).not.toContain("not tender-ready");
    // and with no score to plot, no trajectory
    expect(html).not.toContain("Score trajectory");
    // the gap plan still renders — the client still needs to know what to do
    expect(html).toContain("Priority actions");
  });

  test("the gate banner claims a cap only when the cap actually binds", async () => {
    const mk = (rawScore: number, scoreable: boolean): AssessmentResult => ({
      client: "acme", pack: "sdaia-ethics@2025.2", assessed_at: "2026-07-19T12:00:00.000Z",
      inputs: { documents: [] }, score: Math.min(rawScore, 49), raw_score: rawScore, zone: "red",
      coverage: { applicable_controls: 75, assessed_controls: 70, assessed_weight_share: 0.93, scoreable },
      capped_by_gates: ["SDAIA-PD-03"],
      pillars: sdaiaPack.pillars.map((p) => ({ pillar: p, score: 10, max: 100 as const })),
      controls: sdaiaPack.controls.map((c) => ({
        id: c.id, state: "open" as const, open_reason: "confirmed_gap",
        points_available: (100 - rawScore) / sdaiaPack.controls.length, evidence: [],
      })),
      gap_plan: sdaiaPack.controls.map((c, i) => ({
        control: c.id, points: (100 - rawScore) / sdaiaPack.controls.length,
        effort_days: c.effort_days, remediation_type: c.remediation_type,
        unlocks_cap: c.gate, rank: i + 1,
      })),
    } as AssessmentResult);

    // raw 70 > cap 49 → the cap really is holding the score down
    const binding = await renderHtml({ assessment: mk(70, true), pack: sdaiaPack, locale: "en" });
    expect(binding).toContain("capped at 49");

    // raw 20 < cap 49 → the gates are open but clamp nothing; saying "capped"
    // would blame them for a number that is simply low on its own merits
    const nonBinding = await renderHtml({ assessment: mk(20, true), pack: sdaiaPack, locale: "en" });
    expect(nonBinding).not.toContain("capped at 49");
    expect(nonBinding).toContain("cannot rise above 49");
  });

  test("renders Where-to-start steps, score trajectory, and the how-scoring explainer", async () => {
    const assessment: AssessmentResult = {
      client: "acme", pack: "sdaia-ethics@2025.2", assessed_at: "2026-07-19T12:00:00.000Z",
      inputs: { documents: [] }, score: 9, raw_score: 9, zone: "red",
      capped_by_gates: ["SDAIA-PD-03", "SDAIA-PD-14"],
      pillars: sdaiaPack.pillars.map((p) => ({ pillar: p, score: 10, max: 100 as const })),
      controls: sdaiaPack.controls.map((c) => ({
        id: c.id, state: "open" as const,
        open_reason: c.evidence_source === "scan" ? "confirmed_gap" : "unassessed",
        points_available: 91 / sdaiaPack.controls.length, evidence: [],
      })),
      gap_plan: sdaiaPack.controls.map((c, i) => ({
        control: c.id, points: 91 / sdaiaPack.controls.length, effort_days: c.effort_days,
        remediation_type: c.remediation_type, unlocks_cap: c.gate, rank: i + 1,
      })),
    } as AssessmentResult;
    const html = await renderHtml({ assessment, pack: sdaiaPack, locale: "en" });
    expect(html).toContain("What to do first");
    expect(html).toContain("Tell us which documents you already hold");
    expect(html).toContain("Score trajectory");
    expect(html).toContain("How this readiness indicator works");
    // unassessed vs confirmed reasons both surface as badges
    expect(html).toContain("reason-unassessed");
    expect(html).toContain("reason-confirmed");
  });
});
describe("self-declared score — what is claimed beside what is evidenced", () => {
  /** The client-facing half of PLAN §0.5 item 3: declarations resolve to
   * `partial`, so a client holding every document still scores red. The report
   * shows both numbers — but the zone follows the EVIDENCED one, because a
   * claim never makes anyone "evidence-ready" (§8.1). */
  test("renders the claimed figure and the gap when declarations exceed evidence", async () => {
    const assessment = {
      ...ASSESSMENT,
      score: 48,
      self_declared_score: 94,
      zone: "red" as const,
    };
    const html = await renderHtml({ assessment, pack: PACK });
    expect(html).toContain("Self-declared");
    expect(html).toContain("94");
    expect(html).toContain("46-point gap");
  });

  test("stays silent when nothing is claimed beyond what is evidenced", async () => {
    const assessment = { ...ASSESSMENT, score: 48, self_declared_score: 48 };
    const html = await renderHtml({ assessment, pack: PACK });
    expect(html).not.toContain("Self-declared");
  });

  test("the zone never follows the claimed number", async () => {
    const assessment = {
      ...ASSESSMENT,
      score: 48,
      self_declared_score: 94,
      zone: "red" as const,
    };
    const html = await renderHtml({ assessment, pack: PACK });
    // 94 would be green; the headline zone must still read red
    expect(html).toContain("not tender-ready");
    expect(html).not.toContain("evidence-ready</span>");
  });
});

describe("verification_tier — how the headline was verified", () => {
  test("renders a model-verified badge", async () => {
    const assessment = { ...ASSESSMENT, verification_tier: "model-verified" as const };
    const html = await renderHtml({ assessment, pack: PACK });
    expect(html).toContain('<p class="tier-badge">Documents: model-verified</p>');
  });

  test("renders a human-attested badge", async () => {
    const assessment = { ...ASSESSMENT, verification_tier: "human-attested" as const };
    const html = await renderHtml({ assessment, pack: PACK });
    expect(html).toContain('<p class="tier-badge">Documents: human-attested</p>');
  });

  test("stays silent when no tier is set", async () => {
    const assessment = { ...ASSESSMENT, verification_tier: undefined };
    const html = await renderHtml({ assessment, pack: PACK });
    expect(html).not.toContain('<p class="tier-badge">');
  });
});
