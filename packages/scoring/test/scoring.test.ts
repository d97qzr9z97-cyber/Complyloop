import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  FrameworkPack,
  GATE_CAP,
  SCOREABLE_MIN_COVERAGE,
  type DocumentProvenance,
} from "@complyloop/shared";
import { resolveControl, score, type EvidenceInput, type ScoreInput } from "../src/index.js";

const allArtifactTypes = (): string[] => [
  ...new Set(pack.controls.flatMap((c) => c.satisfied_by.artifact_types)),
];

const packPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../frameworks/sdaia/controls/sdaia-ethics.json",
);
const pack = FrameworkPack.parse(JSON.parse(readFileSync(packPath, "utf-8")));

const ASSESSED_AT = "2026-07-19T12:00:00.000Z";

/** All evidence bad: every detector fired, nothing answered, no documents. */
const worstEvidence = (): EvidenceInput => ({
  detector_findings: {
    "unlogged-model-call": true,
    "pii-in-prompt": true,
    "unpinned-model": true,
    "no-eval-tests": true,
    "no-human-checkpoint": true,
    "missing-disclosure": true,
    "data-residency-signal": true,
    "no-kill-switch": true,
  },
  intake: {},
  documents: {},
});

/** All evidence good: scans clean, intake satisfied, documents satisfied. */
const bestEvidence = (): EvidenceInput => ({
  detector_findings: {
    "unlogged-model-call": false,
    "pii-in-prompt": false,
    "unpinned-model": false,
    "no-eval-tests": false,
    "no-human-checkpoint": false,
    "missing-disclosure": false,
    "data-residency-signal": false,
    "no-kill-switch": false,
  },
  // Keyed off the DECLARED questions, not evidence_source: hybrid scan+intake
  // controls are labelled "scan" but still need their question answered before
  // they can be satisfied.
  intake: Object.fromEntries(
    pack.controls.flatMap((c) => c.satisfied_by.intake_questions)
      .map((q) => [q, "satisfied" as const]),
  ),
  documents: Object.fromEntries(
    pack.controls.flatMap((c) => c.satisfied_by.artifact_types).map((a) => [a, "satisfied" as const]),
  ),
});

const base = (evidence: EvidenceInput): ScoreInput => ({
  client: "acme-fintech",
  assessed_at: ASSESSED_AT,
  pack,
  profile: { risk_tier: "high", system_kinds: ["llm_api", "ml_model"] },
  evidence,
});

describe("score — golden cases on the SDAIA checklist pack", () => {
  test("worst evidence lands in red and is capped by both gates", () => {
    const a = score(base(worstEvidence()));
    expect(a.zone).toBe("red");
    expect(a.score).toBeLessThanOrEqual(GATE_CAP);
    expect(a.capped_by_gates.sort()).toEqual(["SDAIA-PD-03", "SDAIA-PD-14"]);
    expect(a.gap_plan.length).toBeGreaterThan(0);
  });

  test("best evidence scores 100, green, no gaps", () => {
    const a = score(base(bestEvidence()));
    expect(a.score).toBe(100);
    expect(a.zone).toBe("green");
    expect(a.capped_by_gates).toEqual([]);
    expect(a.gap_plan).toEqual([]);
  });

  test("gates rank first in the gap plan (they unlock the cap)", () => {
    const a = score(base(worstEvidence()));
    const gateIds = new Set(["SDAIA-PD-03", "SDAIA-PD-14"]);
    expect(gateIds.has(a.gap_plan[0]!.control)).toBe(true);
    expect(gateIds.has(a.gap_plan[1]!.control)).toBe(true);
  });

  test("clearing the gates lifts the cap", () => {
    const ev = worstEvidence();
    ev.documents["ai-governance-policy"] = "satisfied";
    ev.documents["impact-assessment"] = "satisfied";
    const a = score(base(ev));
    expect(a.capped_by_gates).toEqual([]);
  });
});

