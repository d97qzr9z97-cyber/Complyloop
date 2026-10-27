/** Splitting a document so it fits a model's context window.
 *
 * WHY THIS EXISTS. The judge used to put the whole document in one prompt. The
 * fixture documents are ~2 KB, so nothing ever overflowed and the gap went
 * unnoticed. A real AI governance policy is 20–50 pages — well past any local
 * model's context — and an overflowing prompt either errors or silently drops
 * the tail. Silently dropping the tail is the dangerous one: every criterion
 * evidenced in the final pages would be scored as a gap, and the tool would
 * report a confirmed absence it never actually looked for. That is precisely
 * the false finding §0.3.8 ranks above a miss.
 *
 * THE SPLIT IS ON BLANK LINES, NEVER MID-SENTENCE. The judge verifies that a
 * model's quote appears verbatim in the document, so a chunk boundary that cuts
 * through a sentence would destroy the evidence for whatever it cut. Blocks are
 * packed whole; only a single block larger than the budget is hard-split, and
 * then on line boundaries.
 *
 * CHUNKS OVERLAP for the same reason: a requirement stated across a paragraph
 * break should be visible in one chunk rather than half-visible in two.
 *
 * Pure and deterministic — no clock, no randomness. */

export interface ChunkOptions {
  /** character budget per chunk. Default is deliberately well inside a 16k-token
   *  window: ~4 chars per token leaves room for the instructions and the reply. */
  maxChars?: number;
  /** trailing characters of the previous chunk repeated at the head of the next */
  overlapChars?: number;
}

export const DEFAULT_MAX_CHARS = 24_000;
export const DEFAULT_OVERLAP_CHARS = 1_000;

/** Hard-split one oversized block on line boundaries, falling back to a raw
 *  character cut only when a single line exceeds the budget on its own. */
function splitBlock(block: string, maxChars: number): string[] {
  if (block.length <= maxChars) return [block];
  const out: string[] = [];
  let current = "";
  for (const line of block.split("\n")) {
    if (line.length > maxChars) {
      if (current) {
        out.push(current);
        current = "";
      }
      for (let i = 0; i < line.length; i += maxChars) out.push(line.slice(i, i + maxChars));
      continue;
    }
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxChars) {
      out.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Split `text` into overlapping chunks that each fit `maxChars`.
 *
 * A document at or under the budget comes back as a single chunk — the common
 * case, and it must stay byte-identical so short documents are judged exactly
 * as they were before chunking existed. */
export function chunkDocument(text: string, opts: ChunkOptions = {}): string[] {
  const maxChars = opts.maxChars ?? DEFAULT_MAX_CHARS;
  const overlapChars = opts.overlapChars ?? DEFAULT_OVERLAP_CHARS;
  if (maxChars <= 0) throw new Error("chunkDocument: maxChars must be positive");
  if (text.length <= maxChars) return [text];

  const blocks = text.split(/\n\s*\n/).flatMap((b) => splitBlock(b, maxChars));

  const chunks: string[] = [];
  let current = "";
  for (const block of blocks) {
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length > maxChars && current) {
      chunks.push(current);
      // Carry the tail forward so a requirement spanning the boundary is still
      // readable whole in the next chunk.
      const overlap = overlapChars > 0 ? current.slice(-overlapChars) : "";
      current = overlap ? `${overlap}\n\n${block}` : block;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
