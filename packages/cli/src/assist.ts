import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import type * as readline from "node:readline/promises";
import { dirname, join } from "node:path";
import {
  ARTIFACT_TYPES,
  FrameworkPack,
  type ArtifactType,
  type ControlState,
  type RiskTier,
} from "@complyloop/shared";
import { artifactQuestions } from "@complyloop/intake";
import { loadRubric } from "@complyloop/docanalysis";
import { runScan } from "./scan.js";
import { DEFAULT_PACK_PATH, runScore } from "./score.js";
import { runReport } from "./report.js";
import { documentsPathFor, loadDocumentsIfPresent, saveDocuments } from "./artifact-runner.js";
import { findingsSummary } from "./findings-summary.js";
import { renderScorecard } from "./ui/scorecard.js";
import { startSpinner } from "./ui/spinner.js";
import { createScanReporter } from "./ui/progress.js";
import { ai, bold, dim, highlight, question, tool, user } from "./ui/theme.js";
import { streamAI } from "./ui/stream.js";
import { detectProjectState, suggestNextStep } from "./project-state.js";
import { resolveLocalModel } from "./model/index.js";
import {
  createLocalChatClient,
  type AgentState,
  type ChatClient,
  type ChatMessage,
  type Tool,
  type ToolCall,
} from "./model/chat.js";

/** `complyloop assist [path]` — the local-LLM agent (PLAN §0.8 follow-on).
 *
 * Without `--local-model`: runs the deterministic scan → score → report (the
 * "dry" run). With it: a conversational agent drives the same pipeline, asks the
 * user to clarify ambiguous findings, records which documents they hold, and
 * drafts the ones that are missing. The model only ever supplies INPUTS — it
 * writes to the `DocumentsFile` (as `declared`/`partial`, never `satisfied`) or
 * to `drafts/`, and re-scores via the pure `runScore`. Scoring stays untouched. */

const MAX_TURNS = 24;
/** Eval gate: if the readiness score fails to improve for this many consecutive
 *  tool steps, the loop self-terminates instead of churning (continuous-loop #2). */
const STALL_LIMIT = 6;

export interface AssistOptions {
  scanPath: string;
  /** ISO datetime, caller-supplied for determinism (§0.3.1) */
  assessedAt: string;
  client: string;
  packPath?: string;
  riskTier?: RiskTier;
  /** alias or path to a local GGUF; when absent the run is deterministic only */
  localModel?: string;
  /** test seam — inject a scripted client instead of loading node-llama-cpp */
  chatClient?: ChatClient;
  /** when true the model prefers tools over asking; still may use ask_user */
  autonomous: boolean;
  /** resume a previous session from `.complyloop/assist-state.json` instead of
   *  re-scanning; the loop continues with the prior transcript and scores. */
  resume?: boolean;
  /** readability mode: extra spacing + bolder emphasis for small terminals. */
  large?: boolean;
  tty: boolean;
  rl?: readline.Interface;
  out: (s: string) => void;
}

/** Persisted loop state so an interrupted session can resume (continuous loop #1).
 *  The `pack` is reloaded from `packPath`; the live `assessment` is transient and
 *  re-seeded from a fresh score on resume. */
interface SavedState {
  messages: ChatMessage[];
  state: AgentState;
  ctx: {
    findingsPath: string;
    documentsPath: string;
    packPath: string;
    client: string;
    assessedAt: string;
    riskTier?: RiskTier;
    documents_hash?: string;
  };
}

