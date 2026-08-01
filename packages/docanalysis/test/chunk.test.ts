import { describe, expect, test } from "vitest";
import { chunkDocument, DEFAULT_MAX_CHARS } from "../src/chunk.js";

const para = (label: string, n: number): string => `${label} `.repeat(n).trim();

describe("chunkDocument — fitting a real document into a model's context", () => {
  test("a document inside the budget comes back byte-identical as one chunk", () => {
    const text = "# Policy\n\nSection one.\n\nSection two.";
    expect(chunkDocument(text)).toEqual([text]);
  });

  test("an empty document is one empty chunk, not zero chunks", () => {
    expect(chunkDocument("")).toEqual([""]);
  });

  test("every chunk stays within the budget", () => {
    const text = Array.from({ length: 40 }, (_, i) => para(`block${i}`, 60)).join("\n\n");
    const chunks = chunkDocument(text, { maxChars: 2000, overlapChars: 200 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(2000);
  });

  test("no paragraph is split mid-sentence — every block survives whole somewhere", () => {
    // The judge verifies a model's quote appears verbatim in the document, so a
    // boundary through a sentence would destroy that evidence.
    const blocks = Array.from({ length: 25 }, (_, i) => `Paragraph ${i} says something specific.`);
    const chunks = chunkDocument(blocks.join("\n\n"), { maxChars: 300, overlapChars: 0 });
    for (const b of blocks) expect(chunks.some((c) => c.includes(b))).toBe(true);
  });

  test("chunks overlap so a requirement spanning a boundary is readable whole", () => {
    const blocks = Array.from({ length: 20 }, (_, i) => para(`b${i}`, 30));
    const chunks = chunkDocument(blocks.join("\n\n"), { maxChars: 800, overlapChars: 200 });
    expect(chunks.length).toBeGreaterThan(1);
    // The head of chunk N+1 repeats the tail of chunk N.
    const tail = chunks[0]!.slice(-50);
    expect(chunks[1]!).toContain(tail);
  });

  test("a single block larger than the budget is hard-split rather than dropped", () => {
    const giant = "x".repeat(5000);
    const chunks = chunkDocument(giant, { maxChars: 1000, overlapChars: 0 });
    expect(chunks.join("")).toContain("x".repeat(4999));
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(1000);
  });

  test("no content is lost — concatenated chunks cover the whole document", () => {
    const blocks = Array.from({ length: 30 }, (_, i) => `Unique marker ${i} in this block.`);
    const chunks = chunkDocument(blocks.join("\n\n"), { maxChars: 400, overlapChars: 50 });
    for (const b of blocks) expect(chunks.some((c) => c.includes(b))).toBe(true);
  });

  test("is deterministic — the same text chunks identically every time", () => {
    const text = Array.from({ length: 30 }, (_, i) => para(`p${i}`, 40)).join("\n\n");
    expect(chunkDocument(text, { maxChars: 1500 })).toEqual(chunkDocument(text, { maxChars: 1500 }));
  });

  test("rejects a non-positive budget rather than looping forever", () => {
    expect(() => chunkDocument("some text that is longer than zero", { maxChars: 0 })).toThrow(
      /maxChars/,
    );
  });

  test("the default budget leaves headroom inside a 16k-token window", () => {
    // ~4 chars per token: the default must leave room for instructions + reply.
    expect(DEFAULT_MAX_CHARS / 4).toBeLessThan(16_384 - 2_048);
  });
});
