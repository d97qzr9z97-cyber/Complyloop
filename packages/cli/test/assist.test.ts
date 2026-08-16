import { mkdtemp, readFile, writeFile, cp, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { runAssist } from "../src/assist.js";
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
});
