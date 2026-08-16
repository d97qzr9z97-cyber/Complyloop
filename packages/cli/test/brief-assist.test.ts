import { describe, expect, test } from "vitest";
import { renderBrief } from "../src/brief/render.js";
describe("brief lists assist", () => {
  test("assist appears in the command table and capability list", () => {
    const text = renderBrief({ scanned: false, modelReady: false }).join("\n");
    expect(text).toMatch(/assist\s+\[path\]/);
    expect(text).toMatch(/conversational agent/);
  });
});
