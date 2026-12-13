import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FindingsFile, FrameworkPack } from "@complyloop/shared";
import { evidenceIndex, generateEvidence, type GenerateFacts, type GenerateResult } from "@complyloop/generator";
import { DEFAULT_PACK_PATH, loadPack } from "./score.js";

/** `complyloop evidence` — PLAN §6 2.2, the client-facing half.
 *
 * Writes one DRAFT per artifact the selected pack requires, plus an index.json.
 * Every file names the controls it closes, quotes their citations verbatim and
 * carries a blank approval block: the tool drafts, a named person approves.
 * No model, no network, no invented facts — only what the pack and the scan
 * actually say. */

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
}

export interface EvidenceCommandResult {
  outDir: string;
  indexPath: string;
  result: GenerateResult;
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
  const result = await generateEvidence({
    pack,
    client: opts.client ?? "the assessed organization",
    generatedAt: opts.generatedAt,
    tool_version: opts.toolVersion,
    ...(opts.controlIds !== undefined && { controlIds: opts.controlIds }),
    ...(facts !== undefined && { facts }),
  });

  await mkdir(opts.outDir, { recursive: true });
  for (const artifact of result.artifacts) {
    await writeFile(join(opts.outDir, artifact.filename), artifact.markdown, "utf-8");
  }
  const indexPath = join(opts.outDir, "index.json");
  await writeFile(indexPath, evidenceIndex(result), "utf-8");

  return { outDir: opts.outDir, indexPath, result };
}

/** Terminal summary. Names the drafts, the framework and the fact that every
 * one of them is unfinished until a human signs it. */
export function renderEvidence(result: EvidenceCommandResult): string {
  const { outDir, indexPath, result: r } = result;
  const lines = [
    `evidence drafts — ${r.framework}@${r.pack_version} (pack status: ${r.pack_status})`,
    `${r.artifacts.length} draft(s) for ${r.client} in ${outDir}`,
  ];
  for (const a of r.artifacts) {
    lines.push(`  ${a.filename} — ${a.controls.length} control(s): ${a.controls.join(", ")}`);
  }
  if (r.uncovered_controls.length > 0) {
    lines.push(
      `not drafted (no shipped rubric): ${r.uncovered_controls.join(", ")} — add a rubric before claiming coverage`,
    );
  }
  lines.push(`index: ${indexPath}`);
  lines.push("");
  lines.push("Every file is a DRAFT with a blank approval block. A named person must");
  lines.push("review, correct and approve each one before it counts as evidence.");
  return lines.join("\n");
}
