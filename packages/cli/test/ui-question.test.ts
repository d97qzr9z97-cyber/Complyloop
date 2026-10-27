import { describe, expect, test } from "vitest";
import { questionBlock, stripAnsi } from "../src/ui/theme.js";
import { cleanAssistantText } from "../src/ui/stream.js";

describe("question rendering", () => {
  test("marks questions with a visible labelled block", () => {
    const rendered = stripAnsi(questionBlock("Which documents do you already have?"));
    expect(rendered).toContain("QUESTION");
    expect(rendered).toContain("Which documents do you already have?");
    expect(rendered.split("\n").length).toBeGreaterThan(2);
  });

  test("hides model tool protocol from the user", () => {
    const text = cleanAssistantText(
      "I will review the project.\n{\"name\": \"scan_source\", \"arguments\": {}}\n</tool_call>",
    );
    expect(text).toBe("I will review the project.");
  });
});
