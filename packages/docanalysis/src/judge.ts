import { createHash } from "node:crypto";
import type { ControlState, EvidenceSpan } from "@complyloop/shared";
import type { ArtifactRubric, RubricCriterion } from "./rubric.js";
import type { ExtractedDocument } from "./extract.js";

/** Applying a rubric to a document.
 *
 * TWO JUDGES, AND THE DIFFERENCE BETWEEN THEM IS THE WHOLE DESIGN.
 *
 * `lexicalJudge` is built in, deterministic, and runs with zero network. It
 * answers one question honestly: does this document ADDRESS each criterion? It
 * cannot answer whether it addresses it WELL. So it is capped at `partial` —
 * `maxState: "partial"` — and can never write `satisfied`. That is
 * precision-over-recall (§0.3.8) applied to documents: a keyword match is
 * evidence a subject was raised, not evidence a requirement was met, and
 * crediting the second from the first is the document-level version of
 * crediting a control on detector silence.
 *
 * What it CAN do at full confidence is reject: a document that never mentions
 * bias, human rights or mitigation is not an impact assessment, and saying so
 * costs the client nothing but a re-upload. It therefore moves a declared
 * `partial` DOWN to `open` with quoted proof of what is missing.
 *
 * `modelJudge` is the opt-in path (§0.1: "pluggable and opt-in — a local model,
 * or a key the client supplies deliberately"). It is a pure adapter around a
 * `ModelClient` the CALLER provides. This package contains no endpoint, no
 * fetch, no key lookup and no default client, so it cannot phone home even by
 * accident: with nothing wired, there is nothing to call. It is allowed to
 * reach `satisfied`, because a model that read the text can speak to adequacy.
 *
 * Either way the verdict is logged (§8.3) and a human can overrule it (§6 2.1). */

export interface CriterionVerdict {
  criterion: string;
  met: boolean;
  weight: number;
  /** verbatim supporting text; empty when unmet */
  quote: string;
  location?: string;
  control_refs: string[];
}

export interface JudgeResult {
  criteria: CriterionVerdict[];
  /** 0–1 share of criterion weight met */
  coverage: number;
  /** required criteria the document never addresses */
  missing_required: string[];
  state: ControlState;
  analyzer: string;
  prompt_version: string;
}

export interface JudgeInput {
  rubric: ArtifactRubric;
  document: ExtractedDocument;
}

export interface Judge {
  /** id recorded in the judgement log — a model name, or an engine id */
  readonly analyzer: string;
  /** version of the instruction set applied, so a verdict is reproducible */
  readonly promptVersion: string;
  /** the best state this judge is permitted to award. The lexical judge stops
   * at `partial` on purpose; see the module comment. */
  readonly maxState: ControlState;
  judge(input: JudgeInput): Promise<JudgeResult>;
}

/** Cap a state at what the judge is allowed to award. */
function capState(state: ControlState, max: ControlState): ControlState {
  const order: ControlState[] = ["open", "partial", "satisfied"];
  return order.indexOf(state) > order.indexOf(max) ? max : state;
}

/** coverage + required-criteria → state, before the judge's own cap. */
export function stateFromCoverage(
  coverage: number,
  missingRequired: string[],
  rubric: ArtifactRubric,
): ControlState {
  // A missing REQUIRED criterion caps at partial however well the rest scores:
  // an impact assessment with no mitigation section is not "mostly fine".
  if (missingRequired.length > 0)
    return coverage >= rubric.thresholds.partial ? "partial" : "open";
  if (coverage >= rubric.thresholds.satisfied) return "satisfied";
  if (coverage >= rubric.thresholds.partial) return "partial";
  return "open";
}

const QUOTE_MAX = 300;

/** Pull the sentence around a cue hit, so the reviewer sees the claim in
 * context rather than the matched phrase alone. */
function quoteAround(lines: string[], lineIndex: number, cue: string): string {
  const line = (lines[lineIndex] ?? "").trim();
  if (line.length <= QUOTE_MAX) return line;
  const at = line.toLowerCase().indexOf(cue.toLowerCase());
  const start = Math.max(0, at - QUOTE_MAX / 3);
  return `…${line.slice(start, start + QUOTE_MAX).trim()}…`;
}