export async function runAssist(opts: AssistOptions): Promise<void> {
  const findingsPath = findingsPathForScan(opts.scanPath);
  const documentsPath = documentsPathFor(findingsPath);
  await mkdir(dirname(findingsPath), { recursive: true });

  // Deterministic path: scan → score → report, no model. No resume in dry runs.
  if (!opts.localModel) {
    const { file } = await runScan({
      scanPath: opts.scanPath,
      startedAt: opts.assessedAt,
      repoLabel: opts.client,
      includeContext: true,
      outFile: findingsPath,
      onProgress: createScanReporter({ tty: opts.tty }),
    });
    opts.out(findingsSummary(file));
    opts.out("");
    const { assessment, teaser } = await scoreWith(opts, findingsPath, documentsPath);
    opts.out(teaser);
    const { htmlPath } = await runReport({
      findingsPath,
      ...(opts.packPath !== undefined && { packPath: opts.packPath }),
      ...(opts.riskTier !== undefined && { riskTier: opts.riskTier }),
      client: opts.client,
      assessedAt: opts.assessedAt,
      format: "html",
    });
    if (htmlPath) opts.out(`report: ${htmlPath}`);
    opts.out(
      "\nThis was a dry run. Re-run with `--local-model <alias>` for conversational assistance " +
        "(clarify findings, confirm documents, draft the missing ones).",
    );
    opts.out(`\nNext: ${suggestNextStep(detectProjectState(opts.scanPath))}`);
    return;
  }

  const resumePath = join(opts.scanPath, ".complyloop", "assist-state.json");
  const state: AgentState = { finished: false };
  const tools = buildTools();
  let ctx: AgentContext;
  let messages: ChatMessage[];
  // Eval gate (#2): stop when the readiness score stops improving across steps.
  let lastScore: number | null = null;
  let stall = 0;

  const resuming = opts.resume === true && existsSync(resumePath);
  if (resuming) {
    const saved = JSON.parse(await readFile(resumePath, "utf-8")) as SavedState;
    if (saved.ctx.documents_hash !== undefined && existsSync(saved.ctx.documentsPath)) {
      const currentHash = hashText(await readFile(saved.ctx.documentsPath, "utf-8"));
      if (currentHash !== saved.ctx.documents_hash)
        throw new Error(
          "assist checkpoint is stale: documents.json changed since the last turn; rerun without --resume to rescan safely",
        );
    }
    const pack = FrameworkPack.parse(JSON.parse(await readFile(saved.ctx.packPath, "utf-8")));
    ctx = {
      findingsPath: saved.ctx.findingsPath,
      documentsPath: saved.ctx.documentsPath,
      pack,
      packPath: saved.ctx.packPath,
      client: saved.ctx.client,
      assessedAt: saved.ctx.assessedAt,
      ...(saved.ctx.riskTier !== undefined && { riskTier: saved.ctx.riskTier }),
    };
    state.finished = saved.state.finished;
    if (saved.state.lastSummary !== undefined) state.lastSummary = saved.state.lastSummary;
    messages = saved.messages;
    // Re-seed the live assessment so the eval gate has a baseline to measure against.
    const { assessment } = await runScore({
      findingsPath: ctx.findingsPath,
      ...(ctx.packPath !== DEFAULT_PACK_PATH && { packPath: ctx.packPath }),
      ...(ctx.riskTier !== undefined && { riskTier: ctx.riskTier }),
      client: ctx.client,
      assessedAt: ctx.assessedAt,
      documentsPath: ctx.documentsPath,
    });
    ctx.assessment = assessment;
    lastScore = assessment.score;
    opts.out("(Resuming previous assist session.)\n");
  } else {
    const { file } = await runScan({
      scanPath: opts.scanPath,
      startedAt: opts.assessedAt,
      repoLabel: opts.client,
      includeContext: true,
      outFile: findingsPath,
      onProgress: createScanReporter({ tty: opts.tty }),
    });
    opts.out(findingsSummary(file));
    opts.out("");
    const packPath = opts.packPath ?? DEFAULT_PACK_PATH;
    const pack = FrameworkPack.parse(JSON.parse(await readFile(packPath, "utf-8")));
    const questions = artifactQuestions(
      [
        {
          controls: pack.controls.map((c) => ({
            id: c.id,
            weight: c.weight,
            satisfied_by: { artifact_types: c.satisfied_by.artifact_types },
          })),
        },
      ],
      (file.discovered?.documents ?? []).map((d) => ({ artifact_type: d.artifact_type, path: d.path })),
    );
    ctx = {
      findingsPath,
      documentsPath,
      pack,
      packPath,
      client: opts.client,
      assessedAt: opts.assessedAt,
      riskTier: opts.riskTier,
    };
    messages = [
      { role: "system", content: systemPrompt(opts.autonomous) },
      {
        role: "user",
        content:
          `Here is the client's current state.\n\n` +
          `## Scan summary\n${findingsSummary(file)}\n\n` +
          `## Assessment\n${JSON.stringify(currentAssessment(ctx), null, 2)}\n\n` +
          `## Artifacts you can ask about\n${JSON.stringify(
            questions.map((q) => ({
              artifact: q.artifact,
              label: q.label,
              controls: q.controls,
              discovered: q.discovered,
            })),
            null,
            2,
          )}\n\n` +
          `Begin. Clarify ambiguous findings, confirm which documents the client holds, ` +
          `and when you have done what you can, call finish with a short summary.\n\n` +
          priorStateNarration(opts.scanPath),
      },
    ];
  }

  const executor = createExecutor(opts, ctx, state);
  const client: ChatClient =
    opts.chatClient ??
    createLocalChatClient({
      modelPath: (await resolveLocalModel(opts.localModel!)).path,
      state,
      callTool: executor.call,
    });
  // An injected client (tests, alternate backends) gets the same executor + state
  // the real node-llama-cpp client is built with, so both paths run the identical
  // tool contract. Without this the two paths diverge and only one is exercised.
  if (opts.chatClient && client.bindExecutor) {
    client.bindExecutor(executor.call, state);
  }

  // Persist an initial checkpoint so the session is resumable from the start.
  await persistState(resumePath, messages, state, ctx);

  const prior = detectProjectState(opts.scanPath);
  if (opts.large) opts.out("");
  opts.out(ai(`\n🤖 Welcome to ComplyLoop Assist — I'll guide you step by step toward AI-governance readiness.`));
  if (prior.scanned) {
    const docs = prior.documentCount > 0 ? ` and ${prior.documentCount} document(s) already recorded` : "";
    opts.out(ai(`I can see an existing scan (${prior.findingCount} findings)${docs} on disk, so I'll continue from there.`));
  } else {
    opts.out(ai(`First I'll scan your repository to see what you have.`));
  }
  opts.out(
    ai(`Tell me if you'd rather jump straight to drafting or reviewing the report — you don't have to start at step one.\n`),
  );
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const spinner = startSpinner("thinking…");
    const res = await client.chat({ messages, tools });
    spinner?.stop();
    if (res.finish) {
      await finalize(opts, ctx, documentsPath);
      opts.out("");
      await streamAI(res.finish.summary, opts);
      await clearState(resumePath);
      return;
    }
    if (state.finished) {
      await finalize(opts, ctx, documentsPath);
      await clearState(resumePath);
      return;
    }
    if (res.toolCall) {
      const result = await executor.call(res.toolCall);
      // Eval gate: any tool step that fails to move the score counts toward a
      // stall; a step that improves it resets the counter (continuous-loop #2).
      if (ctx.assessment?.score !== undefined) {
        if (lastScore === null || ctx.assessment.score > lastScore) {
          lastScore = ctx.assessment.score;
          stall = 0;
        } else if (ctx.assessment.score === lastScore) {
          stall++;
        }
      }
      messages.push({
        role: "assistant",
        content: `call ${res.toolCall.name}(${JSON.stringify(res.toolCall.arguments)})`,
      });
      messages.push({
        role: "tool",
        toolName: res.toolCall.name,
        toolCallId: res.toolCall.id,
        content: result,
      });
      // Stalled without progress → stop and leave the checkpoint for `--resume`.
      if (stall >= STALL_LIMIT) {
        opts.out(
          `\n(No score progress in ${STALL_LIMIT} steps — stopping. ` +
            `Re-run with \`--resume\` to continue.)`,
        );
        await finalize(opts, ctx, documentsPath);
        return;
      }
      await persistState(resumePath, messages, state, ctx);
      continue;
    }
    if (res.message) {
      await streamAI(res.message, opts);
      // The real (node-llama-cpp) client sets `state.finished` internally via the
      // `finish` tool but never returns `res.finish`, so this is the stop signal
      // on that path. Never ask the user a question once finished.
      if (state.finished) {
        await finalize(opts, ctx, documentsPath);
        await clearState(resumePath);
        return;
      }
      if (opts.autonomous || !opts.rl) {
        messages.push({ role: "assistant", content: res.message });
        await persistState(resumePath, messages, state, ctx);
        continue;
      }
      const reply = (await opts.rl.question(user("  › "))).trim();
      if (reply) opts.out(user(`  › ${reply}`));
      messages.push({ role: "assistant", content: res.message });
      messages.push({ role: "user", content: reply });
      await persistState(resumePath, messages, state, ctx);
    }
  }

  await finalize(opts, ctx, documentsPath);
  // Keep the checkpoint: the hard turn cap is a pause, not a finish, so the user
  // can resume with `--resume` rather than re-scanning from scratch.
  opts.out("\n(Reached the turn limit — stopping. Re-run with `--resume` to continue.)");
}

