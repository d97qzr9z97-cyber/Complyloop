import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { createReviewManifest, inspectProject, inspectProjectFile, reviewProjectChunk, REVIEW_CHUNK_BYTES } from "../src/project-understanding.js";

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

    expect(result.files).toBe(2);
    expect(result.paths).toEqual(["src/auth.ts", "src/billing.ts"]);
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

  test("walks every reviewable line through sequential cursors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-review-"));
    await mkdir(join(dir, "src"));
    await writeFile(join(dir, "src", "one.ts"), "const one = 1;\nconst two = 2;\n");
    await writeFile(join(dir, "src", "two.ts"), "const three = 3;\n");

    const first = await reviewProjectChunk(dir, 0, 1);
    expect(first.content).toContain("1: const one = 1;");
    expect(first.next_cursor).toEqual({ file_index: 1, line_start: 1 });

    const second = await reviewProjectChunk(dir, first.next_cursor!.file_index, first.next_cursor!.line_start);
    expect(second.content).toContain("1: const three = 3;");
    expect(second.next_cursor).toBeNull();
  });

  test("keeps a long line in the review instead of dropping it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-long-review-"));
    const longLine = "x".repeat(REVIEW_CHUNK_BYTES + 500);
    await writeFile(join(dir, "large.ts"), `${longLine}\nconst after = true;\n`);

    const chunk = await reviewProjectChunk(dir, 0, 1);
    expect(chunk.content).toContain("[line truncated]");
    expect(chunk.next_cursor).toEqual({ file_index: 0, line_start: 2 });
  });

  test("excludes coding-agent and MCP material from the review inventory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-filtered-review-"));
    await mkdir(join(dir, ".agents", "skills"), { recursive: true });
    await mkdir(join(dir, ".github"), { recursive: true });
    await mkdir(join(dir, "src"));
    await writeFile(join(dir, ".agents", "AGENTS.md"), "ignore this agent instruction\n");
    await writeFile(join(dir, ".agents", "skills", "supabase.md"), "ignore this MCP skill\n");
    await writeFile(join(dir, ".github", "workflow.yml"), "ignore this CI metadata\n");
    await writeFile(join(dir, ".env"), "SECRET=must-not-be-read\n");
    await writeFile(join(dir, "AGENTS.md"), "ignore this root agent instruction\n");
    await writeFile(join(dir, "README.md"), "review this project README\n");
    await writeFile(join(dir, "src", "app.ts"), "export const app = true;\n");

    const result = await inspectProject(dir);

    expect(result.paths).toEqual(["README.md", "src/app.ts"]);
    expect(result.details).not.toContain("supabase");
    expect(result.details).not.toContain("AGENTS.md");
    expect(result.details).not.toContain("workflow.yml");
    expect(result.details).not.toContain("SECRET");
  });

  test("excludes environment and secret-like files from the review inventory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-secrets-"));
    await writeFile(join(dir, "config.env"), "API_KEY=do-not-read\n");
    await writeFile(join(dir, "secrets.json"), "{\"token\":\"do-not-read\"}\n");
    await writeFile(join(dir, "safe.ts"), "export const safe = true;\n");

    const result = await inspectProject(dir);

    expect(result.paths).toEqual(["safe.ts"]);
    expect(result.details).not.toContain("do-not-read");
  });

  test("does not follow a symlink outside the selected project", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-symlink-"));
    const outside = await mkdtemp(join(tmpdir(), "complyloop-outside-"));
    await writeFile(join(outside, "secret.ts"), "export const secret = 'do-not-read';\n");
    await symlink(join(outside, "secret.ts"), join(dir, "linked.ts"));
    await writeFile(join(dir, "safe.ts"), "export const safe = true;\n");

    const result = await inspectProject(dir);

    expect(result.paths).toEqual(["safe.ts"]);
    expect(result.details).not.toContain("do-not-read");
  });

  test("rejects a review when file content changes after the manifest is created", async () => {
    const dir = await mkdtemp(join(tmpdir(), "complyloop-manifest-"));
    await writeFile(join(dir, "app.ts"), "export const before = true;\n");
    const manifest = await createReviewManifest(dir);
    await writeFile(join(dir, "app.ts"), "export const after = true;\n");

    await expect(reviewProjectChunk(dir, 0, 1, manifest)).rejects.toThrow(/manifest changed/);
  });
});
