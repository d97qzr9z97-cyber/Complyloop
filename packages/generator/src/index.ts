/** `@complyloop/generator` — PLAN §6 2.2, the evidence generator.
 *
 * Deterministic template drafting (`generate.ts`) plus the model-driven revise
 * loop (`revise.ts`), which is provider-agnostic: the caller supplies a model
 * client from `@complyloop/inference` or its own. With no client, the template
 * is the artifact. */
export * from "./generate.js";
export * from "./revise.js";
