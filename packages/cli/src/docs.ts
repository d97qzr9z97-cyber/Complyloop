import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AmbiguousArtifactError,
  analyzeDocument,
  applyAnalyses,
  UnsupportedFormatError,
  type DocumentAnalysis,
} from "@complyloop/docanalysis";
import { ARTIFACT_TYPES, DocumentsFile, type ArtifactType } from "@complyloop/shared";

/** `complyloop docs <file...>` — PLAN §6 2.1 from the terminal.
 *
 * Reads the documents the client points at, applies each artifact's rubric, and
 * folds the verdicts into the same documents file the questionnaire writes.
 * That shared channel is the point (§0.3.7): the verdict lands where the claim
 * did, so it can actually lift — or lower — the control.
 *
 * ZERO NETWORK. The default judge is the local lexical one. There is no flag
 * here that turns a model on, because a model needs a client the CLI has no way
 * to construct without either bundling a transport or reading a key from the
 * environment — both of which would put a network path in the shipped binary.
 * Model judging is a library-level opt-in (`modelJudge({ client })`) until
 * there is a deliberate decision about how a client supplies one. */

export interface DocsCommandOptions {
  paths: string[];
  /** documents file to update; created if absent */
  documentsPath: string;
  client: string;
  /** ISO datetime, caller-supplied for determinism (§0.3.1) */
  analyzedAt: string;
  /** force an artifact type instead of classifying (single-file use) */
  artifactType?: ArtifactType;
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

  for (const path of opts.paths) {
    try {
      analyses.push(
        await analyzeDocument({
          path,
          analyzedAt: opts.analyzedAt,
          ...(opts.artifactType !== undefined && { artifactType: opts.artifactType }),
        }),
      );
    } catch (err) {
      // A file we could not read or could not confidently classify is reported
      // as a question, not resolved by guessing (§0.3.4).
      if (err instanceof AmbiguousArtifactError || err instanceof UnsupportedFormatError)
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
      `    ${met}/${a.judge.criteria.length} criteria evidenced · rubric ${a.artifact_type}@${a.rubric_version}` +
        (a.rubric_status !== "reviewed" ? " (rubric DRAFT — not yet signed off by a compliance reviewer)" : ""),
    );
    if (a.judge.missing_required.length > 0)
      lines.push(`    missing required: ${a.judge.missing_required.join(", ")}`);
    // The analyzer's own limits, stated where the verdict is read.
    lines.push(`    judged by ${a.judge.analyzer} — a human review outranks this and can change it`);
  }
  for (const s of skipped) lines.push(`skipped ${s.path}`, `  ${s.reason}`);
  if (analyses.length === 0 && skipped.length === 0) lines.push("no documents analyzed.");
  return lines.join("\n");
}
