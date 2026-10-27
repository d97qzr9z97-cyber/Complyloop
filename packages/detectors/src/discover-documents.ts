import type { ArtifactType } from "@complyloop/shared";

/** Which compliance artifacts does the client ALREADY have sitting in the repo?
 *
 * Half of a first engagement is discovering that the client wrote a privacy
 * policy two years ago and forgot. Naming what they already have — before
 * listing what they lack — is what makes the tool feel like it is helping
 * rather than grading.
 *
 * **Scope limit, deliberately hard.** This pass answers "a document of this
 * SHAPE exists at this path", never "this document is adequate". Judging a
 * document against its rubric is `packages/docanalysis` (Phase 2 §2.1) and
 * needs an LLM judge with recorded model/prompt/rubric versions. A candidate
 * here therefore resolves a control to nothing on its own — it becomes a
 * question ("is this your Article 12 privacy policy?") whose answer is
 * evidence. Treating a filename as proof of a satisfied control would be the
 * same over-credit bug as crediting a control on detector silence. */

export type MatchBasis = "filename" | "heading";
export type Confidence = "high" | "medium";

export interface DocumentCandidate {
  path: string;
  artifact_type: ArtifactType;
  confidence: Confidence;
  matched_on: MatchBasis;
  /** the filename fragment or heading text that matched */
  match: string;
}

/** Extensions a written artifact plausibly lives in. */
const DOC_EXT = /\.(md|markdown|pdf|docx?|txt|rtf|odt)$/i;

/** Directories that hold policy/compliance material. A doc-shaped file OUTSIDE
 * these still counts — many repos keep POLICY.md at the root — but a match
 * inside one of these is stronger evidence. */
const DOC_DIR = /(^|\/)(docs?|documentation|policies|policy|compliance|legal|governance|privacy)\//i;

/** Source/vendor trees whose markdown is documentation-of-code, not policy. */
const IGNORED_PATH =
  /(^|\/)(node_modules|dist|build|\.next|out|coverage|vendor|\.venv|__pycache__|\.git)\//;

/** Filenames that are never a compliance artifact, whatever they contain — a
 * README's headings are about the software, not the policy programme. Kept
 * deliberately short: anything vaguer (`notes-2024.md`, `install.md`) must fall
 * through to heading matching, because a real impact assessment does sometimes
 * live under a nondescript filename. Those files simply match nothing unless
 * their headings say otherwise. */
const NOISE_FILENAME =
  /^(readme|changelog|contributing|license|licence|code_of_conduct|security)\b/i;

interface Matcher {
  artifact: ArtifactType;
  pattern: RegExp;
}

/** Ordered most-specific first: `ai-governance-policy` must win over a bare
 * "policy", and a DPIA must not be swallowed by "assessment". */
const MATCHERS: Matcher[] = [
  { artifact: "impact-assessment", pattern: /\b(dpia|pia)\b|impact[\s_-]*assess|assessment[\s_-]*of[\s_-]*impact|أثر/i },
  { artifact: "ai-governance-policy", pattern: /ai[\s_-]*(ethics[\s_-]*)?(governance|policy)|governance[\s_-]*(policy|framework|charter)|responsible[\s_-]*ai/i },
  { artifact: "ai-system-inventory", pattern: /(ai|model|system)[\s_-]*(inventory|registry|register|catalog(ue)?)/i },
  { artifact: "human-oversight-procedure", pattern: /human[\s_-]*(oversight|in[\s_-]*the[\s_-]*loop|review)|oversight[\s_-]*procedure|escalation[\s_-]*(procedure|policy|matrix)/i },
  { artifact: "testing-record", pattern: /(bias|fairness|model|validation|eval(uation)?)[\s_-]*(test|report|record|result)|test[\s_-]*(record|report)/i },
  { artifact: "incident-register", pattern: /(incident|breach)[\s_-]*(register|log|report|response|record)/i },
  { artifact: "vendor-register", pattern: /(vendor|supplier|processor|sub[\s_-]?processor|third[\s_-]*party)[\s_-]*(register|list|agreement|due[\s_-]*diligence)|\bdpa\b/i },
  { artifact: "data-protection-record", pattern: /privacy[\s_-]*(policy|notice|statement)|data[\s_-]*protection|\bropa\b|record[\s_-]*of[\s_-]*processing|retention[\s_-]*(policy|schedule)|الخصوصية/i },
  { artifact: "disclosure-notice", pattern: /disclosure|ai[\s_-]*notice|transparency[\s_-]*(notice|statement)/i },
  { artifact: "training-record", pattern: /training[\s_-]*(record|log|register|material)|awareness[\s_-]*training/i },
];

const basename = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const stem = (p: string): string => basename(p).replace(DOC_EXT, "");

/** Match a candidate path (and optionally its first headings) to an artifact
 * type. `readHeadings` is injected so the caller controls file I/O — the
 * detectors package stays pure and testable. */
export function discoverDocuments(
  paths: string[],
  headingsByPath: Record<string, string[]> = {},
): DocumentCandidate[] {
  const out: DocumentCandidate[] = [];

  for (const path of paths) {
    if (IGNORED_PATH.test(path)) continue;
    if (!DOC_EXT.test(path)) continue;
    const name = stem(path);
    if (NOISE_FILENAME.test(basename(path))) continue;

    const inDocDir = DOC_DIR.test(path);
    const byFilename = MATCHERS.find((m) => m.pattern.test(name));
    if (byFilename) {
      out.push({
        path,
        artifact_type: byFilename.artifact,
        // a policy-shaped name inside a docs/ or policies/ tree is about as
        // strong as a filename alone can get; elsewhere it is a maybe
        confidence: inDocDir ? "high" : "medium",
        matched_on: "filename",
        match: name,
      });
      continue;
    }

    // Fall back to the document's own headings: `docs/notes-2024.md` whose H1
    // reads "Personal Data Impact Assessment" is a real candidate.
    const headings = headingsByPath[path] ?? [];
    const hit = headings
      .map((h) => ({ h, m: MATCHERS.find((m) => m.pattern.test(h)) }))
      .find((x) => x.m !== undefined);
    if (hit?.m) {
      out.push({
        path,
        artifact_type: hit.m.artifact,
        confidence: "medium",
        matched_on: "heading",
        match: hit.h.slice(0, 80),
      });
    }
  }

  return out.sort(
    (a, b) => a.artifact_type.localeCompare(b.artifact_type) || a.path.localeCompare(b.path),
  );
}

/** Pull the first few markdown headings out of a file's text. Kept here so the
 * caller does not have to know the heading convention. */
export function extractHeadings(content: string, max = 10): string[] {
  const out: string[] = [];
  for (const line of content.split("\n")) {
    const m = line.match(/^\s{0,3}#{1,3}\s+(.+?)\s*#*\s*$/);
    if (m?.[1]) out.push(m[1]);
    if (out.length >= max) break;
  }
  return out;
}
