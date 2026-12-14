import {
  lexicalJudge,
  normalizeText,
  extractHeadings,
  type ArtifactRubric,
  type ExtractedDocument,
  type Judge,
} from "@complyloop/docanalysis";
import type { GeneratedArtifact } from "./generate.js";
import type { ModelClient } from "@complyloop/inference";

/** PLAN §6 2.2 — the model-driven revise pass.
 *
 * Shape of the loop, per artifact:
 *   1. judge the template against its rubric (deterministic, local);
 *   2. if coverage is below the threshold, ask the configured model for a full
 *      rewrite that addresses the unmet criteria;
 *   3. accept the rewrite ONLY if it is structurally intact (keeps the DRAFT
 *      banner and the approval block) and the re-judged coverage improved;
 *   4. repeat at most `maxPasses` times, then leave the best version for a
 *      human.
 *
 * Why acceptance is measured rather than trusted: a model that answers
 * confidently but drops the approver block, or pads the document without
 * addressing a criterion, must not become the artifact of record. The rewrite
 * is a candidate; the judge is the gate.
 *
 * The judge here is the LEXICAL one, which is capped at `partial`. That is
 * deliberate: the loop improves how much of the rubric the text ADDRESSES, and
 * never claims a document is satisfied. A human still signs it. */

export const DEFAULT_REVISE_PASSES = 2;
/** Coverage at which revising is not worth another model call. */
export const DEFAULT_REVISE_TARGET = 0.6;

export interface RevisionPass {
  pass: number;
  coverage_before: number;
  coverage_after: number;
  accepted: boolean;
  /** why a candidate was rejected, when it was */
  rejected_reason?: string;
}

export interface RevisedArtifact extends GeneratedArtifact {
  /** true when at least one model rewrite was accepted */
  model_assisted: boolean;
  revision: {
    baseline_coverage: number;
    final_coverage: number;
    passes: RevisionPass[];
  };
}

export interface ReviseOutcome {
  artifacts: RevisedArtifact[];
  /** provider description for the run record — never a secret */
  transport: string;
  target: string;
  model?: string;
}

export interface ReviseOptions {
  artifacts: GeneratedArtifact[];
  rubrics: Record<string, ArtifactRubric>;
  client: ModelClient;
  provider: { transport: string; target: string; model?: string };
  maxPasses?: number;
  targetCoverage?: number;
  judge?: Judge;
}

const REQUIRED_MARKERS = ["DRAFT", "Approved by (name, role)"];

/** The part of a draft an owner is expected to write.
 *
 * Judging the whole artifact would be self-deceiving: the control table quotes
 * each control's requirement, and the reviewer checklist repeats every rubric
 * criterion, so the lexical judge would find the criteria "addressed" in text
 * the template put there. Only the outline body — placeholders and whatever a
 * model or a human wrote into them — is in scope. */
