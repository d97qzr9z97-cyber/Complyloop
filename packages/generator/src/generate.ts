import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AssessmentResult, ArtifactType, FrameworkPack } from "@complyloop/shared";
import { type ArtifactRubric, loadAllRubrics } from "@complyloop/docanalysis";

/** `@complyloop/generator` — PLAN §6 2.2, the deterministic half of the
 * evidence generator.
 *
 * What this package DOES: turn a pack's open document controls into
 * ready-to-complete draft artifacts, using the artifact rubric that already
 * defines what each document must contain. The draft carries the controls it
 * closes, their cited requirements and the reviewer's acceptance test, so an
 * accountable owner fills in the blanks instead of starting from a blank page.
 *
 * What it deliberately does NOT do yet:
 *  - No model call. PLAN §6 2.2 describes a draft→self-check→revise loop
 *    against the generation rubric; that loop needs an LLM and is the
 *    remaining gap. The deterministic template is the honest floor, and it
 *    keeps the package zero-network like docanalysis.
 *  - No Arabic. The plan calls for a parallel authored Arabic version, not a
 *    machine translation; that needs a bilingual reviewer and is a gap.
 *
 * Hard rule (§6 2.2): an artifact is a DRAFT until a named human approves it.
 * The header says so, the approval block is blank, and nothing in the output
 * claims the work is done. */

export interface GenerateFacts {
  /** scanned repository label, when a findings file was supplied */
  repo?: string;
  file_count?: number;
  ai_systems?: string[];
  personal_data_categories?: string[];
  endpoints?: number;
  /** client-supplied business facts worth carrying into every draft */
  notes?: string[];
}

export interface GenerateOptions {
  pack: FrameworkPack;
  client: string;
  /** ISO 8601 date or datetime — caller supplied so generation is reproducible */
  generatedAt: string;
  tool_version: string;
  /** limit to these control ids (default: every document control in the pack) */
  controlIds?: string[];
  facts?: GenerateFacts;
  /** default: the shipped docanalysis rubrics, or a client's reviewed set */
  rubricsDir?: string;
  rubrics?: Record<ArtifactType, ArtifactRubric>;
  /** optional assessment, used only to order artifacts by open weight */
  assessment?: AssessmentResult;
}

export interface GeneratedArtifact {
  artifact_type: ArtifactType;
  title_en: string;
  /** file name inside the output directory, e.g. `ai-governance-policy.md` */
  filename: string;
  markdown: string;
  /** control ids this artifact closes */
  controls: string[];
  rubric_version: string;
  rubric_status: "draft" | "reviewed";
}

