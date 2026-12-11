import { z } from "zod";
import { RemediationType } from "./control.js";

/** PLAN.md §4.4 — assessment result. Zones per §1.4: red 0–49, yellow 50–79,
 * green 80–100; gate controls cap the score at GATE_CAP while open.
 * Output language rule: "evidence-ready", never "compliant". */

export const RED_MAX = 49;
export const YELLOW_MAX = 79;
export const GATE_CAP = 49;

/** Share of applicable weight that must be ASSESSED before a headline score
 * means anything.
 *
 * A code scan alone reaches ~5–7% coverage on both shipped packs — and on
 * PDPL-KSA it can reach at most 0/100, because not one of its 26 controls is
 * satisfiable by scanning code (they are consent, notice, rights, retention,
 * DPO, ROPA — organizational practice a codebase cannot show). Rendering
 * "0/100" there states a verdict where there is only an absence of
 * measurement, which is the same class of lie as crediting a control on
 * detector silence.
 *
 * Below this line the product reports coverage instead of a number. 0.5 is a
 * judgement call, not a derived constant: it is the point at which a majority
 * of the applicable weight has actually been looked at. Tune it here — it is
 * deliberately one named constant, like GATE_CAP. */
export const SCOREABLE_MIN_COVERAGE = 0.5;

export const Zone = z.enum(["red", "yellow", "green"]);
export type Zone = z.infer<typeof Zone>;

/** How the headline score was verified — rendered beside the score so a reader
 *  knows whether the number is a claim, a model judgement, or a human review. */
export const VerificationTier = z.enum([
  "self-declared",
  "model-verified",
  "human-attested",
]);
export type VerificationTier = z.infer<typeof VerificationTier>;

export function zoneForScore(score: number): Zone {
  if (score <= RED_MAX) return "red";
  if (score <= YELLOW_MAX) return "yellow";
  return "green";
}

export const ControlState = z.enum(["open", "partial", "satisfied", "not_applicable"]);
export type ControlState = z.infer<typeof ControlState>;

/** Why a control is not yet satisfied — lets the report separate "we have not
 * assessed this" (no intake answer / no document / not scanned) from "we looked
 * and it fails" (a fired detector, an explicit shortfall). Scoring treats both
 * as 0 earned (fail closed), but the two demand very different client actions:
 * unassessed → answer the intake; confirmed_gap → do remediation work. */
export const OpenReason = z.enum(["unassessed", "confirmed_gap"]);
export type OpenReason = z.infer<typeof OpenReason>;

/** Floating-point slack for the "score reconciles to 100" invariant below. */
const RECONCILE_EPSILON = 1e-6;

export const AssessmentInputs = z.object({
  findings_file: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
  intake_id: z.string().min(1).optional(),
  documents: z.array(z.string().min(1)).default([]),
  /** sha256 of the documents file's BYTES, beside the path in `documents`.
   *
   *  The path alone does not make an assessment reproducible (§8.6): the file
   *  at that path can be edited, re-analysed, or replaced between runs, and two
   *  assessments that cite the same path would then disagree with no way to
   *  tell which one read what. The path says where it came from; the hash says
   *  what was actually read. Same reasoning as `findings_file`, which has
   *  carried its hash since the first score.
   *
   *  Optional so assessments written before this existed still parse. */
  documents_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
});
export type AssessmentInputs = z.infer<typeof AssessmentInputs>;

export const PillarScore = z.object({
  pillar: z.string().min(1),
  score: z.number().int().min(0).max(100),
  max: z.literal(100),
});
export type PillarScore = z.infer<typeof PillarScore>;

export const ControlResult = z.object({
  id: z.string().min(1),
  state: ControlState,
  /** Headline points this control would add if moved to satisfied. Fractional:
   * a weight-7 control in a 469-weight pack is worth ~1.49, not "1". Rounding
   * per-control (the original bug) silently dropped ~20 points across the plan,
   * so the report could never show a path to 100. Round only at display. */
  points_available: z.number().nonnegative(),
  /** Present only when state is open or partial; see OpenReason. */
  open_reason: OpenReason.optional(),
  evidence: z.array(z.string().min(1)).default([]),
});
export type ControlResult = z.infer<typeof ControlResult>;

export const GapPlanItem = z.object({
  control: z.string().min(1),
  /** Fractional headline points (see ControlResult.points_available). */
  points: z.number().positive(),
  effort_days: z.number().positive(),
  remediation_type: RemediationType,
  /** True for gate controls: closing them lifts the GATE_CAP on the headline,
   * which is worth far more than their own points. The report badges these. */
  unlocks_cap: z.boolean().default(false),
  rank: z.number().int().positive(),
});
export type GapPlanItem = z.infer<typeof GapPlanItem>;

