import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DocumentsFile, FindingsFile } from "@complyloop/shared";

/** A snapshot of what the user has already done in a project, so the CLI can
 *  orient them ("here's where you are") and suggest the next step instead of
 *  pushing a fixed flow. Pure and cheap — no scoring, just presence + counts. */
export interface ProjectState {
  scanPath: string;
  scanned: boolean;
  findingCount: number;
  documentCount: number;
  draftCount: number;
  hasReport: boolean;
}

export function detectProjectState(scanPath: string): ProjectState {
  const dot = join(scanPath, ".complyloop");
  const findingsPath = join(dot, "findings.json");
  const documentsPath = join(dot, "documents.json");
  const draftsDir = join(dot, "drafts");

  const scanned = existsSync(findingsPath);
  let findingCount = 0;
  if (scanned) {
    try {
      const f = FindingsFile.parse(JSON.parse(readFileSync(findingsPath, "utf-8")));
      findingCount = f.findings.length;
    } catch {
      // Corrupt or partial findings — treat as not-yet-scanned for guidance.
    }
  }

  let documentCount = 0;
  if (existsSync(documentsPath)) {
    try {
      const d = DocumentsFile.parse(JSON.parse(readFileSync(documentsPath, "utf-8")));
      documentCount = Object.keys(d.documents).length;
    } catch {
      // Ignore unreadable documents file.
    }
  }

  let draftCount = 0;
  if (existsSync(draftsDir)) {
    try {
      draftCount = readdirSync(draftsDir).filter((f) => f.endsWith(".md")).length;
    } catch {
      // Ignore unreadable drafts dir.
    }
  }

  const hasReport = existsSync(join(dot, "findings-report.html"));
  return { scanPath, scanned, findingCount, documentCount, draftCount, hasReport };
}

/** The single best next action, as a command the user can copy. Dynamic: it
 *  reads the snapshot rather than following a fixed sequence, so a user who has
 *  already done some steps is pointed at the next gap, not back to step one. */
export function suggestNextStep(s: ProjectState): string {
  if (!s.scanned) return "complyloop scan .";
  if (s.documentCount === 0)
    return "complyloop assist . --local-model <alias>   # confirm the documents you already hold";
  if (!s.hasReport) return "complyloop report";
  return "complyloop report   # re-run to refresh the latest readiness report";
}