describe("score — properties", () => {
  test("monotonicity: closing any control never lowers the score", () => {
    // Walk the whole evidence space rather than a hand-listed ladder, so the
    // property keeps holding as the pack grows (it went 12 -> 75 controls).
    const ev = worstEvidence();
    let prev = score(base(ev)).score;
    const best = bestEvidence();
    const steps: (() => void)[] = [
      ...Object.keys(ev.detector_findings).map((d) => () => {
        ev.detector_findings[d] = false;
      }),
      ...Object.keys(best.intake).map((q) => () => {
        ev.intake[q] = "satisfied";
      }),
      ...Object.keys(best.documents).map((a) => () => {
        ev.documents[a] = "satisfied";
      }),
    ];
    for (const apply of steps) {
      apply();
      const next = score(base(ev)).score;
      expect(next).toBeGreaterThanOrEqual(prev);
      prev = next;
    }
    expect(prev).toBe(100);
  });

  // The SDAIA pack no longer scopes any control to a single risk tier —
  // Annexure C has no tier column, so inventing one over-scoped the pack (see
  // the generator's note where HIGH_ONLY used to live). The applicability
  // machinery is still load-bearing for packs that DO carry real tier scoping,
  // so it is exercised here against a synthetic two-control pack instead of
  // piggybacking on a real SDAIA control.
  test("N/A controls do not dilute: a tier-scoped control drops out of the denominator", () => {
    const highOnly = {
      ...pack.controls.find((c) => c.id === "SDAIA-PD-14")!,
      id: "SDAIA-ZZ-01",
      applicability: { risk_tiers: ["high"] as const, system_kinds: ["llm_api"] as const },
    };
    const everyTier = {
      ...pack.controls.find((c) => c.id === "SDAIA-PD-03")!,
      id: "SDAIA-ZZ-02",
      gate: false,
    };
    const tinyPack = FrameworkPack.parse({
      ...pack,
      controls: [highOnly, everyTier],
    });
    const minimal = score({
      ...base(bestEvidence()),
      pack: tinyPack,
      profile: { risk_tier: "minimal", system_kinds: ["llm_api"] },
    });
    expect(minimal.controls.find((c) => c.id === "SDAIA-ZZ-01")!.state).toBe("not_applicable");
    // the applicable control is satisfied, and the N/A one does not drag the score down
    expect(minimal.score).toBe(100);

    const high = score({
      ...base(bestEvidence()),
      pack: tinyPack,
      profile: { risk_tier: "high", system_kinds: ["llm_api"] },
    });
    expect(high.controls.find((c) => c.id === "SDAIA-ZZ-01")!.state).not.toBe("not_applicable");
  });

  test("every SDAIA control applies at every risk tier (Annexure C has no tier column)", () => {
    for (const c of pack.controls) {
      expect(c.applicability.risk_tiers.sort(), c.id).toEqual(["high", "limited", "minimal"]);
    }
  });

  test("missing evidence never grants satisfaction (unscanned scan control is open)", () => {
    const ev = bestEvidence();
    delete ev.detector_findings["unlogged-model-call"];
    const a = score(base(ev));
    expect(a.controls.find((c) => c.id === "SDAIA-PD-18")!.state).toBe("open");
  });

  test("partial document evidence earns half weight — and a partial gate still caps", () => {
    const evPartial = bestEvidence();
    evPartial.documents["impact-assessment"] = "partial";
    const a = score(base(evPartial));
    expect(a.score).toBeLessThan(100);
    expect(a.score).toBeGreaterThan(score(base(worstEvidence())).score);
    expect(a.capped_by_gates).toEqual(["SDAIA-PD-14"]); // partial ≠ satisfied for a gate
    expect(a.score).toBeLessThanOrEqual(GATE_CAP);
    expect(a.controls.find((c) => c.id === "SDAIA-PD-14")!.state).toBe("partial");
  });

  test("reconciliation: raw_score + Σ gap points = 100 at every point in the evidence space", () => {
    // The invariant behind the "full plan reaches 100/100" claim. Walk from
    // worst to best evidence; at each step the (fractional) gap points must
    // exactly close the distance from raw_score to 100 — the per-control
    // rounding bug that made the plan top out at 80/100 would break this.
    const ev = worstEvidence();
    const best = bestEvidence();
    const steps: (() => void)[] = [
      ...Object.keys(ev.detector_findings).map((d) => () => { ev.detector_findings[d] = false; }),
      ...Object.keys(best.intake).map((q) => () => { ev.intake[q] = "satisfied"; }),
      ...Object.keys(best.documents).map((a) => () => { ev.documents[a] = "satisfied"; }),
    ];
    const check = () => {
      const a = score(base(ev));
      const sum = a.gap_plan.reduce((s, g) => s + g.points, 0);
      expect(a.raw_score + sum).toBeCloseTo(100, 6);
    };
    check();
    for (const apply of steps) {
      apply();
      check();
    }
  });

  test("open_reason distinguishes unassessed from confirmed gaps", () => {
    // A fired detector is a confirmed gap; an unanswered intake question is not.
    const ev = worstEvidence(); // all detectors fired, no intake answers
    const a = score(base(ev));
    const scanControl = a.controls.find((c) => c.id === "SDAIA-PD-18")!; // unlogged-model-call
    const intakeControl = a.controls.find((c) => c.id === "SDAIA-PD-01")!; // intake, unanswered
    expect(scanControl.open_reason).toBe("confirmed_gap");
    expect(intakeControl.open_reason).toBe("unassessed");
    // satisfied/N-A controls carry no reason
    const best = score(base(bestEvidence()));
    expect(best.controls.every((c) => c.open_reason === undefined)).toBe(true);
  });

  test("gate gap items are flagged unlocks_cap", () => {
    const a = score(base(worstEvidence()));
    const gate = a.gap_plan.find((g) => g.control === "SDAIA-PD-03")!;
    const nonGate = a.gap_plan.find((g) => g.control === "SDAIA-PD-18")!;
    expect(gate.unlocks_cap).toBe(true);
    expect(nonGate.unlocks_cap).toBe(false);
  });

  test("determinism: same input, same output", () => {
    expect(score(base(worstEvidence()))).toEqual(score(base(worstEvidence())));
  });

  test("coverage counts what was actually looked at, and gates the headline", () => {
    // Scan-only: every detector fired, nothing else answered. Only the
    // scan-touched controls have been assessed; the rest are unmeasured, so a
    // headline number would be a verdict we have not earned.
    const scanOnly = score(base(worstEvidence()));
    expect(scanOnly.coverage!.assessed_controls).toBeGreaterThan(0);
    expect(scanOnly.coverage!.assessed_controls).toBeLessThan(
      scanOnly.coverage!.applicable_controls,
    );
    expect(scanOnly.coverage!.assessed_weight_share).toBeLessThan(SCOREABLE_MIN_COVERAGE);
    expect(scanOnly.coverage!.scoreable).toBe(false);

    // Everything answered (badly) — fully measured, so the 0 is real and shown.
    const fullyAssessed = score(
      base({
        ...worstEvidence(),
        intake: Object.fromEntries(
          pack.controls.flatMap((c) => c.satisfied_by.intake_questions).map((q) => [q, "open" as const]),
        ),
        documents: Object.fromEntries(
          pack.controls.flatMap((c) => c.satisfied_by.artifact_types).map((a) => [a, "open" as const]),
        ),
      }),
    );
    expect(fullyAssessed.coverage!.assessed_controls).toBe(
      fullyAssessed.coverage!.applicable_controls,
    );
    expect(fullyAssessed.coverage!.assessed_weight_share).toBe(1);
    expect(fullyAssessed.coverage!.scoreable).toBe(true);

    // Best evidence is also fully assessed — coverage is about being MEASURED,
    // not about passing.
    expect(score(base(bestEvidence())).coverage!.scoreable).toBe(true);
  });

  test("unassessed is exactly the complement of assessed", () => {
    const a = score(base(worstEvidence()));
    const applicable = a.controls.filter((c) => c.state !== "not_applicable");
    const unassessed = applicable.filter((c) => c.open_reason === "unassessed").length;
    expect(a.coverage!.applicable_controls - a.coverage!.assessed_controls).toBe(unassessed);
  });
});

