import { readFile } from "node:fs/promises";

/** Turning a file the client pointed at into text a rubric can be applied to.
 *
 * ZERO NETWORK, ZERO SHELL-OUT. Everything here is local file reading. There is
 * no default PDF or DOCX binary invoked behind the client's back and no
 * conversion service — those formats arrive through `registerExtractor`, so the
 * dependency (and any process it spawns) is a deliberate choice the caller
 * makes, exactly like the model judge.
 *
 * SHIPPED NATIVELY: markdown, plain text. Those cover the fixture corpus and
 * most repo-resident policy material, which is what the scan discovers. PDF and
 * DOCX — the formats §6 2.1 names — are NOT bundled; `extractText` fails loudly
 * on them rather than returning empty text, because empty text scores every
 * criterion unmet and would report a perfectly good PDF policy as a confirmed
 * gap. A loud failure is recoverable; a silent zero is a false finding in a
 * client report, which §0.3.8 ranks as the worse outcome. */

export interface ExtractedDocument {
  /** normalized full text */
  text: string;
  /** 1-indexed lines, kept so a quoted span can say where it came from */
  lines: string[];
  /** markdown-style headings, used for classification */
  headings: string[];
  format: string;
}

export type Extractor = (bytes: Buffer, path: string) => Promise<string> | string;

/** Strip markdown scaffolding that would otherwise sit between a cue's words
 * ("**human** oversight") and defeat a phrase match, and collapse whitespace so
 * a cue spanning a wrapped line still matches. */
export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/```[\s\S]*?```/g, " ") // fenced code is not policy prose
    .replace(/[*_`>#|]+/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // keep link text, drop the target
    .replace(/[ \t]+/g, " ");
}

const TEXT_EXTRACTOR: Extractor = (bytes) => bytes.toString("utf-8");

const EXTRACTORS = new Map<string, Extractor>([
  ["md", TEXT_EXTRACTOR],
  ["markdown", TEXT_EXTRACTOR],
  ["txt", TEXT_EXTRACTOR],
  ["text", TEXT_EXTRACTOR],
]);

/** Plug in a format. This is how PDF/DOCX support arrives: the CALLER chooses
 * the library and passes bytes → text, so this package never grows a parser
 * dependency it cannot vouch for and never spawns a process the client did not
 * ask for. */
export function registerExtractor(extension: string, extractor: Extractor): void {
  EXTRACTORS.set(extension.replace(/^\./, "").toLowerCase(), extractor);
}

export function supportedExtensions(): string[] {
  return [...EXTRACTORS.keys()].sort();
}

export function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

/** Markdown headings, reused for classification. Mirrors the detector package's
 * convention so a document classified at discovery time and one classified here
 * agree about what its headings are. */
export function extractHeadings(text: string, max = 20): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (m?.[1]) out.push(m[1].trim());
    if (out.length >= max) break;
  }
  return out;
}

export class UnsupportedFormatError extends Error {
  constructor(readonly path: string, readonly extension: string) {
    super(
      `no extractor for ".${extension}" (${path}). Supported: ${supportedExtensions().join(", ")}. ` +
        "Register one with registerExtractor() — this package deliberately bundles no PDF/DOCX parser, " +
        "and will not score a document it could not read.",
    );
    this.name = "UnsupportedFormatError";
  }
}

export async function extractText(path: string): Promise<ExtractedDocument> {
  const ext = extensionOf(path);
  const extractor = EXTRACTORS.get(ext);
  if (!extractor) throw new UnsupportedFormatError(path, ext || "(none)");

  const raw = await extractor(await readFile(path), path);
  if (raw.trim() === "")
    // Empty text scores every criterion unmet, i.e. a confirmed gap. Refuse to
    // produce that verdict from an unreadable file.
    throw new Error(
      `extracted no text from ${path} — refusing to score an empty document as a gap`,
    );

  const text = normalizeText(raw);
  return { text, lines: text.split("\n"), headings: extractHeadings(raw), format: ext };
}
