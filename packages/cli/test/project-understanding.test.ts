import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { inspectProject, inspectProjectFile } from "../src/project-understanding.js";

describe("inspectProject", () => {
  test("summarizes product signals without exposing full source files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-understanding-"));
    await mkdir(join(dir, "src"));
    await writeFile(
      join(dir, "src", "auth.ts"),
      "export function login(email: string, password: string) { return createSession(email); }",
    );
    await writeFile(join(dir, "src", "billing.ts"), "const payment = customer.creditCard;\n");
    await writeFile(join(dir, "src", "secret.ts"), "const password = 'must-not-be-in-summary';\n");

    const result = await inspectProject(dir, 2);

    expect(result.files).toBe(3);
    expect(result.paths).toEqual(["src/auth.ts", "src/billing.ts", "src/secret.ts"]);
    expect(result.summary).toContain("AI features: not clearly identified");
    expect(result.summary).toContain("Personal information: may be involved (2 signals found)");
    expect(result.summary).toContain("These are preliminary observations");
    expect(result.summary).not.toContain("src/auth.ts");
    expect(result.details).toContain("Sign-in and account handling: src/auth.ts");
    expect(result.details).toMatch(/Personal information: .*src\/billing\.ts/);
    expect(result.details).not.toContain("must-not-be-in-summary");
  });

  test("reads a bounded repository-relative file for local reasoning", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-file-"));
    await mkdir(join(dir, "src"));
    await writeFile(join(dir, "src", "product.ts"), "export const usesHumanReview = true;\n");

    const result = await inspectProjectFile(dir, "src/product.ts");

    expect(result).toContain("FILE: src/product.ts");
    expect(result).toContain("usesHumanReview = true");
  });
});
