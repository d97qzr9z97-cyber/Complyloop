import type { Detector, RawFinding } from "../types.js";
import { clipContext, fileByPath, windowAround } from "../lib.js";

const WINDOW_RADIUS = 15;

/** Conservative identifier list — precision over recall (PLAN.md 1.2).
 * Deliberately excludes bare "name"/"address" (too noisy). */
const PII_TOKENS =
  /\b(nationalId|national_id|nationalID|ssn|social_security|passport(Number|_number)?|iban|emiratesId|emirates_id|iqama|dateOfBirth|date_of_birth|\bdob\b|creditCard|credit_card|phoneNumber|phone_number)\b/;

const PROMPT_INDICATORS = /\b(prompt|messages|content\s*:|completion|input_text|user_message)\b/i;

/** PII-shaped identifiers appearing near prompt construction at a model call site. */
export const piiInPrompt: Detector = {
  id: "pii-in-prompt",
  run(ctx): RawFinding[] {
    const perFile = new Map<string, { line: number; context: string; tokens: Set<string> }>();
    for (const site of ctx.callSites) {
      const file = fileByPath(ctx.files, site.path);
      if (!file) continue;
      const window = windowAround(file, site.line, WINDOW_RADIUS);
      if (!PROMPT_INDICATORS.test(window)) continue;
      const matches = window.match(new RegExp(PII_TOKENS, "g"));
      if (!matches) continue;
      const entry = perFile.get(site.path) ?? {
        line: site.line,
        context: clipContext(matches.join(", ")),
        tokens: new Set<string>(),
      };
      matches.forEach((m) => entry.tokens.add(m));
      perFile.set(site.path, entry);
    }
    return [...perFile.entries()].map(([path, e]) => ({
      detector: "pii-in-prompt",
      severity: "high",
      locations: [{ path, line: e.line }],
      count: e.tokens.size,
      context: e.context,
      data: { identifiers: [...e.tokens].sort() },
    }));
  },
};