function hashText(text: string): string {
  return `sha256:${createHash("sha256").update(text).digest("hex")}`;
}

function findingsPathForScan(scanPath: string): string {
  return join(scanPath, ".complyloop", "findings.json");
}

async function persistState(
  path: string,
  messages: ChatMessage[],
  state: AgentState,
  ctx: AgentContext,
): Promise<void> {
  const data: SavedState = {
    messages,
    state,
    ctx: {
      findingsPath: ctx.findingsPath,
      documentsPath: ctx.documentsPath,
      packPath: ctx.packPath,
      client: ctx.client,
      assessedAt: ctx.assessedAt,
      ...(ctx.riskTier !== undefined && { riskTier: ctx.riskTier }),
      ...(existsSync(ctx.documentsPath) && {
        documents_hash: hashText(await readFile(ctx.documentsPath, "utf-8")),
      }),
    },
  };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data), "utf-8");
}

async function clearState(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // Already absent — nothing to clean up.
  }
}

interface AgentContext {
  findingsPath: string;
  documentsPath: string;
  pack: FrameworkPack;
  packPath: string;
  assessment?: import("@complyloop/shared").AssessmentResult | undefined;
  client: string;
  assessedAt: string;
  riskTier?: RiskTier | undefined;
}

async function scoreWith(
  opts: AssistOptions,
  findingsPath: string,
  documentsPath: string,
): Promise<{ assessment: import("@complyloop/shared").AssessmentResult; teaser: string }> {
  const { assessment, teaser } = await runScore({
    findingsPath,
    ...(opts.packPath !== undefined && { packPath: opts.packPath }),
    ...(opts.riskTier !== undefined && { riskTier: opts.riskTier }),
    client: opts.client,
    assessedAt: opts.assessedAt,
    ...(exists(documentsPath) && { documentsPath }),
  });
  return { assessment, teaser };
}

