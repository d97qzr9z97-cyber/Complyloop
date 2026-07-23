import type { Detector, RawFinding } from "../types.js";
import { isProductionPath } from "../classify.js";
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

/** Managed, global AI gateways/SaaS whose host carries NO customer-selectable
 * region: they process outside the GCC with no residency control. Deliberately
 * excludes the region-configurable clouds (Bedrock, Azure OpenAI, Vertex) —
 * those are covered by the region logic above, where an in-GCC region clears
 * them. A GCC buyer routing inference through one of these has an unproven-
 * residency gap that scanning for foreign *regions* alone completely misses
 * (a real product ran every model through OpenRouter and scanned as in-region). */
const GLOBAL_AI_GATEWAY =
  /\b(openrouter\.ai|[a-z0-9-]+\.helicone\.ai|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.replicate\.com|(?:queue\.)?fal\.run|api\.together\.xyz|api\.groq\.com|api\.mistral\.ai|api\.cohere\.(?:ai|com)|api\.deepseek\.com|api\.x\.ai|api\.perplexity\.ai|api\.stability\.ai|api\.elevenlabs\.io|api\.runwayml\.com|api\.lumalabs\.ai|api\.minimax\.chat)\b/i;

export const dataResidencySignal: Detector = {
  id: "data-residency-signal",
  run(ctx): RawFinding[] {
    const perFile = new Map<string, { line: number; regions: Set<string> }>();
    let gccRegionSeen = false;
    for (const file of ctx.files) {
      file.content.split("\n").forEach((text, i) => {
        if (GCC_REGIONS.test(text)) {
          gccRegionSeen = true;
          return; // explicitly in-region line
        }
        const region = text.match(FOREIGN_REGION)?.[0];
        const endpoint = text.match(ENDPOINT_WITH_REGION)?.[0];
        if (!region && !(endpoint && FOREIGN_REGION.test(endpoint))) return;
        const entry = perFile.get(file.path) ?? { line: i + 1, regions: new Set<string>() };
        if (region) entry.regions.add(region.toLowerCase());
        perFile.set(file.path, entry);
      });
    }

    const regionFindings: RawFinding[] = [...perFile.entries()]
      .filter(([, e]) => e.regions.size > 0)
      .map(([path, e]) => ({
        detector: "data-residency-signal",
        severity: "high",
        locations: [{ path, line: e.line }],
        count: e.regions.size,
        context: clipContext([...e.regions].join(", ")),
        data: { basis: "foreign_region", regions: [...e.regions].sort() },
      }));

    // A confirmed foreign region is the stronger signal — if we have one, the
    // gateway check is redundant. Only look for a global gateway when there is
    // no foreign region AND no in-GCC region has been asserted anywhere (an
    // in-region assertion means residency has at least been considered).
    if (regionFindings.length > 0 || gccRegionSeen) return regionFindings;

    const gateway = firstGatewayHit(ctx);
    if (!gateway) return regionFindings;
    return [
      {
        detector: "data-residency-signal",
        severity: "medium",
        locations: [{ path: gateway.path, line: gateway.line }],
        count: 1,
        context: clipContext(gateway.host),
        data: { basis: "foreign_gateway", host: gateway.host },
      },
    ];
  },
};

type GatewayHit = { path: string; line: number; host: string };

/** First global-gateway host reference, preferring production files so the
 * report anchors on the shipped system rather than a benchmark script. */
function firstGatewayHit(ctx: {
  files: { path: string; content: string }[];
}): GatewayHit | undefined {
  const scan = (files: { path: string; content: string }[]): GatewayHit | undefined => {
    for (const file of files) {
      const lines = file.content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const host = lines[i]!.match(GLOBAL_AI_GATEWAY)?.[0];
        if (host) return { path: file.path, line: i + 1, host: host.toLowerCase() };
      }
    }
    return undefined;
  };
  return (
    scan(ctx.files.filter((f) => isProductionPath(f.path))) ??
    scan(ctx.files.filter((f) => !isProductionPath(f.path)))
  );
}
