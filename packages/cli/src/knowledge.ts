import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { FrameworkPack } from "@complyloop/shared";
import { loadAllRubrics } from "@complyloop/docanalysis";

export interface KnowledgeBase {
  /** Context injected once at session start. */
  context: string;
  /** Read-only targeted retrieval used by the model's knowledge tool. */
  search(query: string, options?: KnowledgeSearchOptions): string;
}

export interface KnowledgeSearchOptions {
  framework?: string;
  pillar?: string;
  limit?: number;
}

interface KnowledgeEntry {
  title: string;
  text: string;
  source: string;
  framework?: string;
}

const REVIEW_FILES = [
  "provisional-compliance-review.md",
  "cbuae-provisional-checklist.md",
] as const;
const MAX_SEARCH_QUERY_CHARS = 500;
const MAX_SEARCH_RESULT_CHARS = 4800;

function frameworkMatches(requested: string, loaded: string): boolean {
  const wanted = requested.toLowerCase();
  const actual = loaded.toLowerCase();
  return actual === wanted || actual.startsWith(`${wanted}-`);
}

async function loadReviewFiles(): Promise<KnowledgeEntry[]> {
  // Review notes ship inside the CLI package at `knowledge/review/`, beside
  // `src/` in development and `dist/` in a packed install. Resolve from either
  // location (`../knowledge/review/`) so the same code works in both.
  const root = fileURLToPath(new URL("../knowledge/review/", import.meta.url));
  const entries: KnowledgeEntry[] = [];
  for (const name of REVIEW_FILES) {
    try {
      entries.push({
        title: name,
        text: await readFile(`${root}${name}`, "utf-8"),
        source: `knowledge/review/${name}`,
      });
    } catch {
      // Optional review notes are not required for the core pack to run.
    }
  }
  return entries;
}

function controlEntries(pack: FrameworkPack): KnowledgeEntry[] {
  return pack.controls.map((control) => ({
    title: `${control.id} — ${control.title_en}`,
    source: `${control.citation.doc}, ${control.citation.section} (${control.citation.url}; retrieved ${control.citation.retrieved})`,
    framework: control.framework,
    text: [
      control.requirement_en,
      `Pillar: ${control.pillar}`,
      `Evidence: ${control.evidence_source}`,
      `Artifacts: ${control.satisfied_by.artifact_types.join(", ") || "none"}`,
      `Source: ${control.citation.section}`,
    ].join("\n"),
  }));
}

export async function createKnowledgeBase(pack: FrameworkPack): Promise<KnowledgeBase> {
  const reviews = await loadReviewFiles();
  const rubrics = await loadAllRubrics();
  const rubricSummary = Object.values(rubrics)
    .map((r) => `- ${r.artifact_type}: ${r.title_en} — ${r.purpose_en}`)
    .join("\n");
  const rubricEntries: KnowledgeEntry[] = Object.values(rubrics).map((rubric) => ({
    title: `${rubric.artifact_type} rubric`,
    source: `packages/docanalysis/rubrics/${rubric.artifact_type}.json`,
    framework: pack.framework,
    text: [
      rubric.purpose_en,
      ...rubric.criteria.map(
        (criterion) => `${criterion.id}: ${criterion.requirement_en} Controls: ${criterion.control_refs.join(", ")}`,
      ),
    ].join("\n"),
  }));
  const entries = [...controlEntries(pack), ...rubricEntries, ...reviews];
  return {
    context: [
      "LOCAL KNOWLEDGE BASE",
      `Framework: ${pack.name_en} (${pack.framework})`,
      `Method status: ${pack.status}. This is a draft methodology, not legal advice or certification.`,
      `Controls: ${pack.controls.length}. Pillars: ${pack.pillars.join(", ")}.`,
      "Core rules: a claim is not evidence; a missing answer is not a pass; source citations must be shown; ask a human reviewer when the method is uncertain.",
      "Artifact guide:",
      rubricSummary,
      "Use search_knowledge for a specific control, article, document, source, or user question.",
    ].join("\n"),
    search(query: string, options: KnowledgeSearchOptions = {}): string {
      const safeQuery = query.slice(0, MAX_SEARCH_QUERY_CHARS).trim();
      const normalizedQuery = safeQuery.toLowerCase();
      const terms = normalizedQuery.split(/\s+/).filter((term) => term.length > 2);
      if (terms.length === 0) return "No search terms supplied. Ask for a control, article, artifact, or topic.";
      const requestedLimit = Math.max(1, Math.min(options.limit ?? 8, 8));
      if (options.framework && !frameworkMatches(options.framework, pack.framework))
        return `Framework "${options.framework}" is not loaded in this assessment. Load that framework pack or request human/source review.`;
      const ranked = entries
        .filter((entry) => {
          if (options.framework && (!entry.framework || !frameworkMatches(options.framework, entry.framework)))
            return false;
          if (options.pillar && !entry.text.toLowerCase().includes(options.pillar.toLowerCase())) return false;
          return true;
        })
        .map((entry) => {
          const haystack = `${entry.title}\n${entry.text}`.toLowerCase();
          const exactId = entry.title.toLowerCase().startsWith(normalizedQuery) ? 4 : 0;
          const phrase = normalizedQuery.length > 3 && haystack.includes(normalizedQuery) ? 2 : 0;
          const score = exactId + phrase + terms.reduce((n, term) => n + (haystack.includes(term) ? 1 : 0), 0);
          return { entry, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title))
        .slice(0, requestedLimit);
      if (ranked.length === 0) return "No matching local source was found. Say that the answer needs human/source review.";
      // A single long source (the review notes are multi-KB) must still be
      // returned, truncated, rather than dropped for not fitting the cap. The
      // header carries the citation, so truncation never loses provenance.
      const moreHint = "\n\n[More matches exist; refine the question for a narrower result.]";
      const result: string[] = [];
      let budget = MAX_SEARCH_RESULT_CHARS;
      for (let i = 0; i < ranked.length; i++) {
        const { entry } = ranked[i]!;
        const separator = result.length > 0 ? "\n\n" : "";
        // Reserve room for the "more matches" hint when this is not the last.
        const reserve = i < ranked.length - 1 ? moreHint.length : 0;
        const header = `## ${entry.title}\nSource: ${entry.source}\n`;
        const available = budget - separator.length - reserve;
        if (available <= header.length + 1) break;
        let block = `${header}${entry.text}`;
        if (block.length > available) {
          const suffix = "\n… [truncated]";
          const room = available - header.length;
          if (room <= suffix.length + 16) break;
          block = `${header}${entry.text
            .slice(0, room - suffix.length)
            .trimEnd()}${suffix}`;
        }
        result.push(block);
        budget -= separator.length + block.length;
      }
      if (result.length === 0)
        return "No matching local source was found. Say that the answer needs human/source review.";
      const text = result.join("\n\n");
      if (result.length < ranked.length) {
        return `${text}${moreHint}`.slice(0, MAX_SEARCH_RESULT_CHARS);
      }
      return text;
    },
  };
}
