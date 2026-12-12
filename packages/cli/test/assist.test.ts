import { mkdtemp, readFile, writeFile, cp, mkdir, rm } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { runAssist } from "../src/assist.js";
import { stripAnsi } from "../src/ui/theme.js";
import type { ChatClient, ChatResult, ToolCall } from "../src/model/chat.js";
import { DocumentsFile } from "@complyloop/shared";

const FIXTURE = fileURLToPath(new URL("../../../e2e/fixtures/acme-fintech/", import.meta.url));

/** A scripted client: returns a fixed sequence of ChatResults, one per `chat`
 *  call. Mirrors how the node-llama-cpp client would surface tool calls at the
 *  loop level — the agent loop executes them via the shared executor. */
class ScriptedChatClient implements ChatClient {
  private i = 0;
  constructor(private readonly script: ChatResult[]) {}
  async chat(): Promise<ChatResult> {
    const r = this.script[this.i++] ?? { message: "done" };
    return r;
  }
}

class ContinuationClient implements ChatClient {
  readonly prompts: string[][] = [];
  private i = 0;
  async chat({ messages }: { messages: import("../src/model/chat.js").ChatMessage[] }): Promise<ChatResult> {
    this.prompts.push(messages.map((m) => `${m.role}:${m.content}`));
    if (this.i++ === 0) return { message: "I scanned the project and will continue." };
    return { finish: { summary: "Finished after continuing autonomously." } };
  }
}

function toolCall(name: string, args: Record<string, unknown>): ChatResult {
  const call: ToolCall = { id: "t1", name, arguments: args };
  return { toolCall: call };
}

/** Mirrors `createLocalChatClient`'s real contract: tool calls are executed
 *  INTERNALLY by the client (via the shared executor handed to `bindExecutor`),
 *  and `chat()` returns only `{ message }` — never `toolCall`/`finish`. This is
 *  the path that ships; `ScriptedChatClient` exercises the other branch. Both
 *  must drive the same executor, which is exactly what the audit found untested. */
class LocalLoopChatClient implements ChatClient {
  private callTool: (call: ToolCall) => Promise<string> = () => Promise.resolve("");
  private scriptI = 0;
  constructor(private readonly script: Array<ToolCall | { finish: string }>) {}
  bindExecutor(call: (call: ToolCall) => Promise<string>): void {
    this.callTool = call;
  }
  async chat(): Promise<ChatResult> {
    while (this.scriptI < this.script.length) {
      const item = this.script[this.scriptI++]!;
      if ("finish" in item) {
        await this.callTool({ id: "t", name: "finish", arguments: { summary: item.finish } });
      } else {
        await this.callTool(item);
      }
    }
    return { message: "done" };
  }
}

class ModelLedChatClient implements ChatClient {
  readonly modelLed = true;
  private callTool: (call: ToolCall) => Promise<string> = () => Promise.resolve("");
  private first = true;
  private reviewed = false;

  constructor(private readonly finishAfterScan = true) {}

  bindExecutor(call: (call: ToolCall) => Promise<string>): void {
    this.callTool = call;
  }

  async chat({ messages }: { messages: import("../src/model/chat.js").ChatMessage[] }): Promise<ChatResult> {
    if (this.first) {
      this.first = false;
      expect(messages.at(-1)?.content).toContain("Call scan_source now");
      await this.callTool({ id: "scan", name: "scan_source", arguments: {} });
      return { message: "I scanned the source locally and will continue." };
    }
    if (!this.reviewed) {
      let cursor = { file_index: 0, line_start: 1 };
      do {
        const result = JSON.parse(
          await this.callTool({ id: "review", name: "review_project_chunk", arguments: cursor }),
        ) as { next_cursor: typeof cursor | null };
        this.reviewed = result.next_cursor === null;
        if (result.next_cursor) cursor = result.next_cursor;
      } while (!this.reviewed);
      return { message: "I reviewed every repository line and prepared the product baseline." };
    }
    if (this.finishAfterScan) {
      await this.callTool({ id: "finish", name: "finish", arguments: { summary: "Scan complete." } });
      return { message: "done" };
    }
    return { message: "Waiting for the next step." };
  }
}

async function copyFixture(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "complyloop-assist-"));
  await cp(FIXTURE, dir, { recursive: true });
  return dir;
}

