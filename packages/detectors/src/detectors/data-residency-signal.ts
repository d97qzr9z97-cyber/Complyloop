import type { Detector, RawFinding } from "../types.js";
import { clipContext } from "../lib.js";

/** Cloud regions/endpoints that place processing OUTSIDE the GCC.
 * Deliberately an allowlist-of-GCC + explicit non-GCC match: we only flag
 * regions we positively recognize as foreign, never "unknown" strings. */

const GCC_REGIONS =
  /\b(me-south-1|me-central-1|me-central2|uaenorth|uaecentral|uae-north|uae-central|saudiarabia\w*|ksa-\w+|dammam|riyadh|dubai|abudhabi)\b/i;

/** AWS / GCP / Azure region tokens that are unambiguously outside the GCC. */
const FOREIGN_REGION =
  /\b(us-(east|west)-[12]|us-gov-\w+|eu-(west|central|north|south)-[1-3]|ap-(south|southeast|northeast)-[1-3]|ca-central-1|sa-east-1|(us|europe|asia|australia)-(central|east|west|north|south)[0-9]|eastus[2]?|westus[23]?|northeurope|westeurope|uksouth|ukwest|centralindia|southeastasia|japaneast)\b/i;

/** Endpoint hosts carrying a foreign region, e.g. bedrock.us-east-1.amazonaws.com */
const ENDPOINT_WITH_REGION = /https?:\/\/[^\s"'`]*\b(?:amazonaws|azure|googleapis)\b[^\s"'`]*/i;

export const dataResidencySignal: Detector = {
  id: "data-residency-signal",
  run(ctx): RawFinding[] {
    const perFile = new Map<string, { line: number; regions: Set<string> }>();
    for (const file of ctx.files) {
      file.content.split("\n").forEach((text, i) => {
        if (GCC_REGIONS.test(text)) return; // explicitly in-region line
        const region = text.match(FOREIGN_REGION)?.[0];
        const endpoint = text.match(ENDPOINT_WITH_REGION)?.[0];
        if (!region && !(endpoint && FOREIGN_REGION.test(endpoint))) return;
        const entry = perFile.get(file.path) ?? { line: i + 1, regions: new Set<string>() };
        if (region) entry.regions.add(region.toLowerCase());
        perFile.set(file.path, entry);
      });
    }
    return [...perFile.entries()]
      .filter(([, e]) => e.regions.size > 0)
      .map(([path, e]) => ({
        detector: "data-residency-signal",
        severity: "high",
        locations: [{ path, line: e.line }],
        count: e.regions.size,
        context: clipContext([...e.regions].join(", ")),
        data: { regions: [...e.regions].sort() },
      }));
  },
};
