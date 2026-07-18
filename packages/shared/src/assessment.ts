import { z } from "zod";
import { RemediationType } from "./control.js";

/** PLAN.md §4.4 — assessment result. Zones per §1.4: red 0–49, yellow 50–79,
 * green 80–100; gate controls cap the score at GATE_CAP while open.
 * Output language rule: "evidence-ready", never "compliant". */

export const RED_MAX = 49;
export const YELLOW_MAX = 79;
export const GATE_CAP = 49;

export const Zone = z.enum(["red", "yellow", "green"]);
export type Zone = z.infer<typeof Zone>;

export function zoneForScore(score: number): Zone {
  if (score <= RED_MAX) return "red";
  if (score <= YELLOW_MAX) return "yellow";
  return "green";
}

export const ControlState = z.enum(["open", "partial", "satisfied", "not_applicable"]);
export type ControlState = z.infer<typeof ControlState>;

export const AssessmentInputs = z.object({
  findings_file: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
  intake_id: z.string().min(1).optional(),
  documents: z.array(z.string().min(1)).default([]),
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
  points_available: z.number().int().nonnegative(),
  evidence: z.array(z.string().min(1)).default([]),
});
export type ControlResult = z.infer<typeof ControlResult>;

export const GapPlanItem = z.object({
  control: z.string().min(1),
  points: z.number().int().positive(),
  effort_days: z.number().positive(),
  remediation_type: RemediationType,
  rank: z.number().int().positive(),
});
export type GapPlanItem = z.infer<typeof GapPlanItem>;

export const AssessmentResult = z
  .object({
    client: z.string().min(1),
    pack: z.string().regex(/^[a-z0-9-]+@\d{4}\.\d+$/),
    assessed_at: z.string().datetime(),
    inputs: AssessmentInputs,
    score: z.number().int().min(0).max(100),
    zone: Zone,
    capped_by_gates: z.array(z.string().min(1)).default([]),
    pillars: z.array(PillarScore).min(1),
    controls: z.array(ControlResult).min(1),
    gap_plan: z.array(GapPlanItem).default([]),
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
  });
export type AssessmentResult = z.infer<typeof AssessmentResult>;
