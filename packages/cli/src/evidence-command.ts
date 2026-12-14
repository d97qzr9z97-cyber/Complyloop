import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FindingsFile, FrameworkPack } from "@complyloop/shared";
import { loadAllRubrics } from "@complyloop/docanalysis";
import {
  evidenceIndex,
  generateEvidence,
  reviseArtifacts,
  type EvidenceRevisionSummary,
  type GenerateFacts,
  type GenerateResult,
  type RevisedArtifact,
} from "@complyloop/generator";
import { DEFAULT_PACK_PATH, loadPack } from "./score.js";

/** `complyloop evidence` — PLAN §6 2.2, the client-facing half.
 *
 * Deterministic path: writes one DRAFT per artifact the selected pack requires,
 * with the controls it closes, quoted citations and a blank approval block.
 *
 * Opt-in model path (`--revise --allow-model`): the caller supplies a transport
 * from `@complyloop/inference`. Only the drafts themselves are sent — control
 * citations and scan facts, never source files — and a rewrite is accepted only
 * when its rubric coverage improves and the approval block survives. Every
 * assisted artifact carries a visible MODEL-ASSISTED banner. */

export interface EvidenceCommandOptions {
  packPath?: string;
  client?: string;
  outDir: string;
  findingsPath?: string;
  /** ISO date/datetime, caller-supplied for determinism */
  generatedAt: string;
  toolVersion: string;
  /** limit drafting to these control ids */
  controlIds?: string[];
  /** opt-in model transport; absent means the deterministic path only */
  revise?: {
    client: (prompt: string) => Promise<string>;
    info: { transport: string; target: string; model?: string };
    maxPasses?: number;
  };
}

export interface EvidenceCommandResult {
  outDir: string;
  indexPath: string;
  result: GenerateResult;
  revision?: EvidenceRevisionSummary;
}

/** Scan facts worth carrying into a draft. Absent findings is not an error —
 * a client may generate evidence before scanning — but the draft then says so
 * by carrying no facts rather than pretending the scan came back clean. */
async function factsFrom(findingsPath: string | undefined): Promise<GenerateFacts | undefined> {
  if (findingsPath === undefined) return undefined;
  let raw: string;
  try {
    raw = await readFile(findingsPath, "utf-8");
  } catch {
    return undefined;
  }
  const findings = FindingsFile.parse(JSON.parse(raw));
  return {
    repo: findings.scan.repo_label,
    file_count: findings.scan.file_count,
    ai_systems: findings.systems.map((s) => s.label),
    personal_data_categories: [...new Set((findings.discovered?.personal_data ?? []).map((s) => s.category))].sort(),
    endpoints: findings.discovered?.endpoints?.length ?? 0,
  };
}

export async function runEvidenceCommand(opts: EvidenceCommandOptions): Promise<EvidenceCommandResult> {
  const pack: FrameworkPack = await loadPack(opts.packPath ?? DEFAULT_PACK_PATH);
  const facts = await factsFrom(opts.findingsPath);
  const generated = await generateEvidence({
    pack,
    client: opts.client ?? "the assessed organization",
    generatedAt: opts.generatedAt,
    tool_version: opts.toolVersion,
    ...(opts.controlIds !== undefined && { controlIds: opts.controlIds }),
    ...(facts !== undefined && { facts }),
  });

  let artifacts: (GeneratedArtifactLike | RevisedArtifact)[] = generated.artifacts;
  let revision: EvidenceRevisionSummary | undefined;

  if (opts.revise !== undefined) {
    const rubrics = await loadAllRubrics();
    const revised = await reviseArtifacts({
      artifacts: generated.artifacts,
      rubrics,
      client: opts.revise.client,
      provider: opts.revise.info,
      ...(opts.revise.maxPasses !== undefined && { maxPasses: opts.revise.maxPasses }),
    });
    artifacts = revised.artifacts;
    revision = {
      transport: revised.transport,
      target: revised.target,
      ...(revised.model !== undefined && { model: revised.model }),
      artifacts: revised.artifacts.map((a) => ({
        artifact_type: a.artifact_type,
        model_assisted: a.model_assisted,
        baseline_coverage: a.revision.baseline_coverage,
        final_coverage: a.revision.final_coverage,
      })),
    };
  }

  await mkdir(opts.outDir, { recursive: true });
  for (const artifact of artifacts) {
    await writeFile(join(opts.outDir, artifact.filename), artifact.markdown, "utf-8");
  }
  const indexPath = join(opts.outDir, "index.json");
  const result: GenerateResult = { ...generated, artifacts };
  await writeFile(indexPath, evidenceIndex(result, revision), "utf-8");

  return { outDir: opts.outDir, indexPath, result, ...(revision !== undefined && { revision }) };
}

type GeneratedArtifactLike = GenerateResult["artifacts"][number];

/** Terminal summary. Names the drafts, the framework and the fact that every
 * one of them is unfinished until a human signs it. */
export function renderEvidence(result: EvidenceCommandResult): string {
  const { outDir, indexPath, result: r, revision } = result;
  const lines = [
    `evidence drafts — ${r.framework}@${r.pack_version} (pack status: ${r.pack_status})`,
    `${r.artifacts.length} draft(s) for ${r.client} in ${outDir}`,
  ];
  for (const a of r.artifacts) {
    const assisted = "model_assisted" in a && a.model_assisted ? " · model-assisted" : "";
    lines.push(`  ${a.filename} — ${a.controls.length} control(s): ${a.controls.join(", ")}${assisted}`);
  }
  if (r.uncovered_controls.length > 0) {
    lines.push(
      `not drafted (no shipped rubric): ${r.uncovered_controls.join(", ")} — add a rubric before claiming coverage`,
    );
  }
  if (revision !== undefined) {
    const helped = revision.artifacts.filter((a) => a.model_assisted).length;
    lines.push(
      `model transport: ${revision.transport} (${revision.target}${revision.model ? `, ${revision.model}` : ""})`,
    );
    lines.push(`${helped} of ${revision.artifacts.length} draft(s) contain model-assisted sections, banner-marked.`);
  }
  lines.push(`index: ${indexPath}`);
  lines.push("");
  lines.push("Every file is a DRAFT with a blank approval block. A named person must");
  lines.push("review, correct and approve each one before it counts as evidence.");
  return lines.join("\n");
}

/** What the model path sends, stated before it runs. Exported so the CLI can
 * print it and a test can assert there is no source code in the list. */
export function modelSendNotice(): string {
  return (
    "sending the drafts to the model: the draft text, control citations and scan facts " +
    "(repository label, file count, detected system names, personal-data categories, endpoint count). " +
    "No source files and no file contents are sent."
  );
}
