import { lstat, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { scan, walkFiles, type ScanResult } from "@systima/comply";

/** The ONLY file in ComplyLoop that imports @systima/comply (scanner-decision
 * consequence 5): if upstream dies or diverges, we replace the engine behind
 * this interface without touching detectors, packs, or scoring.
 * Version-pinned in package.json (§8.6 reproducibility). */

export const ENGINE_VERSION = "0.3.1";

export interface EngineScanResult extends ScanResult {
  scanWarnings?: string[];
}

export interface Engine {
  /** repo-relative detections, systems, and summary from the wrapped engine */
  scan(scanPath: string): Promise<EngineScanResult>;
  /** classified source files of the repo (for ScanContext.files) */
  walk(scanPath: string): Promise<string[]>;
}

const PROTECTED_DIRS = new Set([
  ".git", ".Trash", ".DocumentRevisions-V100", ".Spotlight-V100", ".fseventsd",
  "Library", "node_modules", ".cache", ".local", ".npm", ".ssh", ".gnupg",
  ".config", ".docker", ".kube", ".complyloop",
]);

async function safeWalk(scanPath: string, dir = scanPath, files: string[] = []): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EACCES" || (error as NodeJS.ErrnoException).code === "EPERM") return files;
    throw error;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      if (!PROTECTED_DIRS.has(entry.name)) await safeWalk(scanPath, join(dir, entry.name), files);
      continue;
    }
    if (!entry.isFile()) continue;
    try {
      await lstat(join(dir, entry.name));
      files.push(relative(scanPath, join(dir, entry.name)).split("\\").join("/"));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EACCES" && code !== "EPERM") throw error;
    }
  }
  return files;
}

function permissionError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EACCES" || code === "EPERM";
}

function emptyScanResult(scanPath: string, warning: string): EngineScanResult {
  return {
    timestamp: new Date().toISOString(),
    scanPath,
    scanMode: "full",
    discoveryMode: true,
    systems: [],
    undeclaredSystems: [],
    globalFindings: [],
    scanWarnings: [warning],
    summary: {
      totalSystems: 0,
      totalDetections: 0,
      totalFindings: 0,
      findingsBySeverity: { critical: 0, fail: 0, warning: 0, info: 0 },
      overallComplianceScore: 0,
      highestRiskLevel: "minimal",
      classificationChanged: false,
    },
  };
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
    try {
      return await scan({
        path: scanPath,
        configPath,
        scanMode: "full",
        outputFormat: "json",
        failOn: "none",
        verbose: false,
      });
    } catch (error) {
      if (!permissionError(error)) throw error;
      return emptyScanResult(
        scanPath,
        `the upstream scanner could not read part of ${scanPath}; inaccessible directories were skipped and only local detectors ran`,
      );
    }
  },
  async walk(scanPath) {
    try {
      const manifest = await walkFiles(scanPath);
      return manifest.files.map((f) => f.relativePath);
    } catch (error) {
      if (!permissionError(error)) throw error;
      return safeWalk(scanPath);
    }
  },
};
