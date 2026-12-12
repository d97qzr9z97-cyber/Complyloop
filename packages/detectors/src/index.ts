import type { Detector, RawFinding, ScanContext } from "./types.js";
import { unloggedModelCall } from "./detectors/unlogged-model-call.js";
import { piiInPrompt } from "./detectors/pii-in-prompt.js";
import { unpinnedModel } from "./detectors/unpinned-model.js";
import { noEvalTests } from "./detectors/no-eval-tests.js";
import { noHumanCheckpoint } from "./detectors/no-human-checkpoint.js";
import { dataResidencySignal } from "./detectors/data-residency-signal.js";
import { missingDisclosure } from "./detectors/missing-disclosure.js";
import { noKillSwitch } from "./detectors/no-kill-switch.js";

/** All eight PLAN §5 1.2 detectors. Ids are stable across versions (§8.6). */
export const DETECTORS: readonly Detector[] = [
  unloggedModelCall,
  piiInPrompt,
  unpinnedModel,
  noEvalTests,
  noHumanCheckpoint,
  dataResidencySignal,
  missingDisclosure,
  noKillSwitch,
];

export function runDetectors(
  ctx: ScanContext,
  detectors = DETECTORS,
  /** Optional per-detector callback. UX-agnostic: the CLI uses it to render a
   *  progress bar per detector pass; tests use it to assert order. Called
   *  once per detector with the count of findings it produced. */
  onDetector?: (detector: Detector, fired: number) => void,
): RawFinding[] {
  const out: RawFinding[] = [];
  for (const d of detectors) {
    const r = d.run(ctx);
    onDetector?.(d, r.length);
    out.push(...r);
  }
  return out;
}

export * from "./types.js";
export * from "./discover.js";
export * from "./discover-personal-data.js";
export * from "./discover-documents.js";
export * from "./discover-endpoints.js";
export * from "./classify.js";
export {
  unloggedModelCall,
  piiInPrompt,
  unpinnedModel,
  noEvalTests,
  noHumanCheckpoint,
  dataResidencySignal,
  missingDisclosure,
  noKillSwitch,
};