function exists(p: string): boolean {
  return existsSync(p);
}

function currentAssessment(ctx: AgentContext) {
  if (ctx.assessment) return ctx.assessment;
  return { note: "not yet scored with documents" };
}

/** A snapshot of what's already on disk, folded into the opening message so the
 *  model continues from where the user left off instead of replaying every step. */
function priorStateNarration(scanPath: string): string {
  const s = detectProjectState(scanPath);
  return [
    "## What is already on disk (do NOT redo these — continue from where the client is)",
    `- scanned: ${s.scanned ? `yes (${s.findingCount} findings)` : "no"}`,
    `- documents already confirmed held: ${s.documentCount}`,
    `- drafts already written: ${s.draftCount}`,
    `- readiness report generated: ${s.hasReport ? "yes" : "no"}`,
    "",
    "If the client has already completed some steps, skip them and pick up at the next gap. ",
    "If they ask to jump to a specific step (e.g. 'skip to drafting'), follow their lead.",
  ].join("\n");
}

/** Plain-language hint on who usually prepares each document, so the client can
 *  see at a glance which ones they can handle in-house vs. which may need legal
 *  or privacy sign-off. Clearly a hint, not legal advice. */
const WHO_PREPARES: Record<string, string> = {
  "impact-assessment": "Your team can self-declare this",
  "ai-governance-policy": "Drafted and approved internally",
  "testing-record": "Produced by your engineering team",
  "ai-disclosure-notice": "Published by your team",
  "ai-system-inventory": "Maintained by your team",
  "training-record": "Kept by your team",
  "human-oversight-procedure": "Defined by your team",
  "data-protection-record": "Often needs a DPIA / privacy sign-off",
  "incident-register": "Usually owned by security / ops",
};