export function judgeableText(markdown: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => /^##\s+Draft outline/.test(l));
  const end = lines.findIndex((l) => /^##\s+Reviewer checklist/.test(l));
  if (start === -1) return "";
  return lines
    .slice(start, end === -1 ? undefined : end)
    // Headings and the placeholder sentence come from the rubric itself, so
    // counting them would report a blank template as "addressing" every
    // criterion. Only prose somebody actually wrote is evidence of work.
    .filter((l) => !l.startsWith("#") && !/^_To be written by the accountable owner/.test(l.trim()))
    .join("\n");
}

export function documentFromMarkdown(markdown: string): ExtractedDocument {
  // `lines` must be the same body the text comes from: the judge searches
  // lines for cues, so handing it the full artifact would find them in the
  // control table the template wrote, not in the owner's prose.
  const body = judgeableText(markdown);
  return {
    text: normalizeText(body),
    lines: body.split("\n"),
    headings: extractHeadings(body),
    format: "markdown",
  };
}

/** The instruction set, exported so a reviewer can read exactly what the model
 * was asked — the prompt is part of the audit trail. It carries the document
 * and its own rubric; nothing from the repository, never another client. */
export function buildRevisionPrompt(
  artifact: GeneratedArtifact,
  rubric: ArtifactRubric,
  unmet: { id: string; requirement_en: string }[],
): string {
  return [
    "You are completing a compliance document draft. Return the FULL revised markdown document and nothing else.",
    "",
    "HARD RULES",
    "- Keep the existing title, the DRAFT banner, the control table, the facts section and the approval block.",
    "- Fill placeholders only with facts stated in the document. If a fact is missing, leave a visible [NEEDS INPUT: ...] placeholder.",
    "- Never invent a name, a date, a number, a certification, an authority decision or a claim about the organization.",
    "- Never state that the organization is compliant or certified.",
    "- Do not remove or rename the control ids.",
    "",
    "RUBRIC CRITERIA THE DRAFT DOES NOT YET ADDRESS",
    ...unmet.map((c) => `- ${c.id}: ${c.requirement_en}`),
    "",
    "DOCUMENT",
    artifact.markdown,
  ].join("\n");
}

function structurallyIntact(candidate: string): string | undefined {
  if (candidate.trim().length === 0) return "empty response";
  for (const marker of REQUIRED_MARKERS)
    if (!candidate.includes(marker)) return `candidate lost the "${marker}" marker`;
  if (!candidate.trimStart().startsWith("# ")) return "candidate no longer starts with a level-1 heading";
  return undefined;
}

export async function reviseArtifacts(opts: ReviseOptions): Promise<ReviseOutcome> {
  const judge = opts.judge ?? lexicalJudge;
  const maxPasses = opts.maxPasses ?? DEFAULT_REVISE_PASSES;
  const target = opts.targetCoverage ?? DEFAULT_REVISE_TARGET;

  const artifacts: RevisedArtifact[] = [];

  for (const artifact of opts.artifacts) {
    const rubric = opts.rubrics[artifact.artifact_type];
    if (rubric === undefined) {
      artifacts.push({
        ...artifact,
        model_assisted: false,
        revision: { baseline_coverage: 0, final_coverage: 0, passes: [] },
      });
      continue;
    }

    let current = artifact.markdown;
    const baseline = await judge.judge({ rubric, document: documentFromMarkdown(current) });
    let coverage = baseline.coverage;
    const passes: RevisionPass[] = [];

    for (let pass = 1; pass <= maxPasses && coverage < target; pass += 1) {
      const verdict = await judge.judge({ rubric, document: documentFromMarkdown(current) });
      const unmetIds = new Set(verdict.criteria.filter((c) => !c.met).map((c) => c.criterion));
      const unmet = rubric.criteria
        .filter((c) => unmetIds.has(c.id))
        .map((c) => ({ id: c.id, requirement_en: c.requirement_en }));
      if (unmet.length === 0) break;

      const before = coverage;
      let candidate: string;
      try {
        candidate = await opts.client(buildRevisionPrompt(artifact, rubric, unmet));
      } catch (error) {
        passes.push({
          pass,
          coverage_before: before,
          coverage_after: before,
          accepted: false,
          rejected_reason: `model call failed: ${(error as Error).message}`,
        });
        break;
      }

      const broken = structurallyIntact(candidate);
      if (broken !== undefined) {
        passes.push({
          pass,
          coverage_before: before,
          coverage_after: before,
          accepted: false,
          rejected_reason: broken,
        });
        continue;
      }

      const rejudged = await judge.judge({ rubric, document: documentFromMarkdown(candidate) });
      const accepted = rejudged.coverage > before;
      passes.push({
        pass,
        coverage_before: before,
        coverage_after: rejudged.coverage,
        accepted,
        ...(accepted ? {} : { rejected_reason: "re-judged coverage did not improve" }),
      });
      if (accepted) {
        current = candidate;
        coverage = rejudged.coverage;
      }
    }

    const modelAssisted = passes.some((p) => p.accepted);
    const markdown = modelAssisted
      ? addModelBanner(current, opts.provider, passes)
      : current;
    artifacts.push({
      ...artifact,
      markdown,
      model_assisted: modelAssisted,
      revision: {
        baseline_coverage: baseline.coverage,
        final_coverage: coverage,
        passes,
      },
    });
  }

  return {
    artifacts,
    transport: opts.provider.transport,
    target: opts.provider.target,
    ...(opts.provider.model !== undefined && { model: opts.provider.model }),
  };
}

/** Inserted directly under the DRAFT banner, so no reader can mistake a
 * model-written section for an approved one. */
function addModelBanner(
  markdown: string,
  provider: { transport: string; model?: string },
  passes: RevisionPass[],
): string {
  const accepted = passes.filter((p) => p.accepted).length;
  const line =
    `> **MODEL-ASSISTED — UNREVIEWED.** ${accepted} revision pass(es) were drafted with ` +
    `${provider.transport === "http" ? `the model \`${provider.model ?? "configured model"}\`` : "a local command harness"} ` +
    "using only this document and its rubric. The approver must verify every sentence.";
  const lines = markdown.split("\n");
  const bannerEnd = lines.findIndex((l, i) => i > 0 && l.startsWith(">") === false && l.trim() !== "");
  const at = bannerEnd === -1 ? 1 : bannerEnd;
  return [...lines.slice(0, at), "", line, ...lines.slice(at)].join("\n");
}
