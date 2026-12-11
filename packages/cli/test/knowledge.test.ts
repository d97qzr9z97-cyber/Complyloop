import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { PACK_PATH } from "@complyloop/framework-sdaia";
import { PACK_PATH as PDPL_PACK_PATH } from "@complyloop/framework-pdpl-ksa";
import { createKnowledgeBase } from "../src/knowledge.js";
import { readFile } from "node:fs/promises";

describe("knowledge base", () => {
  test("summarizes the active framework and local review guidance", async () => {
    const pack = FrameworkPack.parse(JSON.parse(await readFile(PACK_PATH, "utf-8")));
    const knowledge = await createKnowledgeBase(pack);
    expect(knowledge.context).toContain("SDAIA");
    expect(knowledge.context).toMatch(/draft|review/i);
    expect(knowledge.context).toMatch(/source|evidence/i);
  });

  test("loads the review notes that ship in the CLI package", async () => {
    // Regression: the resolver used to point at the repo-root `knowledge/`
    // directory, which does not exist in a packed install. It must load the
    // package-local copies in both `src/` and `dist/` layouts.
    const pack = FrameworkPack.parse(JSON.parse(await readFile(PACK_PATH, "utf-8")));
    const knowledge = await createKnowledgeBase(pack);
    const result = knowledge.search("provisional compliance review");
    expect(result).toContain("knowledge/review/provisional-compliance-review.md");
    expect(result).toMatch(/evidence-ready|methodology draft/i);
  });

  test("retrieves control guidance by query instead of sending the whole pack", async () => {
    const pack = FrameworkPack.parse(JSON.parse(await readFile(PACK_PATH, "utf-8")));
    const knowledge = await createKnowledgeBase(pack);
    const result = knowledge.search("human rights");
    expect(result).toMatch(/SDAIA-/);
    expect(result).toMatch(/human rights/i);
    expect(result.length).toBeLessThan(5000);
  });

  test("supports bounded framework and pillar retrieval", async () => {
    const pack = FrameworkPack.parse(JSON.parse(await readFile(PACK_PATH, "utf-8")));
    const knowledge = await createKnowledgeBase(pack);
    const result = knowledge.search("human rights", { framework: "sdaia", pillar: "humanity", limit: 1 });
    expect(result).toMatch(/SDAIA-/);
    expect(result.match(/## /g)?.length).toBe(1);
  });

  test("filters PDPL searches by the structured pack id", async () => {
    const pack = FrameworkPack.parse(JSON.parse(await readFile(PDPL_PACK_PATH, "utf-8")));
    const knowledge = await createKnowledgeBase(pack);
    const result = knowledge.search("Article 4", { framework: "pdpl-ksa" });
    expect(result).toContain("PDPL-ART-04");
    expect(result).toContain("Article 4");
  });

  test("returns an explicit fallback for an unloaded framework", async () => {
    const pack = FrameworkPack.parse(JSON.parse(await readFile(PACK_PATH, "utf-8")));
    const knowledge = await createKnowledgeBase(pack);
    expect(knowledge.search("GDPR", { framework: "gdpr" })).toMatch(/not loaded|human\/source review/i);
    expect(knowledge.search("HIPAA")).toMatch(/No matching local source|human\/source review/i);
  });

  test("caps high-volume results without cutting the citation payload", async () => {
    const pack = FrameworkPack.parse(JSON.parse(await readFile(PACK_PATH, "utf-8")));
    const knowledge = await createKnowledgeBase(pack);
    const result = knowledge.search("SDAIA", { limit: 8 });
    expect(result.length).toBeLessThanOrEqual(4800);
    for (const block of result.split("\n\n## "))
      if (block.includes("## ")) expect(block).toContain("Source:");
  });
});
