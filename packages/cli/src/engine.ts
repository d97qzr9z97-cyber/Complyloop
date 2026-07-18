import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scan, walkFiles, type ScanResult } from "@systima/comply";

/** The ONLY file in ComplyLoop that imports @systima/comply (scanner-decision
 * consequence 5): if upstream dies or diverges, we replace the engine behind
 * this interface without touching detectors, packs, or scoring.
 * Version-pinned in package.json (§8.6 reproducibility). */

export const ENGINE_VERSION = "0.3.1";

export interface Engine {
  /** repo-relative detections, systems, and summary from the wrapped engine */
  scan(scanPath: string): Promise<ScanResult>;
  /** classified source files of the repo (for ScanContext.files) */
  walk(scanPath: string): Promise<string[]>;
}

/** @systima/comply v0.3.1 only surfaces raw AiUsageDetection[] when a config
 * declares covering scopes (discovery mode collapses them into one warning).
 * We synthesize a minimal catch-all config in a temp dir — never in the
 * client's tree (trust boundary, §1.3) — so detections land in
 * result.systems[].detections. EU obligations it triggers are ignored
 * (scanner-decision consequence 2). */
const SYNTHETIC_CONFIG = `version: "1"
organisation:
  name: complyloop-scan
  eu_presence: false
  operator_role: provider
systems:
  - id: auto
    name: Auto-detected AI usage
    scope:
      paths: ["**"]
    classification:
      risk_level: high
`;

export const systimaEngine: Engine = {
  async scan(scanPath) {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-engine-"));
    const configPath = join(dir, "systima.yml");
    await writeFile(configPath, SYNTHETIC_CONFIG, "utf-8");
    return scan({
      path: scanPath,
      configPath,
      scanMode: "full",
      outputFormat: "json",
      failOn: "none",
      verbose: false,
    });
  },
  async walk(scanPath) {
    const manifest = await walkFiles(scanPath);
    return manifest.files.map((f) => f.relativePath);
  },
};
