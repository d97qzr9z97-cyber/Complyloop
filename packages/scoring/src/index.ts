import {
  AssessmentResult,
  GATE_CAP,
  MultiAssessment,
  SCOREABLE_MIN_COVERAGE,
  VerificationTier,
  zoneForScore,
  type Control,
  type ControlState,
  type DocumentProvenance,
  type FrameworkPack,
  type GapPlanItem,
  type MultiActionKind,
  type OpenReason,
  type RiskTier,
  type SystemKind,
  type VerificationTier as VerificationTierType,
} from "@complyloop/shared";

/** PLAN.md §5 1.5 — deterministic scoring. Pure functions, no LLM anywhere
 * in this path (§8.3). Model:
 *  - applicability filters controls out of the denominator entirely (N/A);
 *  - pillar score = 100 · Σ(earned weight) / Σ(applicable weight), where
 *    satisfied earns full weight and partial earns half;
 *  - headline = weight-proportional roll-up across pillars;
 *  - a control resolves to the WORST state across every evidence channel it
 *    declares, so a narrow clean detector cannot credit a broad requirement;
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
  /** artifact type → state from declaration, document analysis, or human review */
  documents: Record<string, ControlState>;
  /** artifact type → how that state was arrived at. An absent key means
   *  `declared`, which is what every documents file written before docanalysis
   *  meant. Read ONLY by `self_declared_score` — the evidenced score is
   *  provenance-blind on purpose: a `partial` earns half weight whether it is a
   *  claim or a considered verdict, because in both cases nobody has shown the
   *  control is met. */
  document_provenance?: Record<string, DocumentProvenance>;
  /** artifact type → the judge's max_state from the judgement log. Lets the scorer
   *  distinguish a model judgement (can award satisfied) from the lexical judge
   *  (capped at partial) without string-matching analyzer ids. */
  document_max_state?: Record<string, ControlState>;
  /** control id → the most specific document judgement available. When a
   * document analyzer records per-control verdicts, this replaces the
   * artifact-level roll-up for that control; the artifact roll-up remains the
   * fallback for controls without a specific verdict. */
  documents_by_control?: Record<string, ControlState>;
  documents_by_control_provenance?: Record<string, DocumentProvenance>;
  documents_by_control_max_state?: Record<string, ControlState>;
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

/** One evidence channel's verdict. `assessed` distinguishes "we looked and it
 * falls short" from "nothing came back", which is what `open_reason` reports. */
interface ChannelResult {
  state: ControlState;
  assessed: boolean;
}

/** Scan channel: a detector that never ran leaves the control unevidenced —
 * silence from an absent scan is not a pass. */
function resolveScanChannel(
  detectors: string[],
  findings: Record<string, boolean>,
): ChannelResult {
  const scanned = detectors.some((d) => findings[d] !== undefined);
  if (!scanned) return { state: "open", assessed: false }; // never assumed clean
  const fired = detectors.some((d) => findings[d]);
  return { state: fired ? "open" : "satisfied", assessed: true };
}

/** Intake / document channels: worst declared state, missing answers → open. */
function resolveStateChannel(
  keys: string[],
  states: Record<string, ControlState>,
): ChannelResult {
  const found = keys.map((k) => states[k]);
  return { state: worstState(found), assessed: found.some((s) => s !== undefined) };
}

/** Resolve a control across EVERY channel it declares, taking the worst.
 *
 * Most controls declare one channel, and for those this is exactly the old
 * single-channel behaviour. The reason it takes all of them: a clean detector
 * is necessary but rarely sufficient. `data-residency-signal` staying silent
 * means "no foreign-region red flag in the code" — it does not mean the client
 * follows the National Data Management standards SDAIA PD.17 actually asks
 * about. Crediting the whole control on the narrow signal is how a scanner
 * tells a client they are covered when they are not (§8 precision rule).
 *
 * So a control may declare a detector AND an intake question: the detector can
 * still *fail* it outright (confirmed gap, no questionnaire needed), while a
 * clean scan only leaves it open-and-unassessed until the client answers. The
 * two states drive different client actions, which is the whole point of
 * `open_reason`.
 *
 * `control.evidence_source` remains the control's PRIMARY channel — it labels
 * how the control is chiefly evidenced (report grouping, effort/remediation
 * defaults) and no longer decides, on its own, what gets scored. */
