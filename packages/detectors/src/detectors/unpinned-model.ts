import type { Detector, RawFinding } from "../types.js";
import { clipContext } from "../lib.js";

/** `model: "..."` / model="..." assignments in source. */
const MODEL_ASSIGNMENT = /\bmodel\s*[:=]\s*["'`]([a-zA-Z0-9._@/-]+)["'`]/g;

/** A model id counts as pinned if it carries a date or explicit version suffix,
 * e.g. gpt-4o-2024-08-06, claude-3-5-sonnet-20241022, mymodel@v3, llama-3.1-70b. */
const PINNED_SUFFIX = /(\d{4}-\d{2}-\d{2}|-\d{8}|@[\w.]+|:\d+(\.\d+)*)$/;

/** Only ids that look like hosted-model families are judged — arbitrary local
 * strings (e.g. "model: 'linear'") are ignored for precision. */
const KNOWN_FAMILY =
  /^(gpt-|o[0-9]|chatgpt|claude|gemini|command|mistral|mixtral|llama|deepseek|grok|titan|nova)/i;

export const unpinnedModel: Detector = {
  id: "unpinned-model",
  run(ctx): RawFinding[] {
    const perFile = new Map<string, { line: number; id: string }[]>();
    for (const file of ctx.files) {
      const lines = file.content.split("\n");
      lines.forEach((text, i) => {
        for (const m of text.matchAll(MODEL_ASSIGNMENT)) {
          const id = m[1]!;
          if (!KNOWN_FAMILY.test(id)) continue;
          if (PINNED_SUFFIX.test(id)) continue;
          const list = perFile.get(file.path) ?? [];
          list.push({ line: i + 1, id });
          perFile.set(file.path, list);
        }
      });
    }
    return [...perFile.entries()].map(([path, hits]) => ({
      detector: "unpinned-model",
      severity: "medium",
      locations: hits.map((h) => ({ path, line: h.line })),
      count: hits.length,
      context: clipContext(hits.map((h) => h.id).join(", ")),
      data: { models: hits.map((h) => h.id) },
    }));
  },
};
