import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { ARTIFACT_TYPES, ArtifactType } from "@complyloop/shared";

/** PLAN.md §4.3 — "Each artifact type has: a template outline, a set of
 * required inputs (facts from scan/intake), and a generation rubric (checklist
 * the self-check loop scores drafts against)".
 *
 * THE RUBRICS ARE DATA, NOT CODE, ON PURPOSE. What a governance policy must
 * contain to count is a COMPLIANCE JUDGEMENT — the same class of call as the
 * control→artifact mapping already queued for review in PLAN §0.6, and higher
 * leverage than the weights, because a rubric decides whether a real client's
 * real document passes. Burying it in TypeScript would make it unreviewable by
 * the person qualified to bless it. So: one JSON file per artifact type, every
 * criterion citing the pack controls it was derived from, and every rubric
 * ships `status: "draft"` until that reviewer signs it off (§9).
 *
 * Criteria are derived from the shipped packs, never invented: `control_refs`
 * on each criterion names the controls whose requirement text it encodes, so a
 * reviewer can diff a criterion against the source checklist question rather
 * than take it on trust. */

export const RUBRIC_STATUS = z.enum(["draft", "reviewed"]);

export const RubricCriterion = z
  .object({
    id: z.string().regex(/^[A-Z]{2,4}-\d{2}$/),
    /** what the document must actually contain, in the reviewer's words */
    requirement_en: z.string().min(1),
    /** pack control ids this criterion encodes. Never empty: a criterion with
     * no control behind it is one we invented, which is exactly what this
     * field exists to make visible. */
    control_refs: z.array(z.string().min(1)).min(1),
    weight: z.number().int().min(1).max(5),
    /** A required criterion the document never addresses caps the whole
     * artifact at `partial`, however much else it covers. This is the
     * precision-over-recall rule (§0.3.8) applied to documents: an impact
     * assessment with no mitigation section is not "mostly fine". */
    required: z.boolean().default(false),
    /** Lexical cues for the zero-network judge. Phrases, not bare words —
     * a single common word ("risk") matches any document that mentions risk in
     * passing, which is the document-level version of the generic-token
     * false-positive trap in PLAN §0.4. */
    cues: z.array(z.string().min(4)).min(1),
    /** Arabic cues. The packs are bilingual and so are client documents; a
     * rubric that only reads English silently fails every Arabic policy. */
    cues_ar: z.array(z.string().min(2)).default([]),
  })
  .strict();
export type RubricCriterion = z.infer<typeof RubricCriterion>;

export const ArtifactRubric = z
  .object({
    artifact_type: ArtifactType,
    rubric_version: z.string().regex(/^\d{4}\.\d+$/),
    /** `draft` until a qualified compliance reviewer signs it off (§9).
     * Consumers must surface draft status the way reports watermark draft
     * packs — a verdict from an unreviewed rubric is a hypothesis. */
    status: RUBRIC_STATUS,
    title_en: z.string().min(1),
    /** why an assessor asks for this document at all */
    purpose_en: z.string().min(1),
    /** §4.3 template outline — the section list the generator drafts against
     * and a reviewer reads the document for. */
    outline: z.array(z.string().min(1)).min(1),
    /** §4.3 required inputs — facts from scan/intake the generator needs to
     * draft this artifact. Declared here so §6 2.2 does not have to re-derive
     * them, and so a reviewer sees what the draft would be built from. */
    required_inputs: z.array(z.string().min(1)).default([]),
    criteria: z.array(RubricCriterion).min(1),
    /** Share of criterion WEIGHT that must be met. `satisfied` is only
     * reachable by a judge allowed to reach it — the built-in lexical judge is
     * capped at `partial` regardless (see judge.ts). */
    thresholds: z.object({
      satisfied: z.number().min(0).max(1),
      partial: z.number().min(0).max(1),
    }),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.thresholds.partial > r.thresholds.satisfied)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "partial threshold cannot exceed the satisfied threshold",
        path: ["thresholds"],
      });
    const ids = r.criteria.map((c) => c.id);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "criterion ids must be unique within a rubric",
        path: ["criteria"],
      });
  });
export type ArtifactRubric = z.infer<typeof ArtifactRubric>;

/** Directory the shipped rubrics live in — exported so the CLI and the §6 2.2
 * generator resolve them the same way, and so a client can point at their own
 * reviewed set. */
export const RUBRICS_DIR = fileURLToPath(new URL("../rubrics/", import.meta.url));

export function rubricPath(artifact: ArtifactType, dir: string = RUBRICS_DIR): string {
  return `${dir.replace(/\/?$/, "/")}${artifact}.json`;
}

/** Load and validate one rubric. Zod-validated at the boundary like every other
 * external file (findings, intake answers, packs) — a rubric a client edited is
 * external input. */
export async function loadRubric(
  artifact: ArtifactType,
  dir: string = RUBRICS_DIR,
): Promise<ArtifactRubric> {
  const path = rubricPath(artifact, dir);
  const rubric = ArtifactRubric.parse(JSON.parse(await readFile(path, "utf-8")));
  if (rubric.artifact_type !== artifact)
    throw new Error(
      `rubric at ${path} declares artifact_type "${rubric.artifact_type}" but was loaded as "${artifact}"`,
    );
  return rubric;
}

export async function loadAllRubrics(
  dir: string = RUBRICS_DIR,
): Promise<Record<ArtifactType, ArtifactRubric>> {
  const loaded = await Promise.all(ARTIFACT_TYPES.map((a) => loadRubric(a, dir)));
  return Object.fromEntries(loaded.map((r) => [r.artifact_type, r])) as Record<
    ArtifactType,
    ArtifactRubric
  >;
}