export function resolveControl(control: Control, evidence: EvidenceInput): ResolvedControl {
  const { detectors, intake_questions, artifact_types } = control.satisfied_by;
  const channels: ChannelResult[] = [];
  if (detectors.length > 0)
    channels.push(resolveScanChannel(detectors, evidence.detector_findings));
  if (intake_questions.length > 0)
    channels.push(resolveStateChannel(intake_questions, evidence.intake));
  if (artifact_types.length > 0) {
    const specific = evidence.documents_by_control?.[control.id];
    if (specific !== undefined) {
      const artifact = resolveStateChannel(artifact_types, evidence.documents);
      // The artifact roll-up carries the lexical judge's conservative floor.
      // A control-specific verdict may improve that floor, but must not turn a
      // cue miss into a confirmed gap.
      channels.push({ state: combineSpecificWithArtifactFloor(specific, artifact.state), assessed: true });
    } else channels.push(resolveStateChannel(artifact_types, evidence.documents));
  }

  // A control declaring no channel at all cannot be evidenced — fail closed.
  if (channels.length === 0) return { state: "open", reason: "unassessed" };

  const state = worstState(channels.map((c) => c.state));
  // An observed shortfall outranks silence: the client's next action is "fix
  // it", not "tell us about it".
  const confirmed = channels.some((c) => c.assessed && c.state !== "satisfied");
  return withReason(state, confirmed);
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

function combineSpecificWithArtifactFloor(a: ControlState, b: ControlState): ControlState {
  if (a === "satisfied" || b === "satisfied") return "satisfied";
  if (a === "partial" || b === "partial") return "partial";
  return "open";
}

const EARN: Record<ControlState, number> = { satisfied: 1, partial: 0.5, open: 0, not_applicable: 0 };

/** Is this control's `partial` something the CLIENT claimed, or something a
 * reviewer/analyzer concluded?
 *
 * Used only by `self_declared_score`, which asks "what if everything the client
 * says is true?". A partial that came from reading the document is not a claim
 * awaiting verification — it IS the verification, and it came back short.
 *
 * Scoped to the document channel because that is the only channel with
 * provenance: an intake partial is always a client statement about their own
 * business, so it stays promotable. A control whose partial is judged in ANY of
 * its artifacts is not promotable — under worst-across (rule §0.3.3) that
 * judged shortfall is what is holding the control down, so waving it away would
 * be promoting exactly the finding a reviewer just made. */
function isClaimedPartial(control: Control, evidence: EvidenceInput): boolean {
  if ((evidence.documents_by_control_provenance?.[control.id] ?? "declared") !== "declared")
    return false;
  return !control.satisfied_by.artifact_types.some(
    (a) =>
      evidence.documents[a] === "partial" &&
      (evidence.document_provenance?.[a] ?? "declared") !== "declared",
  );
}

const TIER_ORDER: VerificationTierType[] = ["self-declared", "model-verified", "human-attested"];

/** How the DOCUMENT evidence was verified — the weakest source across every
 *  artifact decides, because a chain is as strong as its weakest link.
 *
 *  IT DESCRIBES THE DOCUMENT CHANNEL, NOT THE HEADLINE. That distinction is
 *  load-bearing and the renderers must say so: a client who supplies one
 *  model-read document and nothing else would otherwise get a "model-verified"
 *  badge beside a score built almost entirely out of detector output and
 *  absence. The badge answers "how good is the document evidence", never "how
 *  good is the number" — the i18n strings carry the `Documents:` prefix for
 *  exactly this reason, and removing it would restore the overclaim.
 *
 *  A lexical verdict counts as `self-declared`, not `model-verified`: it is
 *  capped at `partial` and so can never establish that a requirement was MET
 *  (§0.7). Only a judge permitted to award `satisfied` has verified anything. */
function deriveVerificationTier(evidence: EvidenceInput): VerificationTierType | undefined {
  const artifacts = Object.keys(evidence.documents);
  const controls = Object.keys(evidence.documents_by_control_provenance ?? {});
  if (artifacts.length === 0 && controls.length === 0) return undefined;

  let weakest = 2; // index into TIER_ORDER; start at the strongest
  for (const artifact of artifacts) {
    const provenance = evidence.document_provenance?.[artifact] ?? "declared";
    // `analyzed` only counts as verified when the judge could have said
    // "satisfied". A lexical judge structurally could not, so its verdict sits
    // beside a claim rather than above it.
    const tier =
      provenance === "human"
        ? 2
        : provenance === "analyzed" && evidence.document_max_state?.[artifact] === "satisfied"
          ? 1
          : 0;
    weakest = Math.min(weakest, tier);
    if (weakest === 0) break; // cannot go lower
  }
  for (const control of controls) {
    const provenance = evidence.documents_by_control_provenance?.[control] ?? "declared";
    const tier =
      provenance === "human"
        ? 2
        : provenance === "analyzed" && evidence.documents_by_control_max_state?.[control] === "satisfied"
          ? 1
          : 0;
    weakest = Math.min(weakest, tier);
    if (weakest === 0) break;
  }
  return TIER_ORDER[weakest];
}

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

  /** What the headline would be if every partially-evidenced control were
   * accepted in full — every self-declaration taken at face value.
   *
   * Why it exists: with declarations resolving to `partial` (half weight), a
   * client who genuinely holds every document still scores ~48/red, because
   * half-weight arithmetic tops out there and partial gates never clear. That
   * number alone reads as "you have nothing", which is both demoralising and
   * wrong. So the renderers show two: what is EVIDENCED, and what is CLAIMED.
   * The gap between them is the whole argument for a real review.
   *
   * Deliberately not the zone input: a claim never makes anyone
   * "evidence-ready" (§8.1). Gates are recomputed under the promoted states —
   * a client claiming their gate documents exist should see the uncapped
   * number, since that is precisely the "if this is all true" figure.
   *
   * ONLY CLAIMS ARE PROMOTED. Promoting every `partial` was right while every
   * partial in the document channel was a self-declaration. Once document
   * analysis can return a considered `partial` — "we read it and it is half
   * there" — promoting that too would report a JUDGEMENT as a CLAIM: the
   * client never asserted the document was complete, a reviewer found it was
   * not, and inflating the claimed number with it overstates the very gap the
   * two numbers exist to measure. A judged partial therefore stays partial in
   * BOTH numbers, and the 46-point gap shrinks as documents get read — which is
   * exactly what "turning 94 into a verified number" has to look like. */
  const promoted = applicable.map((r) =>
    r.state === "partial" && isClaimedPartial(r.control, evidence) ? "satisfied" : r.state,
  );
  const claimedWeight = applicable.reduce(
    (s, r, i) => s + r.control.weight * EARN[promoted[i]!],
    0,
  );
  const claimedScore = totalWeight === 0 ? 100 : Math.round((100 * claimedWeight) / totalWeight);
  const claimedGatesOpen = applicable.some((r, i) => r.control.gate && promoted[i] !== "satisfied");
  const selfDeclaredScore = claimedGatesOpen ? Math.min(claimedScore, GATE_CAP) : claimedScore;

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

  // Coverage: how much of the applicable weight anyone has actually looked at.
  // "unassessed" is precisely the case where every declared channel stayed
  // silent, so it is the complement of assessed — no separate bookkeeping.
  const assessed = applicable.filter((r) => r.reason !== "unassessed");
  const assessedWeight = assessed.reduce((s, r) => s + r.control.weight, 0);
  const assessedShare = totalWeight === 0 ? 1 : assessedWeight / totalWeight;
  const coverage = {
    applicable_controls: applicable.length,
    assessed_controls: assessed.length,
    assessed_weight_share: assessedShare,
    scoreable: assessedShare >= SCOREABLE_MIN_COVERAGE,
  };

  return AssessmentResult.parse({
    client: input.client,
    pack: `${pack.framework}@${pack.pack_version}`,
    assessed_at: input.assessed_at,
    inputs: { documents: [], ...input.inputs },
    score: cappedScore,
    raw_score: rawScoreExact,
    self_declared_score: selfDeclaredScore,
    coverage,
    zone: zoneForScore(cappedScore),
    capped_by_gates: openGates,
    // Withheld with the headline: when coverage is too thin to publish a score,
    // it is also too thin to publish a claim about how that score was verified.
    ...(coverage.scoreable && { verification_tier: deriveVerificationTier(evidence) }),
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

// ---------------------------------------------------------------------------
// Multi-framework assessment — PLAN.md §7.3
// ---------------------------------------------------------------------------

/** One framework's inputs to a multi-framework run. Each framework is scored
 *  independently; only the ACTION PLAN is combined, because that is the only
 *  thing the client does once. */
export interface MultiFrameworkInput {
  pack: FrameworkPack;
  evidence: EvidenceInput;
  inputs?: ScoreInput["inputs"];
}

export interface MultiScoreInput {
  client: string;
  assessed_at: string; // ISO datetime, caller-supplied for determinism (§8.6)
  profile: ClientProfile;
  /** ≥1. With one entry this is a thin wrapper over `score()` — the plan then
   *  has one framework's gaps regrouped by work unit, which is still useful
   *  (SDAIA's 75 controls become ~10 documents) but is not the cross-sell. */
  frameworks: MultiFrameworkInput[];
}

/** The unit of client work that closes a control.
 *
 *  Grouping follows the channel the PACK says evidences the control, not the
 *  control's own wording: 75 SDAIA controls are evidenced by ten documents, so
 *  a work plan that lists 75 rows is telling the client to write the same
 *  document twenty times. In the shipped packs this collapses SDAIA 75 → 17
 *  units and PDPL 26 → 12.
 *
 *  `remediation_type` decides only the ordering of preference:
 *  - `code` + a detector → the code fix. A fired detector is a finding the
 *    client can act on immediately, so it outranks the artifact the control also
 *    references (PDPL ART-29 declares both: fix the residency signal, and keep
 *    the record).
 *  - otherwise an artifact, when the control names one — including `process`
 *    controls, because the artifact-first model (§0.5.2) is exactly the claim
 *    that holding the document is how a process requirement is evidenced.
 *  - a leftover detector, then the control id for a genuine organizational step.
 *
 *  `artifact_types[0]` is the primary artifact: authored packs list one artifact
 *  per control today (asserted in the test), so the first element is
 *  unambiguous. If a pack ever offers a control two alternative artifacts, the
 *  first is attributed and the alternative remains reachable only through that
 *  control's own row — never as a second action, which would double-count its
 *  points.
 *
 *  `process` keeps the control id as its key: two organizational steps are never
 *  the same step, so they must never merge. */
export interface ActionUnit {
  kind: MultiActionKind;
  key: string;
}

export function actionUnitFor(control: Control): ActionUnit {
  const { artifact_types, detectors } = control.satisfied_by;
  if (control.remediation_type === "code" && detectors.length > 0)
    return { kind: "code", key: detectors[0]! };
  if (artifact_types.length > 0) return { kind: "artifact", key: artifact_types[0]! };
  if (detectors.length > 0) return { kind: "code", key: detectors[0]! };
  return { kind: "process", key: control.id };
}

interface ActionAccumulator {
  kind: MultiActionKind;
  key: string;
  points: Record<string, number>;
  controls: Record<string, string[]>;
  unlocks_cap: Record<string, string[]>;
  effort_days: number;
}

/** Score N frameworks from one scan and produce ONE deduplicated work plan.
 *
 *  Scoring itself is untouched: each framework goes through `score()`, so the
 *  per-framework numbers, zones, gate caps and coverage gating are exactly what
 *  a single-pack run would produce. `MultiAssessment` then asserts (at the
 *  schema boundary, not by convention) that the regrouped plan is a partition
 *  of those gap items and still worth the same points per framework.
 *
 *  Deliberate choices, all of them cheap to revisit:
 *  - Effort is the MAX of the grouped controls, never the sum: writing the
 *    impact assessment once satisfies every control it evidences, so summing
 *    would bill the client once per control for one document.
 *  - Points stay per framework. There is no combined/deduped total, because a
 *    SDAIA point and a PDPL point are shares of different denominators; adding
 *    them would produce a number that means nothing. Ordering may use the sum
 *    as a heuristic; display never shows it.
 *  - Gates rank first, as in the single-pack plan: unlocking a cap is worth
 *    more than the control's own points. */
export function scoreMulti(input: MultiScoreInput): MultiAssessment {
  if (input.frameworks.length === 0)
    throw new Error("scoreMulti needs at least one framework — use score() for a single pack");

  const frameworks = input.frameworks.map((f) =>
    score({
      client: input.client,
      assessed_at: input.assessed_at,
      pack: f.pack,
      profile: input.profile,
      evidence: f.evidence,
      ...(f.inputs !== undefined && { inputs: f.inputs }),
    }),
  );

  const byUnit = new Map<string, ActionAccumulator>();
  input.frameworks.forEach(({ pack }, i) => {
    const assessment = frameworks[i]!;
    const controls = new Map(pack.controls.map((c) => [c.id, c]));
    for (const gap of assessment.gap_plan) {
      const control = controls.get(gap.control);
      // score() derives the gap plan from this pack, so a miss is a bug, not
      // client input — fail loudly rather than silently dropping a control.
      if (control === undefined)
        throw new Error(`pack "${assessment.pack}" has no control "${gap.control}" in its gap plan`);
      const unit = actionUnitFor(control);
      const id = `${unit.kind}:${unit.key}`;
      let acc = byUnit.get(id);
      if (acc === undefined) {
        acc = {
          kind: unit.kind,
          key: unit.key,
          points: {},
          controls: {},
          unlocks_cap: {},
          effort_days: 0,
        };
        byUnit.set(id, acc);
      }
      acc.points[assessment.pack] = (acc.points[assessment.pack] ?? 0) + gap.points;
      (acc.controls[assessment.pack] ??= []).push(control.id);
      if (gap.unlocks_cap) (acc.unlocks_cap[assessment.pack] ??= []).push(control.id);
      acc.effort_days = Math.max(acc.effort_days, gap.effort_days);
    }
  });

  const totalPoints = (a: ActionAccumulator) =>
    Object.values(a.points).reduce((s, p) => s + p, 0);
  const unlocksAnyCap = (a: ActionAccumulator) =>
    Object.keys(a.unlocks_cap).length > 0;

  const ordered = [...byUnit.values()].sort(
    (a, b) =>
      Number(unlocksAnyCap(b)) - Number(unlocksAnyCap(a)) || // gates first, as in score()
      totalPoints(b) / b.effort_days - totalPoints(a) / a.effort_days ||
      a.key.localeCompare(b.key),
  );

  return MultiAssessment.parse({
    client: input.client,
    assessed_at: input.assessed_at,
    frameworks,
    action_plan: ordered.map((a, i) => ({
      rank: i + 1,
      kind: a.kind,
      key: a.key,
      points: a.points,
      controls: a.controls,
      unlocks_cap: a.unlocks_cap,
      effort_days: a.effort_days,
    })),
  });
}