describe("runAssist — dry run (no model)", () => {
  test("scans, scores and produces a report without a model", async () => {
    const dir = await copyFixture();
    const out: string[] = [];
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      autonomous: false,
      tty: false,
      out: (s) => out.push(s),
    });
    const joined = out.join("\n");
    expect(joined).toMatch(/scan/i);
    expect(joined).toMatch(/report:/);
    expect(joined).toMatch(/dry run/);
  });
});

describe("runAssist — conversational agent", () => {
  test("production AI flow lets the model initiate the source scan", async () => {
    const dir = await copyFixture();
    const client = new ModelLedChatClient();
    const rl = {
      question: async () => "yes",
      close: () => {},
    } as unknown as readline.Interface;
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      rl,
      out: () => {},
      chatClient: client,
    });

    expect(existsSync(join(dir, ".complyloop", "findings.json"))).toBe(true);
    expect(existsSync(join(dir, ".complyloop", "findings-report.html"))).toBe(true);
  });

  test("requires user confirmation after the model presents the baseline", async () => {
    const dir = await copyFixture();
    const out: string[] = [];
    const rl = {
      question: async () => "yes",
      close: () => {},
    } as unknown as readline.Interface;
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      rl,
      out: (s) => out.push(s),
      chatClient: new ModelLedChatClient(),
    });

    expect(out.join("\n")).toContain("Does this accurately describe your product architecture?");
    expect(out.join("\n")).toContain("I reviewed every repository line and prepared the product baseline.");
  });

  test("refuses to resume when source files changed after the scan", async () => {
    const dir = await copyFixture();
    await rm(join(dir, ".complyloop"), { recursive: true, force: true });
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: () => {},
      chatClient: new ModelLedChatClient(false),
    });
    expect(existsSync(join(dir, ".complyloop", "assist-state.json"))).toBe(true);
    await writeFile(join(dir, "source-changed.ts"), "export const changed = true;\n");

    await expect(
      runAssist({
        scanPath: dir,
        assessedAt: "2026-07-29T00:00:00.000Z",
        client: "acme",
        localModel: "scripted",
        autonomous: true,
        resume: true,
        tty: false,
        out: () => {},
        chatClient: new ModelLedChatClient(),
      }),
    ).rejects.toThrow(/source files changed/);
  });

  test("records a held document as declared/partial (never satisfied) and re-scores", async () => {
    const dir = await copyFixture();
    const documentsPath = join(dir, ".complyloop", "documents.json");
    const out: string[] = [];
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: (s) => out.push(s),
      chatClient: new ScriptedChatClient([
        toolCall("record_document", { artifact: "impact-assessment", holds: true }),
        { finish: { summary: "Recorded impact assessment; still missing others." } },
      ]),
    });

    expect(existsSync(documentsPath)).toBe(true);
    const docs = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    const entry = docs.documents["impact-assessment"];
    expect(entry).toBeDefined();
    expect(entry!.state).toBe("partial");
    expect(entry!.provenance).toBe("declared");
    // A declaration can never reach satisfied (§0.3.6).
    expect(entry!.state).not.toBe("satisfied");
    expect(out.join("\n")).toMatch(/report:/);
  });

  test("asks user questions as explicit multiple choice", async () => {
    const dir = await copyFixture();
    const out: string[] = [];
    const answers: string[] = [];
    const rl = {
      question: async (prompt: string) => {
        answers.push(prompt);
        return "2";
      },
      close: () => {},
    } as unknown as readline.Interface;

    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      rl,
      out: (s) => out.push(s),
      chatClient: new ScriptedChatClient([
        toolCall("ask_user", {
          question: "How is the AI output reviewed before it reaches a customer?",
          options: ["A person reviews every output", "A person reviews only exceptions", "I'm not sure"],
        }),
        { finish: { summary: "Captured the review approach." } },
      ]),
    });

    expect(out.join("\n")).toContain("[1] A person reviews every output");
    expect(out.join("\n")).toContain("[2] A person reviews only exceptions");
    expect(out.join("\n")).toContain("[3] I'm not sure");
    expect(out.join("\n")).toContain("Choose one number, or type the answer exactly.");
    // picocolors force-enables color when CI is set, so the prompt may arrive
    // wrapped in ANSI escapes; compare the stripped prompt text.
    expect(answers.map((a) => stripAnsi(a))).toContain("  ANSWER > ");
  });

  test("renders document checklist statuses with visual markers", async () => {
    const dir = await copyFixture();
    await mkdir(join(dir, ".complyloop"), { recursive: true });
    await writeFile(
      join(dir, ".complyloop", "documents.json"),
      JSON.stringify({
        client: "acme",
        assessed_at: "2026-07-29T00:00:00.000Z",
        documents: {
          "impact-assessment": "partial",
          "data-protection-record": "not_applicable",
        },
      }),
    );
    const out: string[] = [];
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: (value) => out.push(value),
      chatClient: new ScriptedChatClient([
        toolCall("list_artifacts", {}),
        { finish: { summary: "Checklist reviewed." } },
      ]),
    });

    const rendered = out.join("\n");
    expect(rendered).toContain("✅ found");
    expect(rendered).toContain("— not applicable");
    expect(rendered).toContain("○ not reviewed");
  });

  test("rejects a free-form ask_user call instead of prompting the user", async () => {
    const dir = await copyFixture();
    const out: string[] = [];
    const prompts: string[] = [];
    const rl = {
      question: async (prompt: string) => {
        prompts.push(prompt);
        return "anything";
      },
      close: () => {},
    } as unknown as readline.Interface;

    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      rl,
      out: (s) => out.push(s),
      chatClient: new ScriptedChatClient([
        toolCall("ask_user", { question: "Describe your architecture." }),
        { finish: { summary: "No question was asked." } },
      ]),
    });

    expect(prompts.some((prompt) => prompt.includes("Describe your architecture."))).toBe(false);
    expect(out.join("\n")).not.toContain("Describe your architecture.");
  });

  test("continues after ordinary assistant text without forcing an extra user reply", async () => {
    const dir = await copyFixture();
    const client = new ContinuationClient();
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: false,
      tty: false,
      out: () => {},
      chatClient: client,
    });
    expect(client.prompts[1]?.some((m) => /continue autonomously/i.test(m))).toBe(true);
  });

  test("drafts a missing document to the drafts directory", async () => {
    const dir = await copyFixture();
    const draftPath = join(dir, ".complyloop", "drafts", "impact-assessment.md");
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: () => {},
      chatClient: new ScriptedChatClient([
        toolCall("draft_document", { artifact: "impact-assessment" }),
        { finish: { summary: "Drafted impact assessment." } },
      ]),
    });
    expect(existsSync(draftPath)).toBe(true);
    const draft = await readFile(draftPath, "utf-8");
    expect(draft).toMatch(/DRAFT/);
    expect(draft).toMatch(/Impact assessment/i);
  });

  test("writes the prioritized action plan for the user", async () => {
    const dir = await copyFixture();
    const planPath = join(dir, ".complyloop", "action-plan.md");
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: () => {},
      chatClient: new ScriptedChatClient([
        toolCall("write_action_plan", {}),
        { finish: { summary: "Wrote the action plan." } },
      ]),
    });
    expect(existsSync(planPath)).toBe(true);
    const plan = await readFile(planPath, "utf-8");
    expect(plan).toContain("Fix these code issues");
    expect(plan).toContain("Review these endpoints");
    expect(existsSync(join(dir, ".complyloop", "action-plan.json"))).toBe(true);
  });

  test("record_document with holds:false marks the artifact open", async () => {
    const dir = await copyFixture();
    const documentsPath = join(dir, ".complyloop", "documents.json");
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: () => {},
      chatClient: new ScriptedChatClient([
        toolCall("record_document", { artifact: "ai-governance-policy", holds: false }),
        { finish: { summary: "No governance policy held." } },
      ]),
    });
    const docs = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(docs.documents["ai-governance-policy"]!.state).toBe("open");
  });

  test("persists a safe repository-relative document source", async () => {
    const dir = await copyFixture();
    const documentsPath = join(dir, ".complyloop", "documents.json");
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: () => {},
      chatClient: new ScriptedChatClient([
        toolCall("record_document", { artifact: "impact-assessment", holds: true, source: "docs/impact.md" }),
        { finish: { summary: "recorded" } },
      ]),
    });
    const docs = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(docs.documents["impact-assessment"]!.source).toBe("docs/impact.md");
  });

  test("production contract: client runs tools internally and stops via state.finished (no res.toolCall)", async () => {
    const dir = await copyFixture();
    const documentsPath = join(dir, ".complyloop", "documents.json");
    const out: string[] = [];
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: (s) => out.push(s),
      chatClient: new LocalLoopChatClient([
        { id: "t1", name: "record_document", arguments: { artifact: "impact-assessment", holds: true } },
        { finish: "Recorded impact assessment; still missing others." },
      ]),
    });

    expect(existsSync(documentsPath)).toBe(true);
    const docs = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(docs.documents["impact-assessment"]!.state).toBe("partial");
    expect(out.join("\n")).toMatch(/report:/);
  });

  test("rejects an out-of-vocabulary artifact instead of corrupting the documents file", async () => {
    const dir = await copyFixture();
    const documentsPath = join(dir, ".complyloop", "documents.json");
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: () => {},
      // node-llama-cpp treats the enum as a hint; the model can emit junk.
      chatClient: new LocalLoopChatClient([
        { id: "t1", name: "record_document", arguments: { artifact: "definitely-not-real", holds: true } },
        { finish: "done" },
      ]),
    });
    // No valid entry was written, so no documents file is persisted.
    expect(existsSync(documentsPath)).toBe(false);
  });

  /** Records one document, then emits plain messages forever — so the loop runs
   *  to its turn limit and pauses (keeping the checkpoint) instead of finishing. */
  class PausingChatClient implements ChatClient {
    private recorded = false;
    async chat(): Promise<ChatResult> {
      if (!this.recorded) {
        this.recorded = true;
        return toolCall("record_document", { artifact: "impact-assessment", holds: true });
      }
      return { message: "still working through the rest" };
    }
  }

  test("resume: a paused session continues and merges prior document state", async () => {
    const dir = await copyFixture();
    const documentsPath = join(dir, ".complyloop", "documents.json");
    const statePath = join(dir, ".complyloop", "assist-state.json");

    // Pass 1: records one document, then hits the turn limit and pauses.
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: () => {},
      chatClient: new PausingChatClient(),
    });
    expect(existsSync(documentsPath)).toBe(true);
    expect(existsSync(statePath)).toBe(true); // checkpoint kept for resume
    const checkpoint = JSON.parse(await readFile(statePath, "utf-8")) as {
      ctx: { documents_hash?: string };
    };
    expect(checkpoint.ctx.documents_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    const afterPause = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(afterPause.documents["impact-assessment"]!.state).toBe("partial");

    // Pass 2: resume and record a second document.
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      resume: true,
      out: () => {},
      chatClient: new LocalLoopChatClient([
        { id: "t2", name: "record_document", arguments: { artifact: "ai-governance-policy", holds: true } },
        { finish: "Recorded policy; resuming complete." },
      ]),
    });
    const afterResume = DocumentsFile.parse(JSON.parse(await readFile(documentsPath, "utf-8")));
    expect(afterResume.documents["impact-assessment"]!.state).toBe("partial");
    expect(afterResume.documents["ai-governance-policy"]!.state).toBe("partial");
    expect(existsSync(statePath)).toBe(false); // cleared on clean finish
  });

  test("eval gate: stops when the score stops improving", async () => {
    const dir = await copyFixture();
    const out: string[] = [];
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: (s) => out.push(s),
      chatClient: new ScriptedChatClient([
        toolCall("record_document", { artifact: "impact-assessment", holds: true }),
        ...Array.from({ length: 6 }, () => toolCall("get_assessment", {})),
      ]),
    });
    expect(out.join("\n")).toMatch(/No score progress/);
  });

  test("sanitizes prohibited certification language and unsupported action claims", async () => {
    const dir = await copyFixture();
    const out: string[] = [];
    await runAssist({
      scanPath: dir,
      assessedAt: "2026-07-29T00:00:00.000Z",
      client: "acme",
      localModel: "scripted",
      autonomous: true,
      tty: false,
      out: (value) => out.push(value),
      chatClient: new ScriptedChatClient([
        { message: "The project is compliant and certified; documents were drafted and the assessment completed." },
        { finish: { summary: "The project is approved and completed." } },
      ]),
    });
    const text = out.join("\n").toLowerCase();
    expect(text).not.toContain("compliant");
    expect(text).not.toContain("certified");
    expect(text).not.toContain("approved");
    expect(text).toContain("requested");
  });
});
