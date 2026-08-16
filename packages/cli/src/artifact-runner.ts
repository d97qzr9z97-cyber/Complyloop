import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type * as readline from "node:readline/promises";
import { DocumentsFile } from "@complyloop/shared";
import {
  QUIT_ARTIFACTS,
  runArtifacts,
  type ArtifactPrompt,
  type ArtifactQuestion,
  type RunArtifactsResult,
} from "@complyloop/intake";
import { bold, color, dim, stripAnsi } from "./ui/theme.js";

/** The terminal side of the artifact questionnaire.
 *
 * `packages/intake/src/artifacts.ts` owns the walk and stays pure; this owns
 * readline, the on-disk documents file, and how a question looks.
 *
 * One documents file per project, NOT per framework: an impact assessment is
 * the same document whether SDAIA or PDPL is asking for it, so answering once
 * must count for both. That is the opposite of the intake answers file, which
 * is per-framework precisely because the question sets differ. */

export function documentsPathFor(findingsPath: string): string {
  return join(dirname(findingsPath), "documents.json");
}

export async function loadDocumentsIfPresent(path: string): Promise<DocumentsFile | undefined> {
  if (!existsSync(path)) return undefined;
  try {
    return DocumentsFile.parse(JSON.parse(await readFile(path, "utf-8")));
  } catch {
    // A corrupt or hand-edited file must not abort the run — treat it as
    // absent and let the client re-answer rather than crash mid-flow.
    return undefined;
  }
}

export async function saveDocuments(path: string, documents: DocumentsFile): Promise<void> {
  // Validate before write: `documents` is the persisted evidence file, and the
  // assistant can route arbitrary artifact strings here. `DocumentsFile` rejects
  // out-of-vocabulary artifact keys and malformed entries, so a bad tool call
  // fails loudly instead of corrupting on-disk evidence.
  const validated = DocumentsFile.parse(documents);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(validated, null, 2)}\n`, "utf-8");
}

export function formatArtifactPrompt(p: ArtifactPrompt, colored: boolean): string {
  const paint = (fn: (s: string) => string, s: string) => (colored ? fn(s) : s);
  const lines: string[] = [];
  const q = p.question;

  lines.push("");
  lines.push(
    `${paint(dim, `[${p.index}/${p.total}]`)} ${paint(dim, `covers ${q.controls.length} control${q.controls.length === 1 ? "" : "s"}`)}`,
  );
  lines.push(paint(bold, `Do you have an ${q.label.toLowerCase()}?`));
  lines.push(paint(dim, wrap(q.description, 76)));

  // A discovered file is offered for confirmation, never taken as the answer:
  // the tool has not read it, and a promising filename is not evidence (§9).
  for (const path of q.discovered)
    lines.push(paint(color.cyan, `  found in your repo: ${path}`));

  for (const c of p.choices) {
    const isCurrent = p.existing !== undefined && p.existing === c.state;
    const mark = isCurrent ? paint(color.green, "●") : " ";
    lines.push(`  ${mark} ${paint(color.cyan, c.key)}. ${c.label}`);
  }

  const hint =
    p.existing !== undefined
      ? "Enter to keep · number to change · q to stop"
      : "number to answer · Enter to skip · q to stop";
  lines.push(paint(dim, `  ${hint}`));

  const out = lines.join("\n");
  return colored ? out : stripAnsi(out);
}

function wrap(s: string, width: number): string {
  const words = s.split(/\s+/);
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    if (line.length + w.length + 1 > width) {
      out.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) out.push(line);
  return out.join("\n  ");
}

export interface InteractiveArtifactsOptions {
  questions: ArtifactQuestion[];
  documentsPath: string;
  client: string;
  assessedAt: string;
  rl: readline.Interface;
  tty: boolean;
  skipAnswered?: boolean;
  out: (s: string) => void;
}

export interface InteractiveArtifactsResult extends RunArtifactsResult {
  documentsPath: string;
  total: number;
}

export async function runInteractiveArtifacts(
  opts: InteractiveArtifactsOptions,
): Promise<InteractiveArtifactsResult> {
  const existing = await loadDocumentsIfPresent(opts.documentsPath);

  const result = await runArtifacts({
    questions: opts.questions,
    client: opts.client,
    assessedAt: opts.assessedAt,
    ...(existing !== undefined && { existing }),
    ...(opts.skipAnswered !== undefined && { skipAnswered: opts.skipAnswered }),
    ask: async (p) => {
      opts.out(formatArtifactPrompt(p, opts.tty));
      const raw = (await opts.rl.question("  > ")).trim();
      const lower = raw.toLowerCase();
      if (lower === "q" || lower === "quit") return QUIT_ARTIFACTS;
      if (lower === "s" || lower === "skip") return undefined;
      return raw;
    },
  });

  // Save whatever was answered, including on an early quit.
  await saveDocuments(opts.documentsPath, result.documents);

  return { ...result, documentsPath: opts.documentsPath, total: opts.questions.length };
}
