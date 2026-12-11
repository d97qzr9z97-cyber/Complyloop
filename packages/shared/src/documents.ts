import { z } from "zod";
import { ArtifactType } from "./artifact.js";
import { ControlState } from "./assessment.js";

/** PLAN.md §4.3 / §6 2.1 — the DOCUMENT evidence channel.
 *
 * One file carries every statement anyone has made about the client's
 * documents, whatever made it: the client declaring they hold one, document
 * analysis judging one against its rubric, or a human reviewer overruling both.
 * They share a channel deliberately (§0.3.7) — scoring takes the WORST state
 * across channels, so a verdict recorded anywhere else could never lift a
 * declaration off `partial`.
 *
 * PROVENANCE IS THE POINT. Before docanalysis existed, every `partial` here was
 * a self-declaration, so `self_declared_score` could promote all of them to
 * `satisfied` and call the result "what the client claims". The moment an
 * analyzer can return a considered `partial` — "this document is half there" —
 * that promotion would report a JUDGEMENT as a CLAIM and overstate the claimed
 * number. So every entry records how it was arrived at, and scoring promotes
 * only the claims. */

/** How a document state was arrived at, in increasing order of authority.
 *
 *  - `declared`  the client said so. Never `satisfied` (§0.3.6) — enforced below,
 *                not left to the questionnaire's option list.
 *  - `analyzed`  a rubric was applied to the document's text. Must carry the
 *                full §8.3 audit trail: analyzer, prompt version, rubric
 *                version, output hash.
 *  - `human`     a named reviewer read it. OUTRANKS the analyzer (§6 2.1). */
export const DocumentProvenance = z.enum(["declared", "analyzed", "human"]);
export type DocumentProvenance = z.infer<typeof DocumentProvenance>;

/** Authority order — `mergeDocumentEntries` and any reviewer UI resolve
 * conflicts with this, never with recency. A model re-run must not silently
 * overturn a human sign-off. */
export const PROVENANCE_RANK: Record<DocumentProvenance, number> = {
  declared: 0,
  analyzed: 1,
  human: 2,
};

/** A quoted span from the document that supports (or fails) one rubric
 * criterion. This is what makes a verdict challengeable: a reviewer can read
 * the sentence the analyzer relied on instead of trusting a score. */
export const EvidenceSpan = z.object({
  /** rubric criterion id this span speaks to */
  criterion: z.string().min(1),
  met: z.boolean(),
  /** verbatim text from the document, truncated. Empty for an unmet criterion —
   * there is nothing to quote when the document never addresses it. */
  quote: z.string().max(400).default(""),
  /** where in the document, e.g. "line 42" — free-form, format varies by extractor */
  location: z.string().min(1).optional(),
});
export type EvidenceSpan = z.infer<typeof EvidenceSpan>;

/** §8.3 — "always logged (model, prompt version, output hash)". Recorded for
 * every machine judgement, and REQUIRED by the schema, so an untraceable
 * verdict cannot be written to the evidence channel at all. */
export const JudgementLog = z.object({
  /** model id, or the built-in engine id for the zero-network analyzer */
  analyzer: z.string().min(1),
  prompt_version: z.string().min(1),
  rubric_version: z.string().min(1),
  output_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  judged_at: z.string().datetime(),
  /** the highest state this judge is permitted to award. The lexical judge
   * stops at `partial`; a model judge may reach `satisfied`. Recorded so the
   * scorer can derive verification tier without string-matching analyzer ids. */
  max_state: ControlState.optional(),
});
export type JudgementLog = z.infer<typeof JudgementLog>;

export const DocumentEntry = z
  .object({
    state: ControlState,
    provenance: DocumentProvenance,
    /** path or label of the document this is about; absent for a bare
     * declaration, where the client named no file. */
    source: z.string().min(1).optional(),
    /** required for `analyzed`, forbidden otherwise (see refinement) */
    judgement: JudgementLog.optional(),
    evidence: z.array(EvidenceSpan).default([]),
    /** Control-specific judgement states. This is more precise than the
     * artifact roll-up and is consumed by scoring when present. */
    per_control: z.record(z.string(), ControlState).optional(),
    /** required for `human`: who signed off (§8.2 — the system records who
     * approved what and when). */
    reviewer: z.string().min(1).optional(),
    reviewed_at: z.string().datetime().optional(),
    note: z.string().max(1000).optional(),
  })
  .superRefine((e, ctx) => {
    const fail = (message: string, path: string[]) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });

    // §0.3.6, at the type level: nothing a client can type reaches satisfied.
    // Keeping this in the schema rather than only in the questionnaire's option
    // list means a hand-edited documents file cannot smuggle a claim into a pass.
    if (e.provenance === "declared" && e.state === "satisfied")
      fail(
        "a declaration is never satisfaction (§0.3.6) — a client claim reaches `partial` at most; a document someone actually read is provenance `analyzed` or `human`",
        ["state"],
      );

    if (e.provenance === "analyzed" && e.judgement === undefined)
      fail("an analyzed verdict must record its judgement log (§8.3)", ["judgement"]);
    if (e.provenance !== "analyzed" && e.judgement !== undefined)
      fail("only an analyzed verdict carries a judgement log", ["judgement"]);

    if (e.provenance === "human" && e.reviewer === undefined)
      fail("a human verdict must name its reviewer (§8.2)", ["reviewer"]);
    if (e.provenance === "human" && e.reviewed_at === undefined)
      fail("a human verdict must record when it was reviewed (§8.2)", ["reviewed_at"]);
  });
export type DocumentEntry = z.infer<typeof DocumentEntry>;

/** Accepts the bare-state shorthand (`"partial"`) as well as the full entry.
 *
 * The shorthand is what every documents file written before provenance existed
 * uses, and it is still the ergonomic way to hand-write one. It normalizes to
 * `declared`, which is exactly what those files meant: a claim nobody had read.
 * Because `declared` cannot be `satisfied`, a shorthand `"satisfied"` is now a
 * validation error rather than a silent over-credit — a document that has been
 * read must say who read it. */
export const DocumentEntryInput = z
  .union([ControlState, DocumentEntry])
  .transform((v): DocumentEntry =>
    typeof v === "string" ? { state: v, provenance: "declared", evidence: [] } : v,
  );

export const DocumentsFile = z.object({
  client: z.string().min(1),
  assessed_at: z.string().datetime(),
  documents: z.partialRecord(ArtifactType, DocumentEntryInput),
});
export type DocumentsFile = z.infer<typeof DocumentsFile>;

/** Resolve two statements about the same artifact. Authority wins, never
 * recency (§6 2.1: overrides are stored and outrank the model). Ties go to the
 * incoming entry, so re-running an analyzer refreshes its own verdict. */
export function mergeDocumentEntries(
  existing: DocumentEntry | undefined,
  incoming: DocumentEntry,
): DocumentEntry {
  if (existing === undefined) return incoming;
  return PROVENANCE_RANK[incoming.provenance] >= PROVENANCE_RANK[existing.provenance]
    ? incoming
    : existing;
}