describe("multi-channel evidence resolution", () => {
  /** A control declaring one channel must resolve exactly as it did before
   * multi-channel support existed — the reference implementation below is the
   * pre-change logic, asserted across the whole evidence space. */
  const singleChannelReference = (
    control: (typeof pack.controls)[number],
    ev: EvidenceInput,
  ): { state: string; reason?: string } => {
    const withReason = (state: string, hasEvidence: boolean) =>
      state === "satisfied" ? { state } : { state, reason: hasEvidence ? "confirmed_gap" : "unassessed" };
    const worst = (states: (string | undefined)[]) => {
      const order = ["open", "partial", "satisfied"];
      let w = "satisfied";
      for (const s of states) {
        const st = s ?? "open";
        if (order.indexOf(st) < order.indexOf(w)) w = st;
      }
      return w;
    };
    switch (control.evidence_source) {
      case "scan": {
        const ds = control.satisfied_by.detectors;
        if (!ds.some((d) => ev.detector_findings[d] !== undefined))
          return { state: "open", reason: "unassessed" };
        return ds.some((d) => ev.detector_findings[d])
          ? { state: "open", reason: "confirmed_gap" }
          : { state: "satisfied" };
      }
      case "intake": {
        const s = control.satisfied_by.intake_questions.map((q) => ev.intake[q]);
        return withReason(worst(s), s.some((x) => x !== undefined));
      }
      case "document": {
        const s = control.satisfied_by.artifact_types.map((a) => ev.documents[a]);
        return withReason(worst(s), s.some((x) => x !== undefined));
      }
    }
  };

  const isSingleChannel = (c: (typeof pack.controls)[number]): boolean =>
    [c.satisfied_by.detectors, c.satisfied_by.intake_questions, c.satisfied_by.artifact_types]
      .filter((ch) => ch.length > 0).length === 1;

  test("single-channel controls resolve identically to the pre-change logic, across the evidence space", () => {
    const ev = worstEvidence();
    const best = bestEvidence();
    const steps: (() => void)[] = [
      ...Object.keys(ev.detector_findings).map((d) => () => { ev.detector_findings[d] = false; }),
      ...Object.keys(best.intake).map((q) => () => { ev.intake[q] = "satisfied"; }),
      ...Object.keys(best.documents).map((a) => () => { ev.documents[a] = "satisfied"; }),
    ];
    const checkAll = () => {
      for (const control of pack.controls) {
        if (!isSingleChannel(control)) continue;
        const got = resolveControl(control, ev);
        const want = singleChannelReference(control, ev);
        expect({ state: got.state, ...(got.reason && { reason: got.reason }) }, control.id).toEqual(want);
      }
    };
    checkAll();
    for (const apply of steps) {
      apply();
      checkAll();
    }
  });

  test("a clean detector alone cannot satisfy a control that also declares an intake question", () => {
    const hybrid = pack.controls.find(
      (c) => c.satisfied_by.detectors.length > 0 && c.satisfied_by.intake_questions.length > 0,
    );
    if (!hybrid) return; // pack has no hybrids yet — nothing to assert
    const detector = hybrid.satisfied_by.detectors[0]!;
    const question = hybrid.satisfied_by.intake_questions[0]!;

    // scan clean, questionnaire unanswered → open, and honestly labelled
    const cleanScanOnly: EvidenceInput = {
      detector_findings: { [detector]: false },
      intake: {},
      documents: {},
    };
    expect(resolveControl(hybrid, cleanScanOnly)).toEqual({
      state: "open",
      reason: "unassessed",
    });

    // both channels clear → satisfied
    expect(
      resolveControl(hybrid, {
        detector_findings: { [detector]: false },
        intake: { [question]: "satisfied" },
        documents: {},
      }),
    ).toEqual({ state: "satisfied" });

    // detector fires → confirmed gap even with the questionnaire answered well
    expect(
      resolveControl(hybrid, {
        detector_findings: { [detector]: true },
        intake: { [question]: "satisfied" },
        documents: {},
      }),
    ).toEqual({ state: "open", reason: "confirmed_gap" });
  });

  test("uses a control-specific document verdict instead of an artifact roll-up", () => {
    const control = pack.controls.find(
      (c) => c.satisfied_by.artifact_types.length > 0 && c.satisfied_by.detectors.length === 0 && c.satisfied_by.intake_questions.length === 0,
    );
    if (!control) return;
    const artifact = control.satisfied_by.artifact_types[0]!;
    expect(resolveControl(control, {
      detector_findings: {},
      intake: {},
      documents: { [artifact]: "open" },
      documents_by_control: { [control.id]: "satisfied" },
    })).toEqual({ state: "satisfied" });
  });

  test("output always validates against the AssessmentResult schema", () => {
    // score() parses through the schema internally; reaching here means it passed
    const a = score(base(worstEvidence()));
    expect(a.pack).toBe("sdaia-ethics@2025.2");
  });
});