function findCue(
  document: ExtractedDocument,
  criterion: RubricCriterion,
): { cue: string; line: number } | undefined {
  const cues = [...criterion.cues, ...criterion.cues_ar];
  for (let i = 0; i < document.lines.length; i += 1) {
    const haystack = document.lines[i]!.toLowerCase();
    for (const cue of cues) if (haystack.includes(cue.toLowerCase())) return { cue, line: i };
  }
  return undefined;
}

/** Below this coverage the document is not this artifact at all — it does not
 * use the vocabulary anywhere, in any phrasing. That is the ONE negative the
 * lexical judge may state as a finding; see `LEXICAL_FLOOR` note below. */
export const LEXICAL_REJECT_BELOW = 0.1;

/** THE ASYMMETRY THAT COST A REAL MEASUREMENT.
 *
 * A lexical judge's POSITIVE finding is decent evidence — the phrase is in the
 * document, quoted, and a reviewer can check it. Its NEGATIVE finding is weak:
 * the absence of the cue phrases we happened to author is not the absence of
 * the requirement. Measured on the acme fixture, the thorough impact assessment
 * — which does address bias, human rights, likelihood and severity — matched
 * only 20% of its cues, because it phrased them as an assessor would rather
 * than as the rubric did. Treated as a verdict, that reading dropped the
 * evidenced score from 44 to 29: the tool would have told a client with a
 * genuinely good assessment that reading it made them WORSE off. That is a
 * false finding in a client report, the outcome §0.3.8 ranks above a miss.
 *
 * So the lexical judge is bounded on BOTH sides. It cannot reach `satisfied`
 * (a cue match is not adequacy) and it cannot report `open` on a document that
 * shows real coverage (a cue miss is not absence). It rejects only what is
 * plainly not the artifact at all. Everything between is `partial` with quoted
 * spans — which is honest: it says "this document exists and addresses some of
 * this; here is what I found and what I did not; a human or a model has to
 * judge the rest". Moving a control off `partial` is what the opt-in model
 * judge and the human reviewer are for. */
function lexicalFloor(state: ControlState, coverage: number): ControlState {
  if (state !== "open") return state;
  return coverage >= LEXICAL_REJECT_BELOW ? "partial" : "open";
}

/** The zero-network default. Structural adequacy only — see the module comment
 * for why it cannot award `satisfied`, and `lexicalFloor` for why it rarely
 * awards `open`. */
export const lexicalJudge: Judge = {
  analyzer: "rubric-lexical@1",
  promptVersion: "lexical-2026.1",
  maxState: "partial",

  async judge({ rubric, document }: JudgeInput): Promise<JudgeResult> {
    const criteria: CriterionVerdict[] = rubric.criteria.map((c) => {
      const hit = findCue(document, c);
      return {
        criterion: c.id,
        met: hit !== undefined,
        weight: c.weight,
        quote: hit ? quoteAround(document.lines, hit.line, hit.cue) : "",
        ...(hit && { location: `line ${hit.line + 1}` }),
        control_refs: c.control_refs,
      };
    });

    const total = rubric.criteria.reduce((s, c) => s + c.weight, 0);
    const met = criteria.filter((v) => v.met).reduce((s, v) => s + v.weight, 0);
    const coverage = total === 0 ? 0 : met / total;
    const missing_required = rubric.criteria
      .filter((c) => c.required && !criteria.find((v) => v.criterion === c.id)?.met)
      .map((c) => c.id);

    return {
      criteria,
      coverage,
      missing_required,
      state: lexicalFloor(
        capState(stateFromCoverage(coverage, missing_required, rubric), "partial"),
        coverage,
      ),
      analyzer: lexicalJudge.analyzer,
      prompt_version: lexicalJudge.promptVersion,
    };
  },
};

/** What the caller supplies to enable model judging. A single function: text in,
 * text out. No transport, no auth, no configuration lives here — the client
 * owns all of it, and can point it at a local model. */
export type ModelClient = (prompt: string) => Promise<string>;

export interface ModelJudgeOptions {
  client: ModelClient;
  /** recorded in every judgement log — name the actual model, not "llm" */
  analyzer: string;
  /** highest state this judge may award; defaults to `satisfied` */
  maxState?: ControlState;
}

export const MODEL_PROMPT_VERSION = "rubric-judge-2026.1";

/** The instruction set, exported so a reviewer can read exactly what the model
 * was asked — the prompt is part of the audit trail, not an implementation
 * detail. Only the document text goes in it: never source code, never findings,
 * never another client's material (§1.3, §8.4). */
