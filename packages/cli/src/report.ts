import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { basename, dirname, resolve, extname } from "node:path";
import { FrameworkPack, type AssessmentResult, type RiskTier } from "@complyloop/shared";
import { renderHtml, renderPdf, type Locale } from "@complyloop/report";
import { DEFAULT_PACK_PATH, runScore } from "./score.js";

/** complyloop report <findings.json> — full HTML/PDF report (§5 1.6).
 * Loads the pack, runs score() (+ intake flow-through), renders the HTML and
 * optional PDF. PDF is opt-in: HTML is the default because Playwright isn't a
 * hard CLI dependency. The renderer is pure/deterministic (§8.6) so this is a
 * thin shell — the platform pipeline can call renderHtml directly. */

export const DEFAULT_PACK_PATH_REPORT = DEFAULT_PACK_PATH;

export interface ReportCommandOptions {
  findingsPath: string;
  packPath?: string;
  intakePath?: string;
  intakeDefPath?: string;
  documentsPath?: string;
  riskTier?: RiskTier;
  client?: string;
  locale?: Locale;
  /** Output path (HTML or PDF). Default: <findings-stem>-report.html next to
   *  the findings file. */
  outPath?: string;
  format?: "html" | "pdf" | "both";
  /** ISO datetime, caller-supplied for determinism (§8.6) */
  assessedAt: string;
  /** Optional UX hook (mirrors runScan). Events: `score`, `render`, `pdf`,
   *  `write`. Core stays UX-agnostic. */
  onProgress?: (e: ReportProgress) => void;
}

/** Stable progress event stream for the report command. */
export type ReportProgress =
  | { phase: "score" }
  | { phase: "render"; locale: Locale }
  | { phase: "write"; path: string }
  | { phase: "pdf"; path: string };

export interface ReportCommandResult {
  assessment: AssessmentResult;
  packStatus: string;
  htmlPath: string | null;
  pdfPath: string | null;
}

export async function runReport(opts: ReportCommandOptions): Promise<ReportCommandResult> {
  const packPath = opts.packPath ?? DEFAULT_PACK_PATH;
  const emit = opts.onProgress ?? (() => {});
  emit({ phase: "score" });
  const { assessment } = await runScore({
    findingsPath: opts.findingsPath,
    packPath,
    ...(opts.intakePath !== undefined && { intakePath: opts.intakePath }),
    ...(opts.intakeDefPath !== undefined && { intakeDefPath: opts.intakeDefPath }),
    ...(opts.documentsPath !== undefined && { documentsPath: opts.documentsPath }),
    ...(opts.riskTier !== undefined && { riskTier: opts.riskTier }),
    ...(opts.client !== undefined && { client: opts.client }),
    assessedAt: opts.assessedAt,
  });

  const pack = FrameworkPack.parse(JSON.parse(await readFile(packPath, "utf-8")));
  const locale: Locale = opts.locale ?? "en";
  emit({ phase: "render", locale });
  const html = await renderHtml({ assessment, pack, locale });

  const findingsAbs = resolve(opts.findingsPath);
  const outDir = dirname(findingsAbs);
  const base = basename(findingsAbs, extname(findingsAbs));
  const requestedExt = opts.outPath ? extname(opts.outPath).toLowerCase().replace(/^\./, "") : undefined;
  const fmt = opts.format
    ?? (requestedExt === "pdf" ? "pdf" : requestedExt === "html" ? "html" : "html");

  const htmlPath = fmt === "html" || fmt === "both"
    ? (opts.outPath && requestedExt === "html" ? resolve(opts.outPath) : resolve(outDir, `${base}-report.html`))
    : null;
  const pdfPath = fmt === "pdf" || fmt === "both"
    ? (opts.outPath && requestedExt === "pdf" ? resolve(opts.outPath) : resolve(outDir, `${base}-report.pdf`))
    : null;

  if (htmlPath) {
    await writeFile(htmlPath, html, "utf-8");
    emit({ phase: "write", path: htmlPath });
  }
  if (pdfPath) {
    const pdfSourceHtml = htmlPath ?? resolve(outDir, `${base}-report.html`);
    if (!htmlPath) await writeFile(pdfSourceHtml, html, "utf-8");
    emit({ phase: "pdf", path: pdfPath });
    await renderPdf({ htmlPath: pdfSourceHtml, outPath: pdfPath });
  }

  void fileURLToPath; // keep import side-effect free if unused later
  return { assessment, packStatus: pack.status, htmlPath, pdfPath };
}