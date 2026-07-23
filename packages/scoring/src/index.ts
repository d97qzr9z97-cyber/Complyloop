import {
  AssessmentResult,
  GATE_CAP,
  zoneForScore,
  type Control,
  type ControlState,
  type FrameworkPack,
  type GapPlanItem,
  type OpenReason,
  type RiskTier,
  type SystemKind,
} from "@complyloop/shared";

/** PLAN.md §5 1.5 — deterministic scoring. Pure functions, no LLM anywhere
 * in this path (§8.3). Model:
 *  - applicability filters controls out of the denominator entirely (N/A);
 *  - pillar score = 100 · Σ(earned weight) / Σ(applicable weight), where
 *    satisfied earns full weight and partial earns half;
 *  - headline = weight-proportional roll-up across pillars;
 *  - open gate controls cap the headline at GATE_CAP (zones per §1.4);
 *  - gap plan ranks open/partial controls by headline points per effort-day. */

export interface ClientProfile {
  /** highest risk tier among the client's systems */
  risk_tier: RiskTier;
  system_kinds: SystemKind[];
}

/** Evidence states resolved per evidence channel (the caller — CLI/platform —
 * maps raw findings, intake answers, and document scores to these). */
export interface EvidenceInput {
  /** detector id → true when the detector fired (i.e., the control is violated) */
  detector_findings: Record<string, boolean>;
  /** intake question id → state the answer resolves to */
  intake: Record<string, ControlState>;
  /** artifact type → state from document analysis / generation review */
  documents: Record<string, ControlState>;
  /** evidence references (finding ids, doc ids) per control id, for the report */
  evidence_refs?: Record<string, string[]>;
}

export function isApplicable(control: Control, profile: ClientProfile): boolean {
  return (
    control.applicability.risk_tiers.includes(profile.risk_tier) &&
    control.applicability.system_kinds.some((k) => profile.system_kinds.includes(k))
  );
}

/** A control's resolved state plus, when it is open/partial, WHY — so the
 * report can split "you have not told us yet" (unassessed) from "we checked and
 * it falls short" (confirmed_gap). Both earn 0; only the client action differs. */
export interface ResolvedControl {
  state: ControlState;
  reason?: OpenReason;
}

/** open_reason is meaningful only for open/partial; satisfied/N-A carry none. */
function withReason(state: ControlState, hasEvidence: boolean): ResolvedControl {
  if (state === "satisfied" || state === "not_applicable") return { state };
  return { state, reason: hasEvidence ? "confirmed_gap" : "unassessed" };
}

export function resolveControl(control: Control, evidence: EvidenceInput): ResolvedControl {
  switch (control.evidence_source) {
    case "scan": {
      const scanned = control.satisfied_by.detectors.some(
        (d) => evidence.detector_findings[d] !== undefined,
      );
      if (!scanned) return { state: "open", reason: "unassessed" }; // never assumed clean
      const fired = control.satisfied_by.detectors.some((d) => evidence.detector_findings[d]);
      return fired ? { state: "open", reason: "confirmed_gap" } : { state: "satisfied" };
    }
    case "intake": {
      const states = control.satisfied_by.intake_questions.map((q) => evidence.intake[q]);
      return withReason(worstState(states), states.some((s) => s !== undefined));
    }
    case "document": {
      const states = control.satisfied_by.artifact_types.map((a) => evidence.documents[a]);
      return withReason(worstState(states), states.some((s) => s !== undefined));
    }
  }
}

/** State-only view, kept for callers that do not need the reason. */
export function resolveControlState(control: Control, evidence: EvidenceInput): ControlState {
  return resolveControl(control, evidence).state;
}

const STATE_ORDER: ControlState[] = ["open", "partial", "satisfied"];
function worstState(states: (ControlState | undefined)[]): ControlState {
  let worst: ControlState = "satisfied";
  for (const s of states) {
    const state = s ?? "open"; // missing evidence = open, never benefit of the doubt
    if (STATE_ORDER.indexOf(state) < STATE_ORDER.indexOf(worst)) worst = state;
  }
  return worst;
}

