import { z } from "zod";
import { AssessmentResult } from "./assessment.js";

/** PLAN.md §7.3 — one scan, N scores, ONE work plan.
 *
 * Why this is not just `AssessmentResult[]`: evaluated separately, each pack
 * produces its own gap plan, and the same engagement work appears in both. An
 * impact assessment is 22 SDAIA controls and 1 PDPL control; a reviewer reading
 * two plans is told to write the same document twice and to add the effort
 * twice. The client does the work ONCE, so the plan has to be keyed on the work,
 * not on the control.
 *
 * The invariant that keeps this honest: `frameworks` holds the UNTOUCHED
 * per-framework assessments — those remain authoritative, and each one still
 * reconciles to 100 on its own (raw_score + Σ gap points). `action_plan` is a
 * RE-GROUPING of exactly those gap items, so no point is invented, dropped, or
 * counted twice. A test asserts the union of controls per framework equals that
 * framework's gap plan, and that per-framework points still sum to 100 −
 * raw_score.
 *
 * The action plan is a WORK plan, not a score: points from different frameworks
 * are not commensurable (each is a share of its own pack's weight), so summing
 * them is a prioritisation heuristic for ordering the list and nothing more.
 * The renderers must show the per-framework numbers, never a combined total. */

/** What the client actually DOES. Derived from the control's
 *  `remediation_type`, not from the pack, so two frameworks that need the same
 *  document collapse into one action. */
export const MultiActionKind = z.enum([
  /** produce/review a §4.3 artifact — `key` is the artifact type */
  "artifact",
  /** code fix — `key` is the detector id that flagged it */
  "code",
  /** organizational step with no artifact and no detector — `key` is the
   *  control id, and it is never merged with anything */
  "process",
]);
export type MultiActionKind = z.infer<typeof MultiActionKind>;

/** One unit of client work, with the points it is worth in every framework.
 *  Per-framework maps are keyed by `framework@pack_version`, the same id
 *  `AssessmentResult.pack` carries. */
export const MultiAction = z
  .object({
    rank: z.number().int().positive(),
    kind: MultiActionKind,
    key: z.string().min(1),
    /** framework id → headline points this action is worth there. Positive
     *  because it only appears for open/partial controls. */
    points: z.record(z.string().min(1), z.number().positive()),
    /** framework id → the controls this one action closes. A control appears in
     *  exactly one action, so this is a partition, not a set of suggestions. */
    controls: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)),
    /** framework id → open GATE controls this action clears, i.e. the cap lifts
     *  as well as the points. Absent key = this action clears no gate there. */
    unlocks_cap: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)).default({}),
    /** Longest of the grouped controls' effort estimates. The work happens once,
     *  so effort is NOT summed across frameworks — summing it would double-bill
     *  the client for writing one document. Max is also never an under-estimate
     *  of any single control it represents. */
    effort_days: z.number().positive(),
  })
  .superRefine((action, ctx) => {
    const fail = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });
    const pointKeys = Object.keys(action.points).sort();
    const controlKeys = Object.keys(action.controls).sort();
    if (pointKeys.length === 0) fail("action must be worth points somewhere", ["points"]);
    // A point total without controls behind it is an unattributable claim.
    if (pointKeys.join("\u0000") !== controlKeys.join("\u0000"))
      fail("points and controls must name the same frameworks", ["controls"]);
    for (const framework of Object.keys(action.unlocks_cap)) {
      if (!(framework in action.points))
        fail(`unlocks_cap names framework "${framework}" with no points`, ["unlocks_cap"]);
      for (const control of action.unlocks_cap[framework]!)
        if (!action.controls[framework]?.includes(control))
          fail(
            `gate "${control}" unlocks a cap but is not one of this action's controls`,
            ["unlocks_cap", framework],
          );
    }
  });
export type MultiAction = z.infer<typeof MultiAction>;

const RECONCILE_EPSILON = 1e-6;

export const MultiAssessment = z
  .object({
    client: z.string().min(1),
    assessed_at: z.string().datetime(),
    /** One entry per framework, each a complete §4.4 assessment. */
    frameworks: z.array(AssessmentResult).min(1),
    action_plan: z.array(MultiAction).default([]),
  })
  .superRefine((multi, ctx) => {
    const fail = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });

    const packIds: string[] = [];
    multi.frameworks.forEach((framework, i) => {
      if (packIds.includes(framework.pack))
        fail(`duplicate framework "${framework.pack}"`, ["frameworks", i, "pack"]);
      packIds.push(framework.pack);
      // One client, one assessment moment — otherwise the gauges are not
      // comparable and the action plan spans two different points in time.
      if (framework.client !== multi.client)
        fail(`framework client "${framework.client}" != "${multi.client}"`, ["frameworks", i, "client"]);
      if (framework.assessed_at !== multi.assessed_at)
        fail("framework assessed_at differs from the multi assessment", ["frameworks", i, "assessed_at"]);
    });

    const seenUnits = new Set<string>();
    const ranks = multi.action_plan.map((a) => a.rank).sort((x, y) => x - y);
    ranks.forEach((r, i) => {
      if (r !== i + 1) fail("action plan ranks must be 1..N with no gaps or duplicates", ["action_plan"]);
    });

    // framework id → controls this plan claims to close
    const planned = new Map<string, Set<string>>(packIds.map((p) => [p, new Set<string>()]));
    const plannedPoints = new Map<string, number>(packIds.map((p) => [p, 0]));

    multi.action_plan.forEach((action, i) => {
      const unit = `${action.kind}:${action.key}`;
      if (seenUnits.has(unit))
        fail(`action "${unit}" appears more than once`, ["action_plan", i, "key"]);
      seenUnits.add(unit);
      for (const framework of Object.keys(action.points)) {
        const closes = planned.get(framework);
        if (closes === undefined) {
          fail(`action names unknown framework "${framework}"`, ["action_plan", i, "points"]);
          continue;
        }
        plannedPoints.set(framework, plannedPoints.get(framework)! + action.points[framework]!);
        // Guarded: a malformed action (points for a framework with no controls)
        // is reported by MultiAction's own refine; this pass must not throw.
        for (const control of action.controls[framework] ?? []) closes.add(control);
      }
    });

    multi.frameworks.forEach((framework, i) => {
      const closes = planned.get(framework.pack)!;
      const open = framework.gap_plan.map((g) => g.control).sort();
      const covered = [...closes].sort();
      // The plan must close EXACTLY the open/partial controls: a missing one is
      // work the client is never told about, an extra one is work already done.
      if (open.join("\u0000") !== covered.join("\u0000"))
        fail(
          `action plan covers ${covered.length} controls but "${framework.pack}" has ${open.length} open/partial`,
          ["frameworks", i, "gap_plan"],
        );
      // And it must be worth exactly the points the per-framework plan is worth,
      // so "closing the whole plan reaches 100" survives the re-grouping.
      const expected = framework.gap_plan.reduce((s, g) => s + g.points, 0);
      const actual = plannedPoints.get(framework.pack)!;
      if (Math.abs(actual - expected) > RECONCILE_EPSILON)
        fail(
          `action plan is worth ${actual} points on "${framework.pack}" but its gap plan is worth ${expected}`,
          ["frameworks", i, "gap_plan"],
        );
    });
  });
export type MultiAssessment = z.infer<typeof MultiAssessment>;
