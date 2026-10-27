import type { AiCallSite, ScanContext } from "./types.js";

/** Call-site classification (PLAN §5 1.2, precision-first).
 *
 * Two axes decide whether a governance detector (oversight, kill-switch,
 * logging) should anchor on a call site:
 *
 *  - kind: an INFERENCE call runs a model (chat/completions, messages,
 *    embeddings, :generateContent, …). A METADATA call hits the control plane
 *    — a model-catalog GET (`/v1/models`), a job-status or content-retrieval
 *    poll (`/videos/{id}/content`). A metadata GET is not "the model deciding",
 *    so demanding a human checkpoint or a kill switch around it is a false
 *    positive (observed on a real repo: `GET /v1/models` flagged as an
 *    un-overseen automated decision).
 *
 *  - context: a PROD call is in the shipped system. A DEV call lives in a
 *    benchmark/eval/test/example script. Requiring a human-in-the-loop inside
 *    an automated model benchmark is a category error.
 *
 * Governance detectors run only on production inference sites. Repo-level
 * detectors (no-eval-tests, missing-disclosure) still see every AI file, so
 * dev/metadata usage never becomes invisible in the system inventory. */

/** Model INFERENCE routes — a model actually runs. Checked before METADATA so
 * Gemini's `/models/{m}:generateContent` classifies as inference, not catalog. */
const INFERENCE_PATH =
  /\/(?:v1\/)?(?:chat\/completions|completions|messages|embeddings|images\/generations|audio\/(?:transcriptions|speech)|responses|predictions|rerank|moderations)\b|:(?:stream)?[Gg]enerateContent\b/;

/** Control-plane / retrieval routes — catalog listing, status, content polling.
 * The negative lookahead lets an inference route that happens to live under
 * `/models/...` fall through to the inference test above. */
const METADATA_PATH =
  /\/(?:v1\/)?(?:models|files|batches|fine_tuning|assistants|credits|usage|account|keys)\b|\/(?:videos|images|audio|jobs|generations|predictions|batches|files)\/[^\s"'`]+\/(?:content|status|result|download|cancel)\b/;

/** Non-production locations: benchmark/eval/test/example/demo trees. */
const DEV_PATH =
  /(?:^|\/)(?:scripts?|tests?|__tests__|__mocks__|spec|specs|e2e|evals?|benchmarks?|bench|examples?|samples?|fixtures?|mocks?|stories|\.storybook|demos?|playground)\//i;

/** True when the call site invokes a model (vs. a metadata/control-plane call).
 * Unknown AI endpoints default to inference — the governance-relevant side, so
 * an unrecognized shape is flagged rather than silently excused. */
export function isInferenceCall(site: AiCallSite): boolean {
  const text = site.matchedText;
  if (INFERENCE_PATH.test(text)) return true;
  if (METADATA_PATH.test(text)) return false;
  return true;
}

/** True when a repo path is production code (not a dev/test/bench tree). */
export function isProductionPath(path: string): boolean {
  return !DEV_PATH.test(path);
}

/** True when the call site is in production code (not a dev/test/bench tree). */
export function isProductionSite(site: AiCallSite): boolean {
  return isProductionPath(site.path);
}

/** Production inference call sites — the only ones the oversight, kill-switch,
 * and logging detectors anchor on. */
export function governedCallSites(ctx: ScanContext): AiCallSite[] {
  return ctx.callSites.filter((s) => isProductionSite(s) && isInferenceCall(s));
}