const EARN: Record<ControlState, number> = { satisfied: 1, partial: 0.5, open: 0, not_applicable: 0 };

export interface ScoreInput {
  client: string;
  assessed_at: string; // ISO datetime, caller-supplied for determinism
  pack: FrameworkPack;
  profile: ClientProfile;
  evidence: EvidenceInput;
  inputs?: { findings_file?: string; intake_id?: string; documents?: string[] };
}

export function score(input: ScoreInput): AssessmentResult {
  const { pack, profile, evidence } = input;

  const resolved = pack.controls.map((control) => {
    const r = isApplicable(control, profile)
      ? resolveControl(control, evidence)
      : ({ state: "not_applicable" } as ResolvedControl);
    return { control, state: r.state, reason: r.reason };
  });

  const applicable = resolved.filter((r) => r.state !== "not_applicable");
  const totalWeight = applicable.reduce((s, r) => s + r.control.weight, 0);

  const pillars = pack.pillars.map((pillar) => {
    const inPillar = applicable.filter((r) => r.control.pillar === pillar);
    const max = inPillar.reduce((s, r) => s + r.control.weight, 0);
    const earned = inPillar.reduce((s, r) => s + r.control.weight * EARN[r.state], 0);
    return {
      pillar,
      score: max === 0 ? 100 : Math.round((100 * earned) / max),
      max: 100 as const,
    };
  });

  const earnedTotal = applicable.reduce((s, r) => s + r.control.weight * EARN[r.state], 0);
  // Exact uncapped roll-up (fractional). The displayed headline rounds this;
  // the gap plan and report reconcile against the exact value.
  const rawScoreExact = totalWeight === 0 ? 100 : (100 * earnedTotal) / totalWeight;
  const finalScore = Math.round(rawScoreExact);

  const openGates = applicable
    .filter((r) => r.control.gate && r.state !== "satisfied")
    .map((r) => r.control.id);
  const cappedScore = openGates.length > 0 ? Math.min(finalScore, GATE_CAP) : finalScore;

  /** Exact headline points a control is worth if moved to satisfied — no
   * per-control rounding (that dropped ~20 points across the plan). Summed over
   * every open/partial control this equals 100 − raw_score, by construction. */
  const pointsFor = (r: (typeof resolved)[number]) =>
    totalWeight === 0 ? 0 : (100 * r.control.weight * (1 - EARN[r.state])) / totalWeight;

  const gapItems = applicable
    .filter((r) => r.state === "open" || r.state === "partial")
    .map((r) => ({
      control: r.control.id,
      points: pointsFor(r),
      effort_days: r.control.effort_days,
      remediation_type: r.control.remediation_type,
      unlocks_cap: r.control.gate,
    }))
    .sort(
      (a, b) =>
        Number(b.unlocks_cap) - Number(a.unlocks_cap) || // gates first: they unlock the cap
        b.points / b.effort_days - a.points / a.effort_days ||
        a.control.localeCompare(b.control),
    );

  const gap_plan: GapPlanItem[] = gapItems.map((item, i) => ({ ...item, rank: i + 1 }));

  return AssessmentResult.parse({
    client: input.client,
    pack: `${pack.framework}@${pack.pack_version}`,
    assessed_at: input.assessed_at,
    inputs: { documents: [], ...input.inputs },
    score: cappedScore,
    raw_score: rawScoreExact,
    zone: zoneForScore(cappedScore),
    capped_by_gates: openGates,
    pillars,
    controls: resolved.map((r) => ({
      id: r.control.id,
      state: r.state,
      points_available: r.state === "not_applicable" ? 0 : pointsFor(r),
      ...(r.reason !== undefined && { open_reason: r.reason }),
      evidence: evidence.evidence_refs?.[r.control.id] ?? [],
    })),
    gap_plan,
  });
}
