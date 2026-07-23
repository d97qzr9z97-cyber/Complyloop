import { z } from "zod";
import { ArtifactType } from "./artifact.js";
import { SystemKind } from "./findings.js";

/** PLAN.md §4.2 — the control: unit of every framework pack.
 * A control without a citation is a bug (enforced here, not by convention). */

export const EvidenceSource = z.enum(["scan", "intake", "document"]);
export type EvidenceSource = z.infer<typeof EvidenceSource>;

export const RiskTier = z.enum(["high", "limited", "minimal"]);
export type RiskTier = z.infer<typeof RiskTier>;

export const RemediationType = z.enum(["document", "code", "process"]);
export type RemediationType = z.infer<typeof RemediationType>;

/** Who typically owns closing a control — lets the report route each action to
 * a real team instead of leaving "who does this?" unanswered. */
export const OwnerRole = z.enum([
  "engineering",
  "data_science",
  "product",
  "governance",
  "legal",
  "privacy",
  "security",
  "operations",
  "people",
  "leadership",
]);
export type OwnerRole = z.infer<typeof OwnerRole>;

/** SDAIA organizes its controls by AI System Lifecycle phase. Optional because
 * other frameworks (CBUAE, EU AI Act) do not share this axis. */
export const LifecycleStage = z.enum([
  "plan_design",
  "prepare_input_data",
  "build_validate",
  "deploy_monitor",
]);
export type LifecycleStage = z.infer<typeof LifecycleStage>;

export const Citation = z.object({
  doc: z.string().min(1),
  section: z.string().min(1),
  url: z.string().url(),
  retrieved: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type Citation = z.infer<typeof Citation>;

export const SatisfiedBy = z.object({
  detectors: z.array(z.string().regex(/^[a-z0-9-]+$/)).default([]),
  intake_questions: z.array(z.string().min(1)).default([]),
  artifact_types: z.array(ArtifactType).default([]),
});
export type SatisfiedBy = z.infer<typeof SatisfiedBy>;

export const Applicability = z.object({
  risk_tiers: z.array(RiskTier).min(1),
  system_kinds: z.array(SystemKind).min(1),
});
export type Applicability = z.infer<typeof Applicability>;

export const Control = z
  .object({
    id: z.string().regex(/^[A-Z0-9]+-[A-Z]+-\d{2}$/),
    framework: z.string().regex(/^[a-z0-9-]+$/),
    pack_version: z.string().regex(/^\d{4}\.\d+$/),
    pillar: z.string().regex(/^[a-z0-9_-]+$/),
    lifecycle_stage: LifecycleStage.optional(),
    /** SDAIA's "Binding for Third-party" column — the filter that matters for
     * vendors bidding on government AI work. Optional: other frameworks lack it. */
    third_party_binding: z.boolean().optional(),
    title_en: z.string().min(1),
    title_ar: z.string().min(1).optional(),
    requirement_en: z.string().min(1),
    citation: Citation,
    evidence_source: EvidenceSource,
    satisfied_by: SatisfiedBy,
    applicability: Applicability,
    weight: z.number().int().min(1).max(10),
    gate: z.boolean(),
    effort_days: z.number().positive(),
    remediation_type: RemediationType,
    remediation_en: z.string().min(1),
    /** Client-facing remediation guidance (§ report actionability). Optional at
     * the schema level so leaner packs still validate; the SDAIA pack test
     * requires all four on every control.
     *  - action_en: an imperative instruction ("Define…"), never the checklist
     *    question restated.
     *  - artifact_en: the concrete deliverable that closes the control.
     *  - acceptance_en: the definition-of-done an assessor would accept.
     *  - owner_role: the team that typically owns the work. */
    action_en: z.string().min(1).optional(),
    artifact_en: z.string().min(1).optional(),
    acceptance_en: z.string().min(1).optional(),
    owner_role: OwnerRole.optional(),
    status: z.enum(["draft", "reviewed"]),
  })
  .superRefine((c, ctx) => {
    const fail = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });
    if (c.evidence_source === "scan" && c.satisfied_by.detectors.length === 0)
      fail("scan-sourced control must list at least one detector", ["satisfied_by", "detectors"]);
    if (c.evidence_source === "intake" && c.satisfied_by.intake_questions.length === 0)
      fail("intake-sourced control must list at least one intake question", ["satisfied_by", "intake_questions"]);
    if (c.evidence_source === "document" && c.satisfied_by.artifact_types.length === 0)
      fail("document-sourced control must map to at least one artifact type", ["satisfied_by", "artifact_types"]);
  });
export type Control = z.infer<typeof Control>;

/** A framework pack: versioned set of controls + pillar declarations. */
export const FrameworkPack = z
  .object({
    framework: z.string().regex(/^[a-z0-9-]+$/),
    pack_version: z.string().regex(/^\d{4}\.\d+$/),
    name_en: z.string().min(1),
    name_ar: z.string().min(1).optional(),
    pillars: z.array(z.string().regex(/^[a-z0-9_-]+$/)).min(1),
    status: z.enum(["draft", "reviewed"]),
    controls: z.array(Control).min(1),
  })
  .superRefine((pack, ctx) => {
    const pillarSet = new Set(pack.pillars);
    const seen = new Set<string>();
    pack.controls.forEach((c, i) => {
      const fail = (message: string, path: (string | number)[]) =>
        ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });
      if (seen.has(c.id)) fail(`duplicate control id "${c.id}"`, ["controls", i, "id"]);
      seen.add(c.id);
      if (!pillarSet.has(c.pillar))
        fail(`control pillar "${c.pillar}" not declared in pack.pillars`, ["controls", i, "pillar"]);
      if (c.framework !== pack.framework)
        fail(`control framework "${c.framework}" != pack framework "${pack.framework}"`, ["controls", i, "framework"]);
      if (c.pack_version !== pack.pack_version)
        fail(`control pack_version "${c.pack_version}" != pack version "${pack.pack_version}"`, ["controls", i, "pack_version"]);
      if (pack.status === "reviewed" && c.status !== "reviewed")
        fail("reviewed pack may not contain draft controls", ["controls", i, "status"]);
    });
  });
export type FrameworkPack = z.infer<typeof FrameworkPack>;