describe("self_declared_score — what is claimed vs what is evidenced", () => {
  /** Declarations resolve to `partial`, and half-weight arithmetic tops out
   * near 48 — so a client who genuinely holds every document still sees red.
   * That number alone reads as "you have nothing", which is wrong. Renderers
   * show two: what is EVIDENCED (`score`) and what is CLAIMED. */
  const allDeclared = (): EvidenceInput => ({
    detector_findings: Object.fromEntries(
      [...new Set(pack.controls.flatMap((c) => c.satisfied_by.detectors))].map((d) => [d, false]),
    ),
    intake: {},
    documents: Object.fromEntries(
      [...new Set(pack.controls.flatMap((c) => c.satisfied_by.artifact_types))].map((t) => [
        t,
        "partial" as const,
      ]),
    ),
  });

  test("equals the score when nothing is partial", () => {
    const a = score(base(worstEvidence()));
    expect(a.self_declared_score).toBe(a.score);
  });

  test("a fully-declaring client sees a real number where the evidenced score is red", () => {
    const a = score(base(allDeclared()));
    // the measured product problem this exists to solve
    expect(a.score).toBeLessThanOrEqual(GATE_CAP);
    expect(a.self_declared_score!).toBeGreaterThan(a.score);
    expect(a.self_declared_score!).toBeGreaterThan(GATE_CAP);
  });

  test("never drives the zone — a claim is not evidence-readiness (§8.1)", () => {
    const a = score(base(allDeclared()));
    // the zone must follow the evidenced score, which is still capped red
    expect(a.zone).toBe("red");
  });

  test("is never lower than the score", () => {
    for (const evidence of [worstEvidence(), bestEvidence(), allDeclared()]) {
      const a = score(base(evidence));
      expect(a.self_declared_score!).toBeGreaterThanOrEqual(a.score);
    }
  });

  test("full verified evidence leaves no gap between claimed and evidenced", () => {
    const a = score(base(bestEvidence()));
    expect(a.self_declared_score).toBe(a.score);
  });

  test("is deterministic", () => {
    expect(score(base(allDeclared())).self_declared_score).toBe(
      score(base(allDeclared())).self_declared_score,
    );
  });

  /** THE DISTINCTION DOCUMENT ANALYSIS CREATES.
   *
   * Promoting every `partial` was right while every partial in the document
   * channel was a self-declaration. Once `packages/docanalysis` can return a
   * considered `partial` — "we read it and it is half there" — promoting that
   * too reports a JUDGEMENT as a CLAIM: the client never asserted the document
   * was complete, a reviewer found it was not, and inflating the claimed number
   * with it overstates the very gap the two numbers exist to measure. */
  describe("a judged partial is not a claim", () => {
    /** Same states as `allDeclared`, but the impact assessment has been READ. */
    const withJudgedImpact = (provenance: "analyzed" | "human"): EvidenceInput => ({
      ...allDeclared(),
      document_provenance: { "impact-assessment": provenance },
    });

    test("the claimed number drops once a document is judged rather than declared", () => {
      const declared = score(base(allDeclared()));
      const judged = score(base(withJudgedImpact("analyzed")));
      // Same evidenced score — a partial earns half weight either way.
      expect(judged.score).toBe(declared.score);
      // But 22 SDAIA controls hang off impact-assessment, so refusing to
      // promote a verdict moves the claimed number materially.
      expect(judged.self_declared_score!).toBeLessThan(declared.self_declared_score!);
    });

    test("a human verdict is treated the same as an analyzed one", () => {
      expect(score(base(withJudgedImpact("human"))).self_declared_score).toBe(
        score(base(withJudgedImpact("analyzed"))).self_declared_score,
      );
    });

    test("a verdict on a GATE document collapses the claimed number to the cap", () => {
      // impact-assessment carries PD.14, a gate. A declared claim lets the
      // claimed number assume the gate would clear; a reviewer who read the
      // document and found it short does not. So the claimed score is capped
      // exactly like the evidenced one — no claim can wave away a finding.
      const judged = score(base(withJudgedImpact("analyzed")));
      expect(judged.self_declared_score).toBe(GATE_CAP);
      expect(judged.capped_by_gates.length).toBeGreaterThan(0);
    });

    test("declared partials are still promoted when the judged artifact is not a gate", () => {
      const judged = score(
        base({ ...allDeclared(), document_provenance: { "training-record": "analyzed" } }),
      );
      // Only the judged artifact is held back; everything still merely claimed
      // keeps counting toward the claimed number.
      expect(judged.self_declared_score!).toBeGreaterThan(judged.score);
      expect(judged.self_declared_score!).toBeLessThan(
        score(base(allDeclared())).self_declared_score!,
      );
    });

    test("absent provenance means declared — every pre-docanalysis file still reads the same", () => {
      const { document_provenance: _omitted, ...noProvenance } = withJudgedImpact("analyzed");
      expect(score(base(noProvenance)).self_declared_score).toBe(
        score(base(allDeclared())).self_declared_score,
      );
    });

    test("provenance never touches the evidenced score", () => {
      // The evidenced number is provenance-blind on purpose: in both cases
      // nobody has shown the control is met.
      for (const p of ["analyzed", "human"] as const)
        expect(score(base(withJudgedImpact(p))).score).toBe(score(base(allDeclared())).score);
    });

    test("a judged SATISFIED document is unaffected — there is nothing to promote", () => {
      const readAndAccepted: EvidenceInput = {
        ...allDeclared(),
        documents: Object.fromEntries(
          Object.keys(allDeclared().documents).map((t) => [t, "satisfied" as const]),
        ),
        document_provenance: Object.fromEntries(
          Object.keys(allDeclared().documents).map((t) => [t, "analyzed" as const]),
        ),
      };
      const a = score(base(readAndAccepted));
      expect(a.self_declared_score).toBe(a.score);
    });
  });
});

