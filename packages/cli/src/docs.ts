import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AmbiguousArtifactError,
  analyzeDocument,
  applyAnalyses,
  modelJudge,
  UnsupportedFormatError,
  type DocumentAnalysis,
} from "@complyloop/docanalysis";
import { ARTIFACT_TYPES, DocumentsFile, type ArtifactType } from "@complyloop/shared";
import { createLocalModelClient, resolveLocalModel } from "./model/index.js";
import type { Judge } from "@complyloop/docanalysis";
import { assertRegularDocument, UnsafeDocumentPathError } from "./fs.js";

/** `complyloop docs <file...>` — PLAN §6 2.1 from the terminal.
 *
 * Reads the documents the client points at, applies each artifact's rubric, and
 * folds the verdicts into the same documents file the questionnaire writes.
 * That shared channel is the point (§0.3.7): the verdict lands where the claim
 * did, so it can actually lift — or lower — the control.
 *
 * ZERO NETWORK BY DEFAULT. The default judge is the local lexical one. A
 * `--local-model <alias|path>` flag enables model judging with a pinned local
 * GGUF. Weights are downloaded once from HuggingFace (network for weights, never
 * for the client's document data), verified by SHA-256, and inference runs
 * in-process via node-llama-cpp. No API key, no hosted call, no credential
 * handling — what leaves the machine is an opt-in model download. */

/** The best state the shipped local model is allowed to award.
 *
 * `partial`, NOT `satisfied` — and the reason is measurement, not caution for
 * its own sake. `satisfied` means "someone competent read this and it meets the
 * requirement"; it carries full weight and can move a client into the green
 * "evidence-ready" zone. Benchmarked against a hand-graded ground truth on the
 * acme fixtures, the pinned 4B model scored 21 of 30 criterion judgements with
 * 4 false positives — it credited a 551-byte stub as "a completed assessment,
 * not an unfilled template", with a verbatim quote. Crediting a bad document is
 * the failure mode that inflates a client's score, and §0.3.8 ranks a false
 * finding above a miss.
 *
 * So the model sits where the lexical judge sits: it can REJECT a document at
 * full confidence, and it can raise "nobody looked" to "looked, half there" —
 * but it cannot certify. Lifting this constant is a real decision that needs a
 * real evaluation set (`packages/docanalysis/eval`), not a code change alone. */
export const LOCAL_MODEL_MAX_STATE = "partial" as const;

export interface DocsCommandOptions {
  paths: string[];
  /** documents file to update; created if absent */
  documentsPath: string;
  client: string;
  /** ISO datetime, caller-supplied for determinism (§0.3.1) */
  analyzedAt: string;
  /** force an artifact type instead of classifying (single-file use) */
  artifactType?: ArtifactType;
  /** pinned alias or path to a local GGUF model; enables model judging */
  localModel?: string;
}

export interface DocsCommandResult {
  analyses: DocumentAnalysis[];
  /** false when nothing was read and no documents file existed to update */
  wrote: boolean;
  /** files that could not be read or classified, with why — reported, never
   *  silently dropped: a document nobody looked at must not look like one that
   *  passed. */
  skipped: { path: string; reason: string }[];
  documentsPath: string;
  summary: string;
}

export function isArtifactType(value: string): value is ArtifactType {
  return (ARTIFACT_TYPES as readonly string[]).includes(value);
}

async function loadOrInit(path: string, client: string, at: string): Promise<DocumentsFile> {
  try {
    return DocumentsFile.parse(JSON.parse(await readFile(path, "utf-8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { client, assessed_at: at, documents: {} };
    throw err;
  }
}

export async function runDocs(opts: DocsCommandOptions): Promise<DocsCommandResult> {
  if (opts.paths.length === 0) throw new Error("complyloop docs needs at least one document path");
  if (opts.artifactType !== undefined && opts.paths.length > 1)
    throw new Error(
      "--type applies to a single document; run once per file, or drop --type and let classification propose",
    );

  const analyses: DocumentAnalysis[] = [];
  const skipped: { path: string; reason: string }[] = [];

  let judge: Judge | undefined;
  if (opts.localModel) {
    const resolved = await resolveLocalModel(opts.localModel);
    const client = await createLocalModelClient({
      modelPath: resolved.path,
      temperature: 0,
      seed: 1,
    });
    const analyzer = resolved.pinned
      ? `local-gguf:${resolved.pinned.id}@sha256:${resolved.sha256}`
      : `local-gguf@sha256:${resolved.sha256}`;
    judge = modelJudge({ client, analyzer, maxState: LOCAL_MODEL_MAX_STATE });
  }

  for (const path of opts.paths) {
    try {
      await assertRegularDocument(path);
      analyses.push(
        await analyzeDocument({
          path,
          analyzedAt: opts.analyzedAt,
          ...(opts.artifactType !== undefined && { artifactType: opts.artifactType }),
          ...(judge !== undefined && { judge }),
        }),
      );
    } catch (err) {
      // A file we could not read or could not confidently classify is reported
      // as a question, not resolved by guessing (§0.3.4).
      if (
        err instanceof AmbiguousArtifactError ||
        err instanceof UnsupportedFormatError ||
        err instanceof UnsafeDocumentPathError
      )
        skipped.push({ path, reason: err.message });
      else throw err;
    }
  }

  const existing = await loadOrInit(opts.documentsPath, opts.client, opts.analyzedAt);
  // Nothing was read and there is nothing on file: do not create an empty
  // documents file. `score` picks this path up by convention, and an empty file
  // is indistinguishable at a glance from a questionnaire nobody filled in.
  const wrote = analyses.length > 0 || Object.keys(existing.documents).length > 0;
  if (wrote) {
    const updated = applyAnalyses(existing, analyses);
    await mkdir(dirname(opts.documentsPath), { recursive: true });
    await writeFile(opts.documentsPath, `${JSON.stringify(updated, null, 2)}\n`, "utf-8");
  }

  return {
    analyses,
    wrote,
    skipped,
    documentsPath: opts.documentsPath,
    summary: renderDocsSummary(analyses, skipped),
  };
}

const VERDICT_LABEL: Record<string, string> = {
  satisfied: "meets the rubric",
  partial: "addresses part of the rubric — unverified",
  open: "does not address this artifact's rubric",
  not_applicable: "not applicable",
};

export function renderDocsSummary(
  analyses: DocumentAnalysis[],
  skipped: { path: string; reason: string }[],
): string {
  const lines: string[] = [];
  for (const a of analyses) {
    const met = a.judge.criteria.filter((c) => c.met).length;
    lines.push(
      `${a.source}`,
      `  → ${a.artifact_type}: ${a.state} · ${VERDICT_LABEL[a.state] ?? a.state}`,
      `    ${met}/${a.judge.criteria.length} review items supported · review checklist ${a.artifact_type}@${a.rubric_version}` +
        (a.rubric_status !== "reviewed" ? " (checklist under review — not yet signed off by a compliance reviewer)" : ""),
    );
    if (a.judge.missing_required.length > 0)
      lines.push(`    missing required: ${a.judge.missing_required.join(", ")}`);
    // The analyzer's own limits, stated where the verdict is read.
    lines.push(`    reviewed by ${a.judge.analyzer} — a human review can change this result`);
  }
  for (const s of skipped) lines.push(`skipped ${s.path}`, `  ${s.reason}`);
  if (analyses.length === 0 && skipped.length === 0) lines.push("no documents analyzed.");
  return lines.join("\n");
}
