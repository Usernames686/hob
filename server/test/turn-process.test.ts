import { describe, expect, it } from "vitest";
import { deriveItems } from "../src/router.ts";
import { extractTurnProcess } from "../src/transcript.ts";

const message = (role: string, timestamp: string, content: unknown, extra: Record<string, unknown> = {}) => ({
  type: "message", id: `${role}-${timestamp}`, timestamp, message: { role, timestamp, content, ...extra },
});

describe("turn process", () => {
  it("computes wall duration from the turn start when no tool duration is supplied", () => {
    const entries = [
      message("user", "2026-12-27T00:00:00.000Z", "检查项目"),
      message("assistant", "2026-12-27T00:00:05.000Z", [{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } }]),
      message("toolResult", "2026-12-27T00:00:08.000Z", [{ type: "text", text: "ok" }], { toolCallId: "c1" }),
      message("assistant", "2026-12-27T00:00:09.000Z", [{ type: "text", text: "完成" }]),
    ] as any[];
    expect(extractTurnProcess(entries, "a-2")[0]?.durationMs).toBe(8_000);
  });

  it("extracts an unfinished latest turn and marks assistant messages with tools", () => {
    const entries = [
      message("user", "2026-12-27T00:00:00.000Z", "开始"),
      message("assistant", "2026-12-27T00:00:02.000Z", [{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "pwd" } }]),
    ] as any[];
    expect(extractTurnProcess(entries)).toMatchObject([{ id: "c2", kind: "tool", running: true }]);
    const complete = [
      ...entries,
      message("toolResult", "2026-12-27T00:00:04.000Z", [{ type: "text", text: "/work" }], { toolCallId: "c2" }),
      message("assistant", "2026-12-27T00:00:05.000Z", [{ type: "text", text: "好了" }]),
    ];
    expect(deriveItems(complete).at(-1)).toMatchObject({ kind: "assistant", hasProcess: true });
  });
});
