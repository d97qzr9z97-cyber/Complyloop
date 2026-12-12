/** Rendering a `ModelState` as something a non-engineer can act on.
 *
 * Pure: state in, lines out. No fs, no clock — `probeModel` did the reading.
 *
 * The honesty rule here is deliberate. A 2.5 GB Q4 model on a laptop with 8 GB
 * of RAM and no GPU is slow enough to look broken, and a client who is
 * surprised by that concludes the tool is broken rather than that the hardware
 * is small. Saying so before the download is worth more than any progress bar
 * afterwards. Likewise the ceiling: the model is capped at `partial` and cannot
 * certify a document (see LOCAL_MODEL_MAX_STATE). That is a differentiator, not
 * a caveat — every other tool in this space will happily tell a client they
 * pass. */

import { totalmem } from "node:os";
import { humanBytes, type ModelState } from "./probe.js";
import { DEFAULT_LOCAL_MODEL, LITE_LOCAL_MODEL, PINNED_MODELS } from "./registry.js";

/** Below this, expect minutes per document rather than seconds. */
const COMFORTABLE_RAM_BYTES = 16_000_000_000;

export function describeModelState(state: ModelState, ram: number = totalmem()): string[] {
  const lines: string[] = [];

  if (state.ready) {
    lines.push("Local model: ready");
    lines.push(`  ${state.model.name} · ${state.model.quant} · ${state.model.license}`);
    if (state.weights_path !== undefined) lines.push(`  weights: ${state.weights_path}`);
    if (state.weights_bytes !== undefined) {
      lines.push(`  on disk: ${humanBytes(state.weights_bytes)}`);
    }
    lines.push("");
    lines.push("What it does: reads your documents against their rubric and can");
    lines.push("reject one at full confidence. It cannot certify — a model verdict");
    lines.push('is capped at "partial" until a human reviews it.');
  } else {
    lines.push("Local model: not installed");
    lines.push(`  runtime: ${state.runtime === "present" ? "installed" : "not installed"}`);
    lines.push(`  weights: ${state.weights === "present" ? "downloaded" : "not downloaded"}`);
    lines.push("");
    lines.push("Everything else works without it. The built-in judge needs no model,");
    lines.push("no network, and no download.");
    lines.push("");
    lines.push(`Installing costs ${humanBytes(state.model.size)} of download and disk:`);
    lines.push(`  ${state.model.name} · ${state.model.quant} · ${state.model.license}`);
    lines.push(`  from huggingface.co/${state.model.repo}`);
    lines.push("  Run: complyloop model install");
  }

  if (ram < COMFORTABLE_RAM_BYTES) {
    lines.push("");
    lines.push(
      `Note: this machine reports ${humanBytes(ram)} of RAM. A ${state.model.quant} model ` +
        "runs here, but expect",
    );
    lines.push("minutes per document rather than seconds.");
  }

  if (state.model.id === DEFAULT_LOCAL_MODEL) {
    const lite = PINNED_MODELS[LITE_LOCAL_MODEL]!;
    lines.push("");
    lines.push("Lighter option (about half the size, faster, lower document accuracy):");
    lines.push(`  ${lite.name} · ${humanBytes(lite.size)} · ${lite.license}`);
    lines.push(`  complyloop model install ${LITE_LOCAL_MODEL}`);
  }

  return lines;
}