describe("verification_tier — how the headline was verified", () => {
  const declaredDocs = (): EvidenceInput => ({
    detector_findings: {},
    intake: {},
    documents: Object.fromEntries(allArtifactTypes().map((a) => [a, "partial" as const])),
  });

  test("absent when no documents are in evidence", () => {
    expect(score(base(worstEvidence())).verification_tier).toBeUndefined();
  });

  test("withheld with the headline when coverage is too thin to publish a score", () => {
    // A single human-attested document out of ten would otherwise badge a score
    // that is mostly unassessed as "human-attested". If coverage is too thin to
    // publish the number, it is too thin to publish a claim about the number.
    const oneDoc: EvidenceInput = {
      detector_findings: {},
      intake: {},
      documents: { "impact-assessment": "satisfied" },
      document_provenance: { "impact-assessment": "human" },
    };
    const a = score(base(oneDoc));
    expect(a.coverage?.scoreable).toBe(false);
    expect(a.verification_tier).toBeUndefined();
  });

  test("self-declared when documents are only declared", () => {
    expect(score(base(declaredDocs())).verification_tier).toBe("self-declared");
  });

  test("self-declared when the only analyzer is the lexical judge", () => {
    // lexical judge is capped at partial — no document can be model-verified
    const ev: EvidenceInput = {
      ...declaredDocs(),
      document_provenance: Object.fromEntries(allArtifactTypes().map((a) => [a, "analyzed" as const])),
    };
    expect(score(base(ev)).verification_tier).toBe("self-declared");
  });

  test("self-declared when any artifact is declared (weakest wins)", () => {
    // One model-verified artifact does not lift the headline if others are
    // still self-declared claims — the headline is only as verified as the
    // weakest evidence source.
    const allAnalyzed = allArtifactTypes();
    const prov = Object.fromEntries(allAnalyzed.map((a) => [a, "analyzed" as const]));
    const maxState = Object.fromEntries(allAnalyzed.map((a) => [a, "satisfied" as const]));
    // override one to declared (no provenance entry = declared)
    delete prov["impact-assessment"];
    delete maxState["impact-assessment"];
    const ev: EvidenceInput = {
      ...declaredDocs(),
      document_provenance: prov,
      document_max_state: maxState,
    };
    expect(score(base(ev)).verification_tier).toBe("self-declared");
  });

  test("model-verified when every analyzed document is judged by a model", () => {
    const allAnalyzed = allArtifactTypes();
    const ev: EvidenceInput = {
      ...declaredDocs(),
      document_provenance: Object.fromEntries(allAnalyzed.map((a) => [a, "analyzed" as const])),
      document_max_state: Object.fromEntries(allAnalyzed.map((a) => [a, "satisfied" as const])),
    };
    expect(score(base(ev)).verification_tier).toBe("model-verified");
  });

  test("human-attested when all documents are human-reviewed", () => {
    const allHuman = allArtifactTypes();
    const ev: EvidenceInput = {
      ...declaredDocs(),
      document_provenance: Object.fromEntries(allHuman.map((a) => [a, "human" as const])),
    };
    expect(score(base(ev)).verification_tier).toBe("human-attested");
  });

  test("model-verified when one doc is human and another is model (weakest decides)", () => {
    // All artifacts start as model-verified; one is promoted to human.
    // The weakest is model-verified, so the headline is model-verified, not human-attested.
    const types = allArtifactTypes();
    const prov: Record<string, DocumentProvenance> = Object.fromEntries(
      types.map((a) => [a, "analyzed" as const]),
    );
    const maxState = Object.fromEntries(types.map((a) => [a, "satisfied" as const]));
    prov["impact-assessment"] = "human";
    delete maxState["impact-assessment"];
    const ev: EvidenceInput = {
      ...declaredDocs(),
      document_provenance: prov,
      document_max_state: maxState,
    };
    expect(score(base(ev)).verification_tier).toBe("model-verified");
  });
});
