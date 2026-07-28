import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type * as readline from "node:readline/promises";
import {
  AnswersFile,
  IntakeDefinition,
  QUIT,
  intakeProgress,
  runIntake,
  type IntakePrompt,
  type RunIntakeResult,
} from "@complyloop/intake";
import { bold, color, dim, stripAnsi } from "./ui/theme.js";

/** The terminal side of the intake conversation.
 *
 * `packages/intake` owns the walk and stays pure; this owns readline, the
 * on-disk answers file, and how a question looks. Determinism is preserved by
 * passing `answeredAt` in — nothing here calls the clock except the caller-
 * supplied timestamp.
 *
 * Answers live beside the findings file so a project carries its own state:
 *   .complyloop/intake-answers-<framework>.json
 * Per-framework because SDAIA and PDPL have different question sets, and one
 * file would silently resolve one framework's answers against the other's
 * definition (a bug already fixed once in `loadIntake`). */

export function answersPathFor(findingsPath: string, framework: string): string {
  return join(dirname(findingsPath), `intake-answers-${framework}.json`);
}

export async function loadAnswersIfPresent(path: string): Promise<AnswersFile | undefined> {
  if (!existsSync(path)) return undefined;
  try {
    return AnswersFile.parse(JSON.parse(await readFile(path, "utf-8")));
  } catch {
    // A corrupt or hand-edited answers file must not abort the run — treat it
    // as absent and let the client re-answer rather than crash mid-flow.
    return undefined;
  }
}

export async function saveAnswers(path: string, answers: AnswersFile): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(answers, null, 2)}\n`, "utf-8");
}

/** Render one question. Deliberately plain: `src/ui/*` is the reserved visual
 *  surface, and this is a prompt, not a dashboard. */
export function formatPrompt(p: IntakePrompt, colored: boolean): string {
  const paint = (fn: (s: string) => string, s: string) => (colored ? fn(s) : s);
  const lines: string[] = [];

  lines.push("");
  lines.push(
    `${paint(dim, `[${p.index}/${p.total}]`)} ${paint(dim, p.section)}`,
  );
  lines.push(paint(bold, wrap(p.question.text_en, 76)));
  if (p.question.help_en) lines.push(paint(dim, wrap(p.question.help_en, 76)));

  for (const c of p.choices) {
    const isCurrent = p.existing !== undefined && String(p.existing) === String(c.value);
    const mark = isCurrent ? paint(color.green, "●") : " ";
    lines.push(`  ${mark} ${paint(color.cyan, c.key)}. ${c.label}`);
  }

  // Don't advertise a distinction that does not exist: with an answer already
  // on file, "skip" and "keep" are the same action.
  const hint =
    p.existing !== undefined
      ? `Enter to keep · number to change · q to stop`
      : `number to answer · Enter to skip · q to stop`;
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

export interface InteractiveIntakeOptions {
  definitionPath: string;
  answersPath: string;
  client: string;
  answeredAt: string;
  rl: readline.Interface;
  tty: boolean;
  /** only ask what has no answer yet */
  skipAnswered?: boolean;
  /** detector id → did it fire, from the scan just run. Drives the adaptive
   *  skip of questions the scan has already answered against the client. */
  findings?: Record<string, boolean> | undefined;
  out: (s: string) => void;
}

export interface InteractiveIntakeResult extends RunIntakeResult {
  answersPath: string;
  total: number;
}

export async function runInteractiveIntake(
  opts: InteractiveIntakeOptions,
): Promise<InteractiveIntakeResult> {
  const definition = IntakeDefinition.parse(
    JSON.parse(await readFile(opts.definitionPath, "utf-8")),
  );
  const existing = await loadAnswersIfPresent(opts.answersPath);
  const { total } = intakeProgress(definition, existing, opts.findings);

  const result = await runIntake({
    definition,
    client: opts.client,
    answeredAt: opts.answeredAt,
    ...(existing !== undefined && { existing }),
    ...(opts.skipAnswered !== undefined && { skipAnswered: opts.skipAnswered }),
    ...(opts.findings !== undefined && { findings: opts.findings }),
    ask: async (p) => {
      opts.out(formatPrompt(p, opts.tty));
      const raw = (await opts.rl.question("  > ")).trim();
      const lower = raw.toLowerCase();
      if (lower === "q" || lower === "quit") return QUIT;
      // "s" is an explicit skip; it reads better than a bare Enter when the
      // question already has an answer you do NOT want to keep.
      if (lower === "s" || lower === "skip") return undefined;
      return raw;
    },
  });

  // Save whatever was answered, including on an early quit — a client who
  // stops at question 20 of 58 must not lose those 20.
  await saveAnswers(opts.answersPath, result.answers);

  return { ...result, answersPath: opts.answersPath, total };
}
