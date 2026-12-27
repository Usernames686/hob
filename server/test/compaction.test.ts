import { describe, expect, it, vi } from "vitest";
import { compactionSettingsForWindow, createReadToolOutputTool, pruneSmartContext } from "../src/compaction.ts";
import { IDLE_COMPACTION_IDLE_MS, IDLE_COMPACTION_TOKEN_THRESHOLD } from "../src/router.ts";
import { makeHob, text } from "./helpers.ts";

describe("lean smart compaction", () => {
  it("scales reserve and recent-token settings with the model window", () => {
    expect(compactionSettingsForWindow(100_000)).toMatchObject({ reserveTokens: 16_384, keepRecentTokens: 20_000 });
    expect(compactionSettingsForWindow(200_000)).toMatchObject({ reserveTokens: 30_000, keepRecentTokens: 40_000 });
    expect(compactionSettingsForWindow(1_000_000)).toMatchObject({ reserveTokens: 32_768, keepRecentTokens: 40_000 });
  });

  it("prunes only bulky old tool output and leaves the recent tail and entries untouched", () => {
    const oldOutput = "原始工具输出 ".repeat(40_000);
    const messages: any[] = [
      { role: "user", content: "旧问题", timestamp: 0 },
      { role: "assistant", content: [{ type: "text", text: "旧答复" }], timestamp: 0 },
      { role: "toolResult", toolCallId: "call-old", toolName: "read", content: [{ type: "text", text: oldOutput }] },
      { role: "user", content: "中间问题", timestamp: 0 },
      { role: "assistant", content: [{ type: "text", text: "中间答复" }], timestamp: 0 },
      { role: "user", content: "最近问题 1", timestamp: 0 },
      { role: "assistant", content: [{ type: "text", text: "最近答复 1" }], timestamp: 0 },
      { role: "user", content: "最近问题 2", timestamp: 0 },
      { role: "assistant", content: [{ type: "text", text: "最近答复 2" }], timestamp: 0 },
    ];
    const original = JSON.stringify(messages);
    const pruned = pruneSmartContext(messages, 100_000);
    expect(JSON.stringify(messages)).toBe(original);
    expect(pruned[2].content[0].text).toContain("已精简工具输出");
    expect(pruned.slice(5)).toEqual(messages.slice(5));
  });

  it("recovers exact slices by toolCallId", async () => {
    const tool = createReadToolOutputTool({ getEntries: () => [{ type: "message", id: "entry", parentId: null, timestamp: "", message: { role: "toolResult", toolCallId: "call-1", toolName: "read", content: [{ type: "text", text: "0123456789" }] } }] as any });
    const result = await tool.execute("read_tool_output", { toolCallId: "call-1", offset: 3, limit: 4 }, undefined, undefined, undefined as any);
    expect(result.content[0]).toMatchObject({ type: "text" });
    expect((result.content[0] as { text: string }).text).toContain("3456");
    expect((result.content[0] as { text: string }).text).toContain("总长 10");
  });

  it("cools down an idle session after a failed compaction", async () => {
    const hob = makeHob({}, { memory: "off" });
    try {
      hob.faux.setResponses([text("旧回复")]);
      await hob.runtime.router.send("hob", { text: "旧消息" });
      await hob.runtime.router.waitIdle("hob");
      const state = await hob.runtime.router.ensure("hob");
      (state as any).lastTurnEndedAt = Date.now() - IDLE_COMPACTION_IDLE_MS - 1;
      vi.spyOn(state.session!, "getContextUsage").mockReturnValue({ tokens: IDLE_COMPACTION_TOKEN_THRESHOLD + 1, contextWindow: 1_000_000, percent: 15 });
      const compact = vi.spyOn(state.session!, "compact").mockRejectedValue(new Error("temporary failure"));
      const now = Date.now();
      await hob.runtime.router.compactIdleSessions(now);
      await hob.runtime.router.compactIdleSessions(now);
      expect(compact).toHaveBeenCalledTimes(1);
    } finally { hob.close(); }
  });
});