/** How much of the applicable weight has actually been looked at.
 *
 * `assessed` means at least one evidence channel produced something — the
 * control is satisfied, or it is a CONFIRMED gap. A control whose channels all
 * stayed silent (`open_reason: "unassessed"`) is not assessed: nobody has
 * measured it yet, and counting it as a failure would be a verdict we have not
 * earned. Consumers use `scoreable` to decide whether to show the headline
 * number at all. */
export const Coverage = z.object({
  applicable_controls: z.number().int().nonnegative(),
  assessed_controls: z.number().int().nonnegative(),
  /** 0–1 share of applicable WEIGHT that is assessed (not a control count —
   * weight is what the score is actually computed from) */
  assessed_weight_share: z.number().min(0).max(1),
  scoreable: z.boolean(),
});
export type Coverage = z.infer<typeof Coverage>;

export const AssessmentResult = z
  .object({
    client: z.string().min(1),
    pack: z.string().regex(/^[a-z0-9-]+@\d{4}\.\d+$/),
    assessed_at: z.string().datetime(),
    inputs: AssessmentInputs,
    score: z.number().int().min(0).max(100),
    /** Uncapped weighted roll-up (0–100, fractional). Equals `score` unless open
     * gates cap the headline. The gap plan closes toward this: raw_score plus the
     * sum of every gap's points always reconciles to 100. The report uses it for
     * the score-trajectory strip and the "full plan reaches 100/100" projection. */
    raw_score: z.number().min(0).max(100),
    /** The headline if every PARTIALLY-evidenced control were accepted in full —
     * i.e. every self-declaration taken at face value, gates included.
     *
     * This is the number a client recognizes ("we have all that") and it is
     * always ≥ `score`. The gap between the two IS the product's argument:
     * `score` counts what is evidenced, `self_declared_score` counts what is
     * claimed. Renderers MUST label it as self-declared and MUST NOT use it for
     * the zone — a claim never makes anyone "evidence-ready" (§8.1).
     *
     * Optional so older assessments still parse; `score()` always emits it. */
    self_declared_score: z.number().int().min(0).max(100).optional(),
    /** Optional so findings/assessments produced before coverage existed still
     * parse; `score()` always emits it. A consumer seeing `undefined` should
     * render the score as it always did. */
    coverage: Coverage.optional(),
    zone: Zone,
    capped_by_gates: z.array(z.string().min(1)).default([]),
    pillars: z.array(PillarScore).min(1),
    controls: z.array(ControlResult).min(1),
    gap_plan: z.array(GapPlanItem).default([]),
    /** Optional because older assessments predate the tier. */
    verification_tier: VerificationTier.optional(),
  })
  .superRefine((a, ctx) => {
    const fail = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });
    if (a.zone !== zoneForScore(a.score))
      fail(`zone "${a.zone}" inconsistent with score ${a.score}`, ["zone"]);
    if (a.capped_by_gates.length > 0 && a.score > GATE_CAP)
      fail(`score ${a.score} exceeds gate cap ${GATE_CAP} while gates are open`, ["score"]);
    const controlIds = new Set(a.controls.map((c) => c.id));
    a.gap_plan.forEach((g, i) => {
      if (!controlIds.has(g.control))
        fail(`gap plan references unknown control "${g.control}"`, ["gap_plan", i, "control"]);
    });
    const openStates = new Set(["open", "partial"]);
    const openControls = new Set(
      a.controls.filter((c) => openStates.has(c.state)).map((c) => c.id),
    );
    a.gap_plan.forEach((g, i) => {
      if (controlIds.has(g.control) && !openControls.has(g.control))
        fail(`gap plan item for control "${g.control}" that is not open/partial`, ["gap_plan", i, "control"]);
    });
    const ranks = a.gap_plan.map((g) => g.rank).sort((x, y) => x - y);
    ranks.forEach((r, i) => {
      if (r !== i + 1) fail("gap plan ranks must be 1..N with no gaps or duplicates", ["gap_plan"]);
    });
    // The core correctness guarantee: the plan is complete and its points are
    // exact, so closing every gap reaches 100. raw_score + Σ(gap points) = 100.
    // (Rounding per-control here was the original "reaches 80/100" bug.)
    const gapSum = a.gap_plan.reduce((s, g) => s + g.points, 0);
    if (Math.abs(a.raw_score + gapSum - 100) > RECONCILE_EPSILON)
      fail(
        `raw_score (${a.raw_score}) + gap points (${gapSum}) must reconcile to 100`,
        ["raw_score"],
      );
    a.controls.forEach((c, i) => {
      const isOpen = c.state === "open" || c.state === "partial";
      if (isOpen === (c.open_reason === undefined))
        fail(
          `control "${c.id}" must carry open_reason iff open/partial`,
          ["controls", i, "open_reason"],
        );
    });
  });
export type AssessmentResult = z.infer<typeof AssessmentResult>;
