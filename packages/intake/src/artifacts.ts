import {
  mergeDocumentEntries,
  type ArtifactType,
  type ControlState,
  type DocumentEntry,
  type DocumentProvenance,
  type DocumentsFile,
} from "@complyloop/shared";

/** Artifact-first intake (PLAN §0.5).
 *
 * Clients do not hold 58 separate answers. They hold a handful of documents,
 * and each document evidences a cluster of controls. So the questionnaire asks
 * about ARTIFACTS — roughly ten questions for both frameworks together, where
 * one-question-per-control was 78.
 *
 * WHY THE ANSWER GOES IN THE DOCUMENTS CHANNEL, not the intake channel:
 * scoring takes the worst state across every channel a control declares. A
 * client's claim recorded in a different channel from the eventual verdict
 * would cap the control at `partial` permanently — Phase 2 document analysis
 * writing `satisfied` could never lift it, which would kill the upgrade path
 * this design exists to create. Claim and verdict therefore share a channel:
 *   partial   — the client says the document exists (declared, unverified)
 *   satisfied — a human or Phase 2 doc analysis actually read it
 *   open      — the client says it does not exist, or a review rejected it
 *
 * A DECLARATION IS NEVER SATISFACTION. `yes` resolves to `partial` (half
 * weight, flagged unverified) and there is deliberately no option that reaches
 * `satisfied` — the free tier cannot read a document, so it must not claim to
 * have. Skipping a question records nothing at all, leaving the whole cluster
 * `open`/`unassessed`, which is distinct from a client answering "no".
 *
 * Pure by construction: all I/O arrives through `ask`, and `assessedAt` is
 * caller-supplied (§0.3.1). */

export interface ArtifactQuestion {
  artifact: ArtifactType;
  label: string;
  /** what the client is being asked to confirm they hold */
  description: string;
  /** control ids this one answer moves — the report itemizes these, because a
   *  single keystroke here is load-bearing across a whole cluster */
  controls: string[];
  /** total weight riding on the answer, for ordering and for the prompt */
  weight: number;
  /** candidate files the scan already found, offered back as a prompt hint.
   *  A discovered file is a QUESTION, never a satisfied control (§9) — it is
   *  shown so the client can confirm it, never taken as the answer. */
  discovered: string[];
}

export interface ArtifactPrompt {
  question: ArtifactQuestion;
  index: number;
  total: number;
  /** the state already on file, when resuming */
  existing?: ControlState;
  choices: ArtifactChoice[];
}

/** An artifact the questionnaire deliberately did not ask about, because
 * someone has already READ the document. A claim cannot change a verdict
 * (authority beats recency, §6 2.1), so asking would invite the client to
 * "correct" a finding they cannot move — and record a claim that scoring would
 * then discard. Surfaced instead, so the skip is visible rather than silent. */
export interface JudgedArtifact {
  artifact: ArtifactType;
  state: ControlState;
  provenance: DocumentProvenance;
}

export interface ArtifactChoice {
  key: string;
  label: string;
  state: ControlState;
}

export type AskArtifactFn = (prompt: ArtifactPrompt) => Promise<string | undefined>;

/** Sentinel the caller returns to stop and keep what has been answered. */
export const QUIT_ARTIFACTS = "__quit__";

const CHOICES: ArtifactChoice[] = [
  // No option reaches `satisfied`. The tool has not read the document and will
  // not pretend otherwise — that upgrade needs a human or Phase 2 (§6 2.1).
  { key: "1", label: "Yes — we have this", state: "partial" },
  { key: "2", label: "No — we do not have this", state: "open" },
];

export const ARTIFACT_LABEL: Record<ArtifactType, string> = {
  "ai-governance-policy": "AI governance policy",
  "ai-system-inventory": "AI system inventory",
  "impact-assessment": "Impact assessment",
  "human-oversight-procedure": "Human oversight procedure",
  "testing-record": "Testing record",
  "incident-register": "Incident register",
  "vendor-register": "Vendor / processor register",
  "data-protection-record": "Data-protection record",
  "disclosure-notice": "AI disclosure notice",
  "training-record": "Training record",
};

/** What the client should picture when answering. Written as the thing they
 *  would hand an assessor, not as the artifact's internal name. */
export const ARTIFACT_DESCRIPTION: Record<ArtifactType, string> = {
  "ai-governance-policy":
    "An approved policy covering AI oversight, roles, KPIs, audit and escalation.",
  "ai-system-inventory":
    "A list of your AI systems with owners, purpose and how each decision is explained.",
  "impact-assessment":
    "A written assessment of the risks, bias, and human-rights or environmental impact of your AI systems.",
  "human-oversight-procedure":
    "A procedure describing where a human reviews, overrides or halts the system.",
  "testing-record":
    "Records of evaluation, adversarial and acceptance testing, plus data-quality checks.",
  "incident-register":
    "A log of failures, complaints and redress, with the fallback procedure for each.",
  "vendor-register":
    "A register of processors and AI vendors with due diligence and data-processing agreements.",
  "data-protection-record":
    "Your privacy documentation: lawful basis, consent, retention, security and cross-border transfer.",
  "disclosure-notice":
    "What you tell end-users: that they are dealing with AI, how decisions are explained, and how to seek redress.",
  "training-record":
    "Attendance records for AI accountability and data-protection training.",
};

