import { z } from "zod";

/** PLAN.md §4.3 — artifact types the evidence generator can produce.
 * Every `document`-sourced control maps to exactly one of these. */

export const ARTIFACT_TYPES = [
  "ai-governance-policy",
  "ai-system-inventory",
  "impact-assessment",
  "human-oversight-procedure",
  "testing-record",
  "incident-register",
  "vendor-register",
  "data-protection-record",
  "disclosure-notice",
  "training-record",
] as const;

export const ArtifactType = z.enum(ARTIFACT_TYPES);
export type ArtifactType = z.infer<typeof ArtifactType>;
