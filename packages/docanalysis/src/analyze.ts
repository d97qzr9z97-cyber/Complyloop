import {
  mergeDocumentEntries,
  type ArtifactType,
  type ControlState,
  type DocumentEntry,
  type DocumentsFile,
} from "@complyloop/shared";
import { classify, type ClassifyResult } from "./classify.js";
import { extractText, type ExtractedDocument } from "./extract.js";
import { hashJudgement, lexicalJudge, toEvidenceSpans, type Judge, type JudgeResult } from "./judge.js";
import { loadAllRubrics, type ArtifactRubric } from "./rubric.js";

/** PLAN §6 2.1 end to end: ingest a document the client pointed at, classify it
 * into an artifact type, score it against that artifact's rubric, and emit
 * per-control `satisfied|partial|open` with quoted evidence spans.
 *
 * PURE OF CLOCK, like scoring and the renderers (§0.3.1): `analyzedAt` is
 * caller-supplied. Nothing here reads `new Date()`, so a re-run over the same
 * document with the same rubric and judge produces a byte-identical result and
 * the same output hash. */

/** Per-control verdict — the granular deliverable §6 2.1 asks for. */
export interface ControlVerdict {
  control: string;
  state: ControlState;
  /** rubric criteria that speak to this control, with their quoted spans */
  criteria: { criterion: string; met: boolean; quote: string }[];
}

export interface DocumentAnalysis {
  source: string;
  artifact_type: ArtifactType;
  rubric_version: string;
  rubric_status: "draft" | "reviewed";
  classification?: ClassifyResult;
  judge: JudgeResult;
  /** artifact-level state — what the DOCUMENT evidence channel consumes */
  state: ControlState;
  per_control: ControlVerdict[];
  /** the DocumentsFile entry this analysis produces, audit trail attached */
  entry: DocumentEntry;
}

/** Roll the criterion verdicts up per control.
 *
 * A criterion cites the controls it encodes (`control_refs`), so several
 * criteria can bear on one control. The control takes the WORST of them — the
 * same worst-across rule scoring applies across channels (§0.3.3), for the same
 * reason: passing two of a control's three criteria does not evidence the third.
 *
 * NOTE ON WHERE THIS FLOWS. These per-control verdicts are emitted and stored,
 * but the evidence channel scoring reads is keyed by ARTIFACT TYPE, not by
 * control (see EvidenceInput.documents). So what reaches the score today is the
 * artifact-level roll-up below, which is conservative — it can only be worse
 * than or equal to the best per-control verdict. Routing per-control verdicts
 * into scoring needs a new control-keyed channel and a decision about how it
 * interacts with worst-across; that is a scoring-model change, and it is listed
 * for review rather than made here.
 *
 * READ `open` HERE AS "no criterion matched", NOT as a confirmed gap. The
 * artifact-level state applies `lexicalFloor` (see judge.ts) because a cue miss
 * is weak evidence of absence; these per-control rows are the unfloored detail
 * behind that state, for a reviewer to read alongside the quotes. A renderer
 * that surfaces them to a CLIENT must apply the same floor, or it reintroduces
 * exactly the false finding the floor exists to prevent. */
function perControl(judge: JudgeResult, capped: ControlState): ControlVerdict[] {
  const byControl = new Map<string, { met: boolean; quote: string; criterion: string }[]>();
  for (const v of judge.criteria)
    for (const control of v.control_refs)
      byControl.set(control, [
        ...(byControl.get(control) ?? []),
        { criterion: v.criterion, met: v.met, quote: v.quote },
      ]);

  return [...byControl.entries()]
    .map(([control, criteria]) => ({
      control,
      // Every criterion met → the best state this judge may award. Some met →
      // partial. None → open. A judge capped at `partial` never returns
      // `satisfied` here either, which is the point of the cap.
      state: criteria.every((c) => c.met)
        ? capped
        : criteria.some((c) => c.met)
          ? ("partial" as ControlState)
          : ("open" as ControlState),
      criteria,
    }))
    .sort((a, b) => a.control.localeCompare(b.control));
}

