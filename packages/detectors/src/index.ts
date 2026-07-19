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

export function runDetectors(ctx: ScanContext, detectors = DETECTORS): RawFinding[] {
  return detectors.flatMap((d) => d.run(ctx));
}

export * from "./types.js";
export * from "./discover.js";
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