interface DocRow {
  label: string;
  controls: number;
  purpose: string;
  who: string;
}

/** Render the required-documents table the user actually sees (not just the model). */
function renderDocTable(rows: DocRow[], tty: boolean): string {
  const lines: string[] = [];
  lines.push(tty ? bold("📋 Documents required for compliance") : "Documents required for compliance");
  lines.push(tty ? dim("  " + "─".repeat(64)) : "  " + "-".repeat(64));
  for (const r of rows) {
    const name = tty ? bold(highlight(r.label)) : r.label;
    const ctrl = `${r.controls} control${r.controls === 1 ? "" : "s"}`;
    lines.push(`  • ${name}  (${ctrl})`);
    if (r.purpose) lines.push(`      ${tty ? dim(r.purpose) : r.purpose}`);
    if (r.who) lines.push(`      ${tty ? question(`↳ ${r.who}`) : `↳ ${r.who}`}`);
  }
  lines.push("");
  lines.push(tty ? dim("  Tell me which of these you already have — list them, or say 'none' / 'unsure'.") : "  Tell me which of these you already have — list them, or say 'none' / 'unsure'.");
  return lines.join("\n");
}

/** node-llama-cpp treats tool `enum`s as hints, not guarantees — a model can
 *  still emit an out-of-vocabulary artifact. Reject it in code before it can
 *  reach the persisted DocumentsFile, rather than trusting the schema hint. */
function asArtifactType(raw: unknown): ArtifactType | undefined {
  const s = String(raw);
  return (ARTIFACT_TYPES as readonly string[]).includes(s) ? (s as ArtifactType) : undefined;
}