interface PackLike {
  controls: {
    id: string;
    weight: number;
    satisfied_by: { artifact_types: string[] };
  }[];
}

/** Derive the questionnaire from the packs in scope: every artifact any
 *  applicable control names, ordered by how much weight rides on it, so the
 *  first question asked is the one that moves the score most. */
export function artifactQuestions(
  packs: PackLike[],
  discovered: { artifact_type: string; path: string }[] = [],
): ArtifactQuestion[] {
  const byArtifact = new Map<string, { controls: string[]; weight: number }>();
  for (const pack of packs)
    for (const c of pack.controls)
      for (const a of c.satisfied_by.artifact_types) {
        const entry = byArtifact.get(a) ?? { controls: [], weight: 0 };
        // A control reachable from two packs is still one control.
        if (entry.controls.includes(c.id)) continue;
        byArtifact.set(a, {
          controls: [...entry.controls, c.id],
          weight: entry.weight + c.weight,
        });
      }

  return [...byArtifact.entries()]
    .map(([artifact, { controls, weight }]) => ({
      artifact: artifact as ArtifactType,
      label: ARTIFACT_LABEL[artifact as ArtifactType] ?? artifact,
      description: ARTIFACT_DESCRIPTION[artifact as ArtifactType] ?? "",
      controls,
      weight,
      discovered: discovered.filter((d) => d.artifact_type === artifact).map((d) => d.path),
    }))
    .sort((a, b) => b.weight - a.weight || a.artifact.localeCompare(b.artifact));
}

export interface RunArtifactsOptions {
  questions: ArtifactQuestion[];
  ask: AskArtifactFn;
  client: string;
  /** ISO datetime, caller-supplied for determinism (§0.3.1) */
  assessedAt: string;
  /** states already on file — offered back and kept unless changed */
  existing?: DocumentsFile | undefined;
  /** when true, artifacts that already have a state are not re-asked */
  skipAnswered?: boolean;
}

export interface RunArtifactsResult {
  documents: DocumentsFile;
  answeredNow: number;
  /** artifacts with no answer at all — their controls stay unassessed */
  unanswered: string[];
  /** artifacts skipped because a verdict already outranks any declaration */
  alreadyJudged: JudgedArtifact[];
  stoppedEarly: boolean;
}

export async function runArtifacts(opts: RunArtifactsOptions): Promise<RunArtifactsResult> {
  const entries: Record<string, DocumentEntry> = { ...(opts.existing?.documents ?? {}) };
  const alreadyJudged: JudgedArtifact[] = [];
  let answeredNow = 0;
  let asked = 0;
  let stoppedEarly = false;

  for (const question of opts.questions) {
    const existing = entries[question.artifact];

    // Someone has read this document. A client claim ranks below that verdict
    // and would be dropped by the merge anyway, so do not ask for it.
    if (existing !== undefined && existing.provenance !== "declared") {
      alreadyJudged.push({
        artifact: question.artifact,
        state: existing.state,
        provenance: existing.provenance,
      });
      continue;
    }
    if (opts.skipAnswered && existing !== undefined) continue;

    asked += 1;
    const raw = await opts.ask({
      question,
      index: asked,
      total: opts.questions.length,
      ...(existing !== undefined && { existing: existing.state }),
      choices: CHOICES,
    });

    if (raw === QUIT_ARTIFACTS) {
      stoppedEarly = true;
      break;
    }
    // Enter keeps an existing answer; on a fresh question it means "skip",
    // which leaves the whole cluster unassessed rather than answering "no".
    if (raw === undefined || raw.trim() === "") continue;

    const choice = CHOICES.find((c) => c.key === raw.trim());
    // An unrecognized keystroke is discarded, never guessed — a mistyped key
    // must not become a recorded claim about a client's compliance posture.
    if (!choice) continue;
    entries[question.artifact] = mergeDocumentEntries(existing, {
      state: choice.state,
      provenance: "declared",
      evidence: [],
    });
    answeredNow += 1;
  }

  return {
    documents: {
      client: opts.client,
      assessed_at: opts.assessedAt,
      documents: entries as DocumentsFile["documents"],
    },
    answeredNow,
    unanswered: opts.questions
      .filter((q) => entries[q.artifact] === undefined)
      .map((q) => q.artifact),
    alreadyJudged,
    stoppedEarly,
  };
}

/** How far through the artifact questionnaire a stored documents file is. */
export function artifactProgress(
  questions: ArtifactQuestion[],
  documents: DocumentsFile | undefined,
): { answered: number; total: number } {
  const states = documents?.documents ?? {};
  return {
    answered: questions.filter((q) => states[q.artifact] !== undefined).length,
    total: questions.length,
  };
}
