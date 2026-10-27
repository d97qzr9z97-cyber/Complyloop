import type { ArtifactType } from "@complyloop/shared";
import type { ArtifactRubric } from "./rubric.js";
import type { ExtractedDocument } from "./extract.js";

/** Which artifact type is this document? (§6 2.1, "classify into an artifact
 * type".)
 *
 * Classification runs on the document's OWN CONTENT — its headings and how much
 * of each rubric it covers — not on its filename. Filename matching already
 * happens at discovery time in `packages/detectors`, and its output is
 * deliberately a question, not an answer. Here we have the text, so we can do
 * better than the name.
 *
 * IT PROPOSES, IT DOES NOT DECIDE (§0.3.4). `classify` returns ranked
 * candidates with scores; a caller that already knows the artifact type — the
 * client said "this is my impact assessment" — passes it and skips this
 * entirely. Misclassification is not a harmless error: scoring a privacy policy
 * against the impact-assessment rubric fails every criterion and reports a
 * confirmed gap the client does not have. So a weak best-match is reported as
 * ambiguous rather than resolved. */

export interface Classification {
  artifact_type: ArtifactType;
  /** 0–1 share of that rubric's criterion weight the document covers */
  score: number;
  /** headings that matched the rubric's outline */
  matched_headings: string[];
}

export interface ClassifyResult {
  ranked: Classification[];
  best?: Classification;
  /** true when nothing scored above the floor, or the top two are too close to
   * separate. The caller must ask rather than guess. */
  ambiguous: boolean;
}

/** Below this the document does not look like any artifact we know. */
export const CLASSIFY_MIN_SCORE = 0.25;
/** Two candidates within this margin are not distinguishable by this method. */
export const CLASSIFY_MIN_MARGIN = 0.1;

function cueCoverage(rubric: ArtifactRubric, document: ExtractedDocument): number {
  const haystack = document.text.toLowerCase();
  const total = rubric.criteria.reduce((s, c) => s + c.weight, 0);
  if (total === 0) return 0;
  const hit = rubric.criteria
    .filter((c) => [...c.cues, ...c.cues_ar].some((q) => haystack.includes(q.toLowerCase())))
    .reduce((s, c) => s + c.weight, 0);
  return hit / total;
}

/** Headings that name the artifact itself ("AI Impact Assessment"), as opposed
 * to headings that merely echo a section of its outline. */
function titleHeadings(rubric: ArtifactRubric, document: ExtractedDocument): string[] {
  // Compare on significant words, so "AI Impact Assessment — Credit-Decision
  // Assistant" still matches the rubric title "AI impact assessment".
  const titleWords = rubric.title_en
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 2);
  if (titleWords.length === 0) return [];
  return document.headings.filter((h) => {
    const lower = h.toLowerCase();
    return titleWords.every((w) => lower.includes(w));
  });
}

/** How the two signals combine.
 *
 * A compliance document almost always names itself in its title, and that is a
 * far sharper signal than vocabulary spread: rubrics deliberately share
 * vocabulary, because a thorough impact assessment legitimately discusses
 * oversight, testing and incidents. Measured on the fixture corpus, cue
 * coverage alone separated the correct artifact from the runner-up by under
 * 0.03 — inside the ambiguity margin, so nothing would ever classify. The title
 * carries most of the weight for that reason, with cue coverage left as the
 * tie-breaker and as the only signal for an untitled document. */
const TITLE_WEIGHT = 0.6;
const CUE_WEIGHT = 0.4;

export function classify(
  document: ExtractedDocument,
  rubrics: Record<string, ArtifactRubric>,
): ClassifyResult {
  const ranked = Object.values(rubrics)
    .map((rubric) => {
      const matched_headings = titleHeadings(rubric, document);
      return {
        artifact_type: rubric.artifact_type,
        score:
          (matched_headings.length > 0 ? TITLE_WEIGHT : 0) +
          CUE_WEIGHT * cueCoverage(rubric, document),
        matched_headings,
      };
    })
    .sort((a, b) => b.score - a.score || a.artifact_type.localeCompare(b.artifact_type));

  const best = ranked[0];
  const runnerUp = ranked[1];
  const ambiguous =
    best === undefined ||
    best.score < CLASSIFY_MIN_SCORE ||
    (runnerUp !== undefined && best.score - runnerUp.score < CLASSIFY_MIN_MARGIN);

  return { ranked, ...(best !== undefined && { best }), ambiguous };
}
