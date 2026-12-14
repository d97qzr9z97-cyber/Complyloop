import { createServer } from "node:http";
import { describe, expect, test } from "vitest";
import {
  MODEL_ENV,
  createCommandClient,
  createOpenAiCompatibleClient,
  resolveModelProvider,
} from "../src/index.js";

describe("resolveModelProvider — nothing is configured by default", () => {
  test("returns no client and a reason when the environment is empty", () => {
    const resolved = resolveModelProvider({ env: {} });
    expect(resolved.client).toBeUndefined();
    expect("reason" in resolved && resolved.reason).toContain(MODEL_ENV.command);
  });

  test("an API key without a model name is not enough", () => {
    const resolved = resolveModelProvider({ env: { [MODEL_ENV.key]: "sk-test" } });
    expect(resolved.client).toBeUndefined();
  });

  test("command transport wins over http when both are configured", () => {
    const resolved = resolveModelProvider({
      env: {
        [MODEL_ENV.command]: "/bin/echo",
        [MODEL_ENV.key]: "sk-test",
        [MODEL_ENV.name]: "some-model",
      },
    });
    expect(resolved.client).toBeDefined();
    expect("info" in resolved && resolved.info.transport).toBe("command");
  });

  test("http transport is selected with key + model, defaulting the base URL", () => {
    const resolved = resolveModelProvider({
      env: { [MODEL_ENV.key]: "sk-test", [MODEL_ENV.name]: "model-x" },
    });
    expect("info" in resolved && resolved.info.transport).toBe("http");
    expect("info" in resolved && resolved.info.target).toBe("https://api.openai.com/v1/chat/completions");
    expect("info" in resolved && resolved.info.model).toBe("model-x");
  });
});

describe("OpenAI-compatible client", () => {
  const startServer = async (
    handler: (req: { url: string | undefined; auth: string | undefined; body: string }) => { status: number; body: string },
  ) => {
    const requests: { url: string | undefined; auth: string | undefined; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const seen = { url: req.url, auth: req.headers.authorization, body };
        requests.push(seen);
        const { status, body: out } = handler(seen);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(out);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return { url: `http://127.0.0.1:${port}/v1`, requests, close: () => server.close() };
  };

  test("posts a single temperature-0 chat completion and returns its text", async () => {
    const srv = await startServer(() => ({
      status: 200,
      body: JSON.stringify({ choices: [{ message: { content: "  drafted text  " } }] }),
    }));
    try {
      const { client } = createOpenAiCompatibleClient({
        baseUrl: srv.url,
        apiKey: "sk-secret",
        model: "model-x",
      });
      await expect(client("hello")).resolves.toBe("  drafted text  ");
      expect(srv.requests).toHaveLength(1);
      expect(srv.requests[0]!.url).toBe("/v1/chat/completions");
      expect(srv.requests[0]!.auth).toBe("Bearer sk-secret");
      const body = JSON.parse(srv.requests[0]!.body);
      expect(body.model).toBe("model-x");
      expect(body.temperature).toBe(0);
      expect(body.messages).toEqual([{ role: "user", content: "hello" }]);
    } finally {
      srv.close();
    }
  });

  test("surfaces the status without echoing the key", async () => {
    const srv = await startServer(() => ({ status: 429, body: "slow down" }));
    try {
      const { client } = createOpenAiCompatibleClient({
        baseUrl: srv.url,
        apiKey: "sk-secret",
        model: "model-x",
      });
      const error = await client("hello").catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("429");
      expect((error as Error).message).not.toContain("sk-secret");
    } finally {
      srv.close();
    }
  });

  test("rejects a response with no text", async () => {
    const srv = await startServer(() => ({ status: 200, body: JSON.stringify({ choices: [] }) }));
    try {
      const { client } = createOpenAiCompatibleClient({
        baseUrl: srv.url,
        apiKey: "k",
        model: "m",
      });
      await expect(client("hello")).rejects.toThrow(/no text/);
    } finally {
      srv.close();
    }
  });
});

describe("command client — the harness transport", () => {
  test("pipes the prompt to stdin and returns stdout", async () => {
    const { client } = createCommandClient({
      command: process.execPath,
      args: ["-e", "process.stdin.on('data',d=>process.stdout.write('ECHO:'+d))"],
      timeoutMs: 10_000,
    });
    await expect(client("hi")).resolves.toBe("ECHO:hi");
  });

  test("a non-zero exit is an error, with stderr carried", async () => {
    const { client } = createCommandClient({
      command: process.execPath,
      args: ["-e", "process.stderr.write('boom'); process.exit(3)"],
      timeoutMs: 10_000,
    });
    await expect(client("hi")).rejects.toThrow(/exited 3.*boom/s);
  });

  test("a missing executable fails to start rather than hanging", async () => {
    const { client } = createCommandClient({ command: "/definitely/not/a/binary", timeoutMs: 10_000 });
    await expect(client("hi")).rejects.toThrow(/failed to start/);
  });
});
