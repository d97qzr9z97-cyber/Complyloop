import { z } from "zod";
import { ArtifactType } from "./artifact.js";
import { ControlState } from "./assessment.js";

/** PLAN.md §4.3 — uploaded/generated document evidence file.
 * Maps artifact type to the state from document analysis / human review.
 * Validated at the boundary like findings and intake answers. */

export const DocumentsFile = z.object({
  client: z.string().min(1),
  assessed_at: z.string().datetime(),
  documents: z.record(ArtifactType, ControlState),
});
export type DocumentsFile = z.infer<typeof DocumentsFile>;
