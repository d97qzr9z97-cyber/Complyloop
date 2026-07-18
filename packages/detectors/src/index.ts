import type { Detector, RawFinding, ScanContext } from "./types.js";
import { unloggedModelCall } from "./detectors/unlogged-model-call.js";
import { piiInPrompt } from "./detectors/pii-in-prompt.js";
import { unpinnedModel } from "./detectors/unpinned-model.js";
import { noEvalTests } from "./detectors/no-eval-tests.js";

export const DETECTORS: readonly Detector[] = [
  unloggedModelCall,
  piiInPrompt,
  unpinnedModel,
  noEvalTests,
];

export function runDetectors(ctx: ScanContext, detectors = DETECTORS): RawFinding[] {
  return detectors.flatMap((d) => d.run(ctx));
}

export * from "./types.js";
export { unloggedModelCall, piiInPrompt, unpinnedModel, noEvalTests };
