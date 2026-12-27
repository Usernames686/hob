import { writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyLengthReplyError } from "../src/router.ts";
import { readSessionTail } from "../src/session-tail.ts";

describe("session tail and empty length replies", () => {
  it("reads assistant and compaction timestamps from the tail", () => {
    const file = join(mkdtempSync(join(tmpdir(), "hob-tail-")), "session.jsonl");
    writeFileSync(file, [
      JSON.stringify({ type: "message", timestamp: "2026-12-27T00:00:00.000Z", message: { role: "assistant" } }),
      JSON.stringify({ type: "compaction", timestamp: "2026-12-27T01:00:00.000Z" }),
    ].join("\n") + "\n");
    expect(readSessionTail(file)).toEqual({ lastAssistantAt: Date.parse("2026-12-27T00:00:00.000Z"), lastCompactionAt: Date.parse("2026-12-27T01:00:00.000Z") });
  });

  it("surfaces a length stop with no visible text", () => {
    expect(emptyLengthReplyError({ stopReason: "length", content: [{ type: "thinking", thinking: "internal" }] })).toContain("未输出正文");
    expect(emptyLengthReplyError({ stopReason: "length", content: [{ type: "toolCall", id: "1", name: "read", arguments: {} }] })).toBeUndefined();
    expect(emptyLengthReplyError({ stopReason: "length", content: [{ type: "text", text: "done" }] })).toBeUndefined();
  });
});