export interface AnalyzeOptions {
  /** file the client pointed at */
  path: string;
  /** ISO datetime, caller-supplied for determinism (§0.3.1) */
  analyzedAt: string;
  /** Skip classification when the client already told us what this is. */
  artifactType?: ArtifactType;
  /** Defaults to the zero-network lexical judge. Pass `modelJudge({...})` to
   * opt into a model — nothing here reaches the network on its own. */
  judge?: Judge;
  rubrics?: Record<string, ArtifactRubric>;
  /** pre-extracted text, when the caller has already read the file */
  document?: ExtractedDocument;
}

export class AmbiguousArtifactError extends Error {
  constructor(readonly path: string, readonly result: ClassifyResult) {
    const top = result.ranked
      .slice(0, 3)
      .map((r) => `${r.artifact_type} (${r.score.toFixed(2)})`)
      .join(", ");
    super(
      `could not confidently classify ${path}. Candidates: ${top || "none"}. ` +
        "Pass artifactType explicitly — scoring a document against the wrong rubric reports a gap the client does not have.",
    );
    this.name = "AmbiguousArtifactError";
  }
}

export async function analyzeDocument(opts: AnalyzeOptions): Promise<DocumentAnalysis> {
  const rubrics = opts.rubrics ?? (await loadAllRubrics());
  const document = opts.document ?? (await extractText(opts.path));
  const judge = opts.judge ?? lexicalJudge;

  let artifact_type = opts.artifactType;
  let classification: ClassifyResult | undefined;
  if (artifact_type === undefined) {
    classification = classify(document, rubrics);
    // Propose, never decide: an ambiguous match is a question for the client.
    if (classification.ambiguous || classification.best === undefined)
      throw new AmbiguousArtifactError(opts.path, classification);
    artifact_type = classification.best.artifact_type;
  }

  const rubric = rubrics[artifact_type];
  if (!rubric) throw new Error(`no rubric for artifact type "${artifact_type}"`);

  const result = await judge.judge({ rubric, document });
  const entry: DocumentEntry = {
    state: result.state,
    provenance: "analyzed",
    source: opts.path,
    judgement: {
      analyzer: result.analyzer,
      prompt_version: result.prompt_version,
      rubric_version: rubric.rubric_version,
      output_hash: hashJudgement(result, rubric),
      judged_at: opts.analyzedAt,
      max_state: judge.maxState,
    },
    evidence: toEvidenceSpans(result),
    per_control: Object.fromEntries(
      perControl(result, judge.maxState).map((v) => [v.control, v.state]),
    ),
  };

  return {
    source: opts.path,
    artifact_type,
    rubric_version: rubric.rubric_version,
    rubric_status: rubric.status,
    ...(classification !== undefined && { classification }),
    judge: result,
    state: result.state,
    per_control: perControl(result, judge.maxState),
    entry,
  };
}

/** Fold analyses into an existing documents file.
 *
 * Authority decides, not recency (§6 2.1): an `analyzed` verdict overwrites a
 * client `declared` claim — that is the upgrade path the shared channel exists
 * for — but never overwrites a `human` review. Re-running the analyzer after a
 * reviewer has signed off is therefore safe and idempotent. */
export function applyAnalyses(
  documents: DocumentsFile,
  analyses: DocumentAnalysis[],
): DocumentsFile {
  const merged: Record<string, DocumentEntry> = { ...documents.documents };
  for (const a of analyses)
    merged[a.artifact_type] = mergeDocumentEntries(merged[a.artifact_type], a.entry);
  return { ...documents, documents: merged as DocumentsFile["documents"] };
}

/** Record a human's decision. It outranks anything a model said, and the
 * reviewer's name is required by the schema — an anonymous override is not an
 * override, it is an edit. */
export function humanOverride(opts: {
  state: ControlState;
  reviewer: string;
  reviewedAt: string;
  source?: string;
  note?: string;
}): DocumentEntry {
  return {
    state: opts.state,
    provenance: "human",
    reviewer: opts.reviewer,
    reviewed_at: opts.reviewedAt,
    evidence: [],
    ...(opts.source !== undefined && { source: opts.source }),
    ...(opts.note !== undefined && { note: opts.note }),
  };
}
