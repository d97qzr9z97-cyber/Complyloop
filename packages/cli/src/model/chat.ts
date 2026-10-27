/** Conversational client for the `assist` agent (PLAN §0.8 follow-on).
 *
 * The single-shot `ModelClient` in `./client.ts` stays untouched — it serves the
 * document judge and the eval harness, which need a forced JSON grammar and no
 * memory. This is the multi-turn, tool-calling surface the agent drives.
 *
 * The real implementation is backed by node-llama-cpp's tool-calling loop: the
 * model may call tools, the library invokes their handlers and feeds the results
 * back, repeating until the model returns plain text. `callTool` is the only
 * bridge into the agent's state, so the same executor powers both this client
 * and the scripted fake used in tests. */

import type { ModelClient } from "@complyloop/docanalysis";
import { loadLlamaRuntime, type LlamaRuntime } from "./runtime.js";

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** for a `tool` message: which tool call it answers */
  toolCallId?: string;
  /** for a `tool` message: the tool that produced it */
  toolName?: string;
}

/** A tool the model may call. `parameters` is a JSON-Schema object. */
export interface Tool {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatResult {
  /** assistant text (a question, status, or closing summary) */
  message?: string;
  /** a single tool to perform before continuing — only returned by clients
   *  that expose tool calls at the loop level (the scripted test client). The
   *  node-llama-cpp client consumes tool calls internally and never returns this. */
  toolCall?: ToolCall;
  /** the model is done; the loop should stop */
  finish?: { summary: string };
}

export interface ChatClient {
  chat(opts: { messages: ChatMessage[]; tools: Tool[] }): Promise<ChatResult>;
  /** Test/adapter seam for clients that model the production first-turn scan. */
  modelLed?: boolean;
  /** Optional seam for injected clients (tests, alternate backends). The agent
   *  wiring calls this with the real tool executor and shared state, mirroring
   *  how `createLocalChatClient` receives `callTool` + `state`. A client that
   *  runs tools internally (like node-llama-cpp) uses it to dispatch through the
   *  same executor; a client that surfaces tool calls (scripted test fake) ignores
   *  it. Keeping one contract is what makes the two paths testable together. */
  bindExecutor?(call: (call: ToolCall) => Promise<string>, state: AgentState): void;
}

export interface AgentState {
  finished: boolean;
  paused?: boolean;
  requiresUserConfirmation?: boolean;
  userConfirmed?: boolean;
  lastSummary?: string;
  phase?: "awaiting_scan" | "reviewing_repository" | "awaiting_scan_confirmation" | "awaiting_baseline_confirmation" | "active" | "awaiting_report_confirmation";
  review_file_index?: number;
  review_line_start?: number;
  reviewed_chunks?: number;
  review_manifest_hash?: string;
}

export interface LocalChatClientOptions {
  modelPath: string;
  /** shared with the agent loop; the `finish` tool flips `finished` */
  state: AgentState;
  /** runs a tool and returns the string the model sees as the result */
  callTool: (call: ToolCall) => Promise<string>;
  temperature?: number;
  seed?: number;
  contextSize?: number;
  /** Bound local generation so a tool-selection turn cannot spend minutes in
   * hidden reasoning before invoking the first required tool. */
  maxTokens?: number;
  /** Durable hook for tools executed inside node-llama-cpp's prompt loop. */
  onToolEvent?: (call: ToolCall, result: string) => Promise<void> | void;
}

/** Build a node-llama-cpp-backed chat client. Tool calls happen inside the
 *  library's own loop: `callTool` is invoked per tool call and its return value
 *  is fed back as the tool result. Multi-turn memory is the session's, so we
 *  only (re)send user/assistant turns — tool messages are already in context. */
export function createLocalChatClient(opts: LocalChatClientOptions): ChatClient {
  let session: { prompt: (text: string, o?: Record<string, unknown>) => Promise<string> } | undefined;
  // Number of messages already pushed into the session, so each `chat` sends
  // only the delta rather than replaying the whole conversation.
  let sent = 0;

  function toNlcFunctions(tools: Tool[]): Record<string, unknown> {
    // node-llama-cpp 3.x expects a name-keyed `functions` map. The OpenAI
    // `tools: [{ type, function: ... }]` envelope is not consumed by
    // LlamaChatSession and causes small models to print/repeat tool names.
    return Object.fromEntries(
      tools.map((t) => [
        t.name,
        {
          description: t.description,
          params: t.parameters,
          handler: async (args: Record<string, unknown>) => {
            const call = { id: "", name: t.name, arguments: args };
            const result = await opts.callTool(call);
            await opts.onToolEvent?.(call, result);
            return result;
          },
        },
      ]),
    );
  }

  let systemFolded = false;

  return {
    async chat({ messages, tools }) {
      const nodeLlamaCpp = await loadLlamaRuntime();
      if (session === undefined) {
        // Keep native llama.cpp diagnostics out of the business-facing
        // conversation. Errors still surface through the normal failure path;
        // warnings such as tokenizer metadata do not help the user decide.
        const llama = await nodeLlamaCpp.getLlama({ logLevel: "error" });
        const model = await llama.loadModel({ modelPath: opts.modelPath });
        const requestedContext = opts.contextSize ?? 16384;
        let context: Awaited<ReturnType<typeof model.createContext>> | undefined;
        for (const contextSize of [...new Set([requestedContext, 16384, 8192])]) {
          try {
            context = await model.createContext({ contextSize });
            break;
          } catch (error) {
            if (contextSize === 8192) throw error;
          }
        }
        if (!context) throw new Error("unable to allocate a local model context");
        // Structural type, not the real package — see ./runtime.ts.
        const LlamaChatSession = (nodeLlamaCpp as unknown as {
          LlamaChatSession: new (o: { contextSequence: unknown; chatWrapper?: unknown }) => {
            prompt: (text: string, o?: Record<string, unknown>) => Promise<string>;
          };
        }).LlamaChatSession;
        const QwenChatWrapper = (nodeLlamaCpp as { QwenChatWrapper?: LlamaRuntime["QwenChatWrapper"] }).QwenChatWrapper;
        const chatWrapper = QwenChatWrapper ? new QwenChatWrapper({ thoughts: "discourage" }) : undefined;
        session = new LlamaChatSession({
          contextSequence: context.getSequence(),
          ...(chatWrapper !== undefined && { chatWrapper }),
        });
      }

      const availableTools = opts.state.phase === "awaiting_scan"
        // The function map is fixed for the complete node-llama-cpp prompt,
        // including tool calls made after scan_source returns. Keep the next
        // mandatory action visible so the model can advance to the review
        // cursor instead of seeing scan_source and repeating it.
        ? tools.filter((tool) => tool.name === "scan_source" || tool.name === "review_project_chunk")
        : tools;
      const nlcFunctions = toNlcFunctions(availableTools);
      const sys = messages.find((x) => x.role === "system");
      let lastText = "";
      for (let i = sent; i < messages.length; i++) {
        const m = messages[i]!;
        // Only user turns enter the model; assistant/tool turns are already in
        // the session from prior tool-call loops. The session holds all memory.
        if (m.role !== "user") continue;
        // A `system` message is folded into the first user turn we send —
        // node-llama-cpp has no separate system role on the session.
        const text = !systemFolded && sys ? `${sys.content}\n\n${m.content}` : m.content;
        systemFolded = systemFolded || !!sys;
        const isLast = i === messages.length - 1;
        lastText = await session.prompt(
          text,
            isLast
              ? {
                  functions: nlcFunctions,
                  maxParallelFunctionCalls: 1,
                  maxTokens: opts.state.phase === "awaiting_scan" ? 64 : opts.maxTokens ?? 768,
                  temperature: opts.temperature ?? 0,
                  seed: opts.seed ?? 1,
                  // Qwen3 defaults to an extended thinking segment. Tool
                  // selection is orchestration, not a reasoning task.
                  budgets: { thoughtTokens: 0, commentTokens: 0 },
                }
              : {},
        );
      }
      sent = messages.length;
      return { message: lastText };
    },
  };
}

/** The judge shape is what `docanalysis` expects; re-exported so `assist` can
 *  reuse the same model loading without a second code path. */
export type { ModelClient };
