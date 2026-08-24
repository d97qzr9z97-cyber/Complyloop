import { describe, expect, test } from "vitest";
import { FrameworkPack } from "@complyloop/shared";
import { PACK_PATH } from "@complyloop/framework-sdaia";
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
});