export function buildJudgePrompt(rubric: ArtifactRubric, documentText: string): string {
  const criteria = rubric.criteria
    .map((c) => `- ${c.id}${c.required ? " (REQUIRED)" : ""}: ${c.requirement_en}`)
    .join("\n");
  return [
    `You are assessing whether a document meets a compliance rubric for the artifact type "${rubric.artifact_type}".`,
    `Rubric version ${rubric.rubric_version}.`,
    "",
    "For EACH criterion, decide whether the document actually MEETS it. Addressing a topic in passing is not meeting it.",
    "Quote the exact supporting sentence from the document when met. Never invent a quote; if you cannot quote it, it is not met.",
    "",
    "CRITERIA:",
    criteria,
    "",
    'Reply with JSON only: {"criteria":[{"id":"...","met":true,"quote":"..."}]}',
    "",
    "DOCUMENT:",
    documentText,
  ].join("\n");
}

const ModelReply = (raw: string): { id: string; met: boolean; quote?: string }[] => {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("model judge: reply contained no JSON object");
  const parsed: unknown = JSON.parse(match[0]);
  const criteria = (parsed as { criteria?: unknown }).criteria;
  if (!Array.isArray(criteria)) throw new Error("model judge: reply has no `criteria` array");
  return criteria.map((c) => {
    const o = c as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.met !== "boolean")
      throw new Error("model judge: each criterion needs a string `id` and boolean `met`");
    return { id: o.id, met: o.met, quote: typeof o.quote === "string" ? o.quote : "" };
  });
};

export function modelJudge(opts: ModelJudgeOptions): Judge {
  return {
    analyzer: opts.analyzer,
    promptVersion: MODEL_PROMPT_VERSION,
    maxState: opts.maxState ?? "satisfied",

    async judge({ rubric, document }: JudgeInput): Promise<JudgeResult> {
      const reply = ModelReply(await opts.client(buildJudgePrompt(rubric, document.text)));
      const byId = new Map(reply.map((r) => [r.id, r]));

      const criteria: CriterionVerdict[] = rubric.criteria.map((c) => {
        const r = byId.get(c.id);
        // A criterion the model did not return is UNMET, never assumed met —
        // silence must not benefit the score (§0.3.5).
        const met = r?.met === true;
        // Only quote text that is genuinely in the document. A model that
        // paraphrases or fabricates loses its quote, not its verdict, and the
        // reviewer sees an unevidenced claim for what it is.
        const quote = met && r?.quote && document.text.includes(r.quote.trim()) ? r.quote.trim() : "";
        return { criterion: c.id, met, weight: c.weight, quote, control_refs: c.control_refs };
      });

      const total = rubric.criteria.reduce((s, c) => s + c.weight, 0);
      const metWeight = criteria.filter((v) => v.met).reduce((s, v) => s + v.weight, 0);
      const coverage = total === 0 ? 0 : metWeight / total;
      const missing_required = rubric.criteria
        .filter((c) => c.required && !criteria.find((v) => v.criterion === c.id)?.met)
        .map((c) => c.id);

      return {
        criteria,
        coverage,
        missing_required,
        state: capState(
          stateFromCoverage(coverage, missing_required, rubric),
          opts.maxState ?? "satisfied",
        ),
        analyzer: opts.analyzer,
        prompt_version: MODEL_PROMPT_VERSION,
      };
    },
  };
}

/** §8.3 output hash. Covers the verdicts AND the rubric/analyzer identity, so
 * two runs that agree by luck under different rubrics do not hash alike. */
export function hashJudgement(result: JudgeResult, rubric: ArtifactRubric): string {
  const canonical = JSON.stringify({
    analyzer: result.analyzer,
    prompt_version: result.prompt_version,
    rubric: `${rubric.artifact_type}@${rubric.rubric_version}`,
    state: result.state,
    criteria: result.criteria.map((c) => [c.criterion, c.met, c.quote]),
  });
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

/** EvidenceSpan projection for the documents file. */
export function toEvidenceSpans(result: JudgeResult): EvidenceSpan[] {
  return result.criteria.map((c) => ({
    criterion: c.criterion,
    met: c.met,
    quote: c.quote,
    ...(c.location !== undefined && { location: c.location }),
  }));
}