function systemPrompt(autonomous: boolean): string {
  const mode = autonomous
    ? "AUTONOMOUS: prefer using tools to gather evidence from the repo and the documents file. " +
      "Only call ask_user for genuinely low-confidence items you cannot resolve from context."
    : "INTERACTIVE: walk the client through it in plain language. Confirm which documents they hold " +
      "with short questions. Use ask_user whenever you need an answer from them.";
  return (
    `You are ComplyLoop's local AI-governance assistant. You run entirely on the client's machine. ` +
    `Speak like a helpful colleague, not a compliance officer. Short sentences. No jargon ` +
    `(say "readiness score", not "assessment"; say "documents you hold", not "declared artifacts").\n\n` +
    `Your job, one step at a time:\n` +
    `  1. Clarify anything unclear from the scan.\n` +
    `  2. Find out which governance documents the client already has (record_document).\n` +
    `  3. Draft the ones they are missing (draft_document).\n` +
    `After any change, the score updates — call recompute to see it.\n\n` +
    `${mode}\n\n` +
    `OPENING: greet briefly, say the current state in one line (score / zone / documents on disk), ` +
    `then propose the first step.\n\n` +
    `CONFIRMING DOCUMENTS — keep it simple:\n` +
    `  - Call list_artifacts first. It prints a table of every required document, what each is for, ` +
    `and who usually prepares it. Show that table to the client.\n` +
    `  - Then ask ONE easy question, e.g. "Which of these do you already have? List them, or say ` +
    `'none' or 'unsure'." Do NOT list every document and ask yes/no for each — that is overwhelming.\n` +
    `  - Put the actual question to the user through ask_user so it is shown clearly as a question.\n` +
    `  - Keep your own commentary as short statements; let ask_user carry the question.\n\n` +
    `After each tool call: say what you did in one plain sentence, then show the score, zone, and ` +
    `how many documents are still missing (call get_assessment or recompute — never guess). In ` +
    `INTERACTIVE mode, then stop and let the client reply or redirect.\n\n` +
    `DYNAMIC, NOT A SCRIPT. If the client has already done steps, skip them. If they say "skip to ` +
    `drafting" or "just build the report", follow their lead.\n\n` +
    `When you are done, call finish({summary}) with the final score and what is still missing.\n\n` +
    `Rules:\n` +
    `- Never say a document is "satisfied". record_document only records held / not-held.\n` +
    `- Use the tools; base every claim on the scan and the tool results. Do not invent findings or scores.`
  );
}

function buildTools(): Tool[] {
  return [
    {
      name: "list_artifacts",
      description: "List the artifact types this framework asks about, the controls each covers, and any files the scan already discovered.",
      parameters: { type: "object", properties: {} },
    },
    {
      name: "record_document",
      description: "Record that the client holds (or does not hold) a governance document. holds=true resolves the cluster to partial (unverified); holds=false marks it open. Never satisfied.",
      parameters: {
        type: "object",
        properties: {
          artifact: { type: "string", enum: [...ARTIFACT_TYPES] },
          holds: { type: "boolean" },
          source: { type: "string" },
        },
        required: ["artifact", "holds"],
      },
    },
    {
      name: "recompute",
      description: "Re-run the score with the current documents file and return the score, zone and gap plan.",
      parameters: { type: "object", properties: {} },
    },
    {
      name: "get_assessment",
      description: "Return the current assessment (score, zone, gap plan) without recomputing.",
      parameters: { type: "object", properties: {} },
    },
    {
      name: "draft_document",
      description: "Draft a missing governance document from its rubric outline and required inputs. Writes a DRAFT file (human review required) and returns its path.",
      parameters: {
        type: "object",
        properties: { artifact: { type: "string", enum: [...ARTIFACT_TYPES] } },
        required: ["artifact"],
      },
    },
    {
      name: "ask_user",
      description: "Ask the client a question and return their typed answer. Use for clarifications and confirmations.",
      parameters: {
        type: "object",
        properties: {
          question: { type: "string" },
          options: { type: "array", items: { type: "string" } },
        },
        required: ["question"],
      },
    },
    {
      name: "finish",
      description: "End the session with a short summary of the score and remaining gaps.",
      parameters: {
        type: "object",
        properties: { summary: { type: "string" } },
        required: ["summary"],
      },
    },
  ];
}

interface Executor {
  call: (call: ToolCall) => Promise<string>;
  state: AgentState;
}

