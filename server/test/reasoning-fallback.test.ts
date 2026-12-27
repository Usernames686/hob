import { describe, expect, it } from "vitest";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { clearReasoningFallbackCache, reasoningFallback } from "../src/reasoning-fallback.ts";

const model = { api: "openai-responses", provider: "test", id: "thinker" } as never;
const context = { messages: [] } as never;
const ok = () => ({ role: "assistant" as const, content: [{ type: "text" as const, text: "ok" }], api: "openai-responses" as const, provider: "test", model: "thinker", stopReason: "stop" as const, usage: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 1, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() });

describe("reasoning fallback", () => {
  it("retries without reasoning and caches the rejected model", async () => {
    clearReasoningFallbackCache();
    const seen: unknown[] = [];
    let calls = 0;
    const wrapped = reasoningFallback((_model, _context, options) => {
      seen.push(options);
      calls += 1;
      const stream = createAssistantMessageEventStream();
      stream.end(calls === 1 ? { ...ok(), content: [{ type: "text" as const, text: "400 invalid reasoning_effort" }], stopReason: "error", errorMessage: "400 invalid reasoning_effort" } : ok());
      return stream;
    });
    expect((await wrapped(model, context, { reasoning: "high" } as never).result()).stopReason).toBe("stop");
    expect(seen).toHaveLength(2);
    expect(seen[1]).not.toHaveProperty("reasoning");
    await wrapped(model, context, { reasoning: "high" } as never).result();
    expect(seen).toHaveLength(3);
    expect(seen[2]).not.toHaveProperty("reasoning");
  });

  it("leaves unrelated errors untouched", async () => {
    clearReasoningFallbackCache();
    const wrapped = reasoningFallback(() => { throw new Error("400 invalid temperature"); });
    const result = await wrapped(model, context, { reasoning: "high" } as never).result();
    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("temperature");
  });
});
