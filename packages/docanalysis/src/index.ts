/** `@complyloop/docanalysis` — PLAN §6 2.1, document adequacy.
 *
 * Turns "the client says they have a policy" into "we read it, and here is
 * which criteria it meets, quoted". That is what converts the self-declared
 * score into a verified one.
 *
 * Three rules this package exists to keep:
 *  - A discovered or declared document is a QUESTION, never a satisfied
 *    control. Only reading it can lift anything.
 *  - Its verdict is written to the DOCUMENT channel — the same channel the
 *    declaration used (§0.3.7) — because scoring takes the worst state across
 *    channels and a verdict anywhere else could never lift the claim.
 *  - Zero network by default. The built-in judge is lexical and local; the
 *    model path is a caller-supplied function, so with nothing wired there is
 *    nothing to call. Nothing but the document the client pointed at is ever
 *    passed to it — never source, never findings (§1.3). */

export * from "./rubric.js";
export * from "./extract.js";
export * from "./classify.js";
export * from "./chunk.js";
export * from "./judge.js";
export * from "./eval.js";
export * from "./analyze.js";