export interface GenerateResult {
  client: string;
  framework: string;
  pack_version: string;
  pack_status: "draft" | "reviewed";
  generated_at: string;
  tool_version: string;
  artifacts: GeneratedArtifact[];
  /** document controls that no shipped rubric covers — must stay visible */
  uncovered_controls: string[];
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function approvalFooter(
  opts: GenerateOptions,
  rubric: ArtifactRubric,
  controls: string[],
): string[] {
  return [
    "---",
    "",
    "**Approval**",
    "",
    "This draft is not evidence until a named person approves it.",
    "",
    `- Framework: ${opts.pack.name_en} (\`${opts.pack.framework}@${opts.pack.pack_version}\`, pack status: ${opts.pack.status})`,
    `- Rubric: \`${rubric.artifact_type}@${rubric.rubric_version}\` (rubric status: ${rubric.status})`,
    `- Controls this artifact closes: ${controls.join(", ")}`,
    `- Generated: ${opts.generatedAt} by ComplyLoop ${opts.tool_version} — no model was used`,
    "- Approved by (name, role): ______________________________",
    "- Approval date: ______________________________",
    "- Approver notes: ______________________________",
    "",
    "Do not remove this block until every placeholder above is resolved. The",
    "approval is the human judgement ComplyLoop cannot supply; a generated",
    "document is a starting draft, never a certification or a legal opinion.",
    "",
  ];
}

function factsBlock(facts: GenerateFacts | undefined): string[] {
  const lines: string[] = [];
  if (facts?.repo !== undefined) lines.push(`- Scanned repository: ${facts.repo}`);
  if (facts?.file_count !== undefined) lines.push(`- Files scanned: ${facts.file_count}`);
  if (facts?.ai_systems !== undefined && facts.ai_systems.length > 0)
    lines.push(`- AI systems detected: ${facts.ai_systems.join(", ")}`);
  if (facts?.personal_data_categories !== undefined && facts.personal_data_categories.length > 0)
    lines.push(`- Personal-data categories discovered: ${facts.personal_data_categories.join(", ")}`);
  if (facts?.endpoints !== undefined) lines.push(`- Application endpoints discovered: ${facts.endpoints}`);
  for (const note of facts?.notes ?? []) lines.push(`- ${note}`);
  if (lines.length === 0) return [];
  return ["## Facts this draft was built from", "", ...lines, "", "Facts above come from the scan or from answers you supplied. Replace any", "placeholder that does not match your organization.", ""];
}

function controlsTable(pack: FrameworkPack, controls: GeneratedArtifact["controls"]): string[] {
  const rows = pack.controls.filter((c) => controls.includes(c.id));
  const lines = [
    "## Controls this document closes",
    "",
    "| Control | Requirement (as cited) | Source | What an assessor accepts |",
    "|---|---|---|---|",
  ];
  for (const c of rows) {
    const requirement = c.requirement_en.replace(/\|/g, "\\|");
    const citation = `${c.citation.doc} — ${c.citation.section}`.replace(/\|/g, "\\|");
    const acceptance = (c.acceptance_en ?? "the document addresses this requirement").replace(/\|/g, "\\|");
    lines.push(`| \`${c.id}\` | ${requirement} | ${citation} | ${acceptance} |`);
  }
  lines.push("");
  return lines;
}

function outlineBlock(rubric: ArtifactRubric): string[] {
  const lines = ["## Draft outline — complete each section", ""];
  rubric.outline.forEach((item, i) => {
    lines.push(`### ${i + 1}. ${item}`);
    lines.push("");
    lines.push("_To be written by the accountable owner. Keep the heading; the content must be true of this organization._");
    lines.push("");
  });
  return lines;
}

function rubricChecklist(rubric: ArtifactRubric): string[] {
  const lines = [
    "## Reviewer checklist (from the artifact rubric)",
    "",
    "Tick each item only when the document demonstrably contains it. The",
    "rubric is a methodology draft, so this checklist is the review agenda,",
    "not a verdict.",
    "",
  ];
  for (const c of rubric.criteria) {
    lines.push(
      `- [ ] **${c.id}**${c.required ? " (required)" : ""} — ${c.requirement_en} _(${c.control_refs.join(", ")})_`,
    );
  }
  lines.push("");
  return lines;
}

function artifactFor(
  opts: GenerateOptions,
  rubric: ArtifactRubric,
  controls: string[],
): GeneratedArtifact {
  const title = rubric.title_en;
  const lines: string[] = [
    `# ${title} — DRAFT`,
    "",
    `> **DRAFT — not approved.** Prepared for ${opts.client} against ${opts.pack.name_en}.`,
    "> A named person must review, correct and approve it before anyone relies on it.",
    "> ComplyLoop drafts evidence; it does not certify, audit or give legal advice.",
    "",
    "## Why an assessor asks for this document",
    "",
    rubric.purpose_en,
    "",
    ...controlsTable(opts.pack, controls),
    ...factsBlock(opts.facts),
    ...outlineBlock(rubric),
    ...rubricChecklist(rubric),
    ...approvalFooter(opts, rubric, controls),
  ];
  return {
    artifact_type: rubric.artifact_type,
    title_en: title,
    filename: `${rubric.artifact_type}.md`,
    markdown: `${lines.join("\n").trimEnd()}\n`,
    controls,
    rubric_version: rubric.rubric_version,
    rubric_status: rubric.status,
  };
}

/** Pure and deterministic: same inputs, byte-identical output. */
export async function generateEvidence(opts: GenerateOptions): Promise<GenerateResult> {
  if (!DATE_ONLY.test(opts.generatedAt) && Number.isNaN(Date.parse(opts.generatedAt)))
    throw new Error(`generatedAt must be an ISO date or datetime, got "${opts.generatedAt}"`);

  const rubrics = opts.rubrics ?? (await loadAllRubrics(opts.rubricsDir));

  const wanted = opts.controlIds === undefined ? undefined : new Set(opts.controlIds);
  const documentControls = opts.pack.controls.filter(
    (c) => c.evidence_source === "document" && (wanted === undefined || wanted.has(c.id)),
  );

  // Group controls by the artifact that carries them. An artifact the pack
  // never requires is not generated: an unused template is noise, and a
  // client should not be asked to write a document nothing scores.
  const byArtifact = new Map<ArtifactType, string[]>();
  const uncovered: string[] = [];
  for (const control of documentControls) {
    const covered = control.satisfied_by.artifact_types.filter((a) => rubrics[a] !== undefined);
    if (covered.length === 0) uncovered.push(control.id);
    for (const artifact of covered) {
      const list = byArtifact.get(artifact) ?? [];
      if (!list.includes(control.id)) list.push(control.id);
      byArtifact.set(artifact, list);
    }
  }

  // Weight order makes the highest-leverage draft first; ties break on the
  // artifact type so the run stays deterministic.
  const weightOf = (artifact: ArtifactType): number =>
    opts.pack.controls
      .filter((c) => byArtifact.get(artifact)?.includes(c.id))
      .reduce((sum, c) => sum + c.weight, 0);

  const ordered = [...byArtifact.keys()].sort((a, b) => weightOf(b) - weightOf(a) || a.localeCompare(b));
  const artifacts = ordered.map((artifact) =>
    artifactFor(opts, rubrics[artifact], byArtifact.get(artifact)!),
  );

  return {
    client: opts.client,
    framework: opts.pack.framework,
    pack_version: opts.pack.pack_version,
    pack_status: opts.pack.status,
    generated_at: opts.generatedAt,
    tool_version: opts.tool_version,
    artifacts,
    uncovered_controls: uncovered,
  };
}

/** Extra facts the index records when a model revise pass ran. Kept out of
 * `GenerateResult` so the deterministic path stays dependency-free. */
export interface EvidenceRevisionSummary {
  transport: string;
  target: string;
  model?: string;
  artifacts: { artifact_type: string; model_assisted: boolean; baseline_coverage: number; final_coverage: number }[];
}

/** The machine-readable index written next to the drafts. Kept separate from
 * `GenerateResult` so a caller can persist the index without the full text. */
export function evidenceIndex(
  result: GenerateResult | { result: GenerateResult },
  revision?: EvidenceRevisionSummary,
): string {
  const r = "result" in result ? result.result : result;
  return `${JSON.stringify(
    {
      client: r.client,
      framework: r.framework,
      pack_version: r.pack_version,
      pack_status: r.pack_status,
      generated_at: r.generated_at,
      tool_version: r.tool_version,
      note: revision
        ? "Drafts only. Some sections were model-assisted and every artifact still requires a named human approval."
        : "Drafts only. Each artifact is evidence after a named human approves it.",
      ...(revision !== undefined && {
        revision: {
          transport: revision.transport,
          target: revision.target,
          ...(revision.model !== undefined && { model: revision.model }),
          artifacts: revision.artifacts,
        },
      }),
      artifacts: r.artifacts.map((a) => ({
        artifact_type: a.artifact_type,
        file: a.filename,
        controls: a.controls,
        rubric_version: a.rubric_version,
        rubric_status: a.rubric_status,
        model_assisted: "model_assisted" in a ? a.model_assisted : false,
      })),
    },
    null,
    2,
  )}\n`;
}

/** Read the shipped rubric for one artifact type from a directory — exported so
 * callers can pre-check coverage without loading the whole set. */
export async function readRubric(dir: string, artifact: ArtifactType): Promise<ArtifactRubric> {
  return JSON.parse(await readFile(join(dir, `${artifact}.json`), "utf-8")) as ArtifactRubric;
}
