import { closeSync, openSync, readSync, statSync } from "node:fs";

const INITIAL_BYTES = 64 * 1024;
const MAX_BYTES = 1024 * 1024;

export interface SessionTail {
  lastAssistantAt?: number;
  lastCompactionAt?: number;
}

function timestamp(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseChunk(buffer: Buffer): SessionTail {
  const text = buffer.toString("utf8");
  const lines = text.split("\n");
  const result: SessionTail = {};
  for (const line of lines) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line) as { type?: unknown; timestamp?: unknown; message?: { role?: unknown; timestamp?: unknown } };
      const at = timestamp(entry.timestamp) ?? timestamp(entry.message?.timestamp);
      if (entry.type === "message" && entry.message?.role === "assistant" && at !== undefined) result.lastAssistantAt = at;
      if (entry.type === "compaction" && at !== undefined) result.lastCompactionAt = at;
    } catch {
      // A partial first line or a concurrently written final line is ignored.
    }
  }
  return result;
}

/** Read only the tail of a JSONL session for idle checks. */
export function readSessionTail(file: string): SessionTail {
  let size: number;
  try { size = statSync(file).size; } catch { return {}; }
  let bytes = Math.min(INITIAL_BYTES, size);
  while (true) {
    let buffer: Buffer;
    try {
      const fd = openSync(file, "r");
      buffer = Buffer.alloc(bytes);
      try { readSync(fd, buffer, 0, bytes, size - bytes); }
      finally { closeSync(fd); }
    } catch {
      return {};
    }
    const tail = parseChunk(buffer);
    if (size <= bytes || (tail.lastAssistantAt !== undefined || tail.lastCompactionAt !== undefined) || bytes >= MAX_BYTES) return tail;
    bytes = Math.min(bytes * 2, size, MAX_BYTES);
  }
}