function createExecutor(opts: AssistOptions, ctx: AgentContext, state: AgentState): Executor {
  // A short, human-readable progress line for every tool step. Printed here —
  // inside the executor — so it shows in BOTH the scripted test path and the
  // real node-llama-cpp path (which runs tools internally through this same call).
  const say = (s: string) => opts.out(tool(`  · ${s}`));

  async function recordDocument(artifact: string, holds: boolean, source?: string): Promise<string> {
    const at = asArtifactType(artifact);
    if (!at) return JSON.stringify({ ok: false, error: `unknown artifact: ${artifact}` });
    const existing =
      (await loadDocumentsIfPresent(ctx.documentsPath)) ??
      {
        client: ctx.client,
        assessed_at: ctx.assessedAt,
        documents: {},
      };
    const entry: { state: ControlState; provenance: "declared"; evidence: [] } = {
      state: holds ? "partial" : "open",
      provenance: "declared",
      evidence: [],
    };
    existing.documents[at] = entry;
    await saveDocuments(ctx.documentsPath, existing);
    const { assessment } = await runScore({
      findingsPath: ctx.findingsPath,
      ...(ctx.packPath !== DEFAULT_PACK_PATH && { packPath: ctx.packPath }),
      ...(ctx.riskTier !== undefined && { riskTier: ctx.riskTier }),
      client: ctx.client,
      assessedAt: ctx.assessedAt,
      documentsPath: ctx.documentsPath,
    });
    ctx.assessment = assessment;
    say(`📝 Recorded ${at} → ${entry.state} (score ${assessment.score}/100, ${assessment.zone})`);
    return JSON.stringify({
      ok: true,
      artifact: at,
      state: entry.state,
      score: assessment.score,
      zone: assessment.zone,
      gap_count: assessment.gap_plan.length,
    });
  }

  async function recompute(): Promise<string> {
    const { assessment } = await runScore({
      findingsPath: ctx.findingsPath,
      ...(ctx.packPath !== DEFAULT_PACK_PATH && { packPath: ctx.packPath }),
      ...(ctx.riskTier !== undefined && { riskTier: ctx.riskTier }),
      client: ctx.client,
      assessedAt: ctx.assessedAt,
      documentsPath: ctx.documentsPath,
    });
    ctx.assessment = assessment;
    say(`🔢 Re-scored: ${assessment.score}/100 · ${assessment.zone} · ${assessment.gap_plan.length} gaps`);
    return JSON.stringify({
      score: assessment.score,
      zone: assessment.zone,
      gaps: assessment.gap_plan.map((g) => ({ control: g.control, points: g.points, type: g.remediation_type })),
    });
  }

  async function draft(artifact: string): Promise<string> {
    const at = asArtifactType(artifact);
    if (!at) return JSON.stringify({ ok: false, error: `unknown artifact: ${artifact}` });
    const rubric = await loadRubric(at);
    const text = renderDraft(rubric);
    const dir = join(dirname(ctx.documentsPath), "drafts");
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${at}.md`);
    await writeFile(path, text, "utf-8");
    say(`📄 Drafted ${at} → ${path}`);
    return JSON.stringify({ ok: true, artifact: at, path, status: rubric.status });
  }

  async function askUser(questionText: string, options?: string[]): Promise<string> {
    if (!opts.rl) return "no interactive input available";
    const q = options && options.length > 0 ? `${questionText}  (${options.join(" / ")})` : questionText;
    // Render the question in its own color so it reads as a question, not as the
    // agent's purple commentary — this is the key visible split the user asked for.
    opts.out(question(`\n  ❓ ${q}\n`));
    const reply = (await opts.rl.question(user("  › "))).trim();
    return reply;
  }

  const call = async (call: ToolCall): Promise<string> => {
    switch (call.name) {
      case "list_artifacts": {
        const pack = ctx.pack;
        const questions = artifactQuestions([
          {
            controls: pack.controls.map((c) => ({
              id: c.id,
              weight: c.weight,
              satisfied_by: { artifact_types: c.satisfied_by.artifact_types },
            })),
          },
        ]);
        const rows: DocRow[] = await Promise.all(
          questions.map(async (q) => {
            let purpose = "";
            try {
              purpose = (await loadRubric(q.artifact)).purpose_en;
            } catch {
              purpose = "";
            }
            return {
              label: q.label,
              controls: q.controls.length,
              purpose,
              who: WHO_PREPARES[q.artifact] ?? "",
            };
          }),
        );
        say(`📚 Listed ${questions.length} required documents`);
        opts.out(renderDocTable(rows, opts.tty));
        return JSON.stringify(rows.map((r) => ({ label: r.label, controls: r.controls })));
      }
      case "record_document":
        return recordDocument(
          String(call.arguments.artifact),
          call.arguments.holds === true || call.arguments.holds === "true",
          call.arguments.source !== undefined ? String(call.arguments.source) : undefined,
        );
      case "recompute":
        return recompute();
      case "get_assessment": {
        const a = ctx.assessment;
        say(a ? `📊 Current: ${a.score}/100 · ${a.zone} · ${a.gap_plan.length} gaps` : "No score yet — record or recompute first");
        return JSON.stringify(ctx.assessment ?? { note: "not yet scored with documents" });
      }
      case "draft_document":
        return draft(String(call.arguments.artifact));
      case "ask_user":
        return askUser(String(call.arguments.question), call.arguments.options as string[] | undefined);
      case "finish":
        say("🏁 Finishing session");
        state.finished = true;
        state.lastSummary = call.arguments.summary !== undefined ? String(call.arguments.summary) : "done";
        return "done";
      default:
        return `unknown tool: ${call.name}`;
    }
  };

  return { call, state };
}

function renderDraft(rubric: Awaited<ReturnType<typeof loadRubric>>): string {
  const lines: string[] = [];
  lines.push(`# DRAFT — ${rubric.title_en}`);
  lines.push("");
  lines.push("> DRAFT GENERATED BY COMPLYLOOP ASSIST. Not reviewed by a human; not evidence of compliance.");
  lines.push(`> Artifact type: ${rubric.artifact_type} · rubric ${rubric.rubric_version} (status: ${rubric.status}).`);
  lines.push("");
  lines.push("## Purpose");
  lines.push(rubric.purpose_en);
  lines.push("");
  for (const section of rubric.outline) {
    lines.push(`## ${section}`);
    lines.push("_TODO: complete this section against the rubric criteria below._");
    lines.push("");
  }
  lines.push("## Rubric criteria");
  for (const c of rubric.criteria) {
    lines.push(`- **${c.id}** (weight ${c.weight}${c.required ? ", required" : ""}): ${c.requirement_en}`);
    lines.push(`  - controls: ${c.control_refs.join(", ")}`);
  }
  lines.push("");
  lines.push("## Required inputs");
  lines.push(
    rubric.required_inputs.length > 0 ? rubric.required_inputs.map((i) => `- ${i}`).join("\n") : "(none declared)",
  );
  return lines.join("\n");
}

async function finalize(opts: AssistOptions, ctx: AgentContext, documentsPath: string): Promise<void> {
  const { assessment } = await runScore({
    findingsPath: ctx.findingsPath,
    ...(opts.packPath !== undefined && { packPath: opts.packPath }),
    ...(opts.riskTier !== undefined && { riskTier: opts.riskTier }),
    client: opts.client,
    assessedAt: opts.assessedAt,
    ...(exists(documentsPath) && { documentsPath }),
  });
  ctx.assessment = assessment;
  if (opts.tty) opts.out(renderScorecard(assessment, ctx.pack));
  else opts.out(`Score ${assessment.score}/100 ${assessment.zone.toUpperCase()} · ${assessment.gap_plan.length} gaps`);
  const { htmlPath } = await runReport({
    findingsPath: ctx.findingsPath,
    ...(opts.packPath !== undefined && { packPath: opts.packPath }),
    ...(opts.riskTier !== undefined && { riskTier: opts.riskTier }),
    client: opts.client,
    assessedAt: opts.assessedAt,
    ...(exists(documentsPath) && { documentsPath }),
    format: "html",
  });
  if (htmlPath) opts.out(`report: ${htmlPath}`);
}
