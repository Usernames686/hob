import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { systemDir } from "./config.ts";

const WINDOW_MS = 10 * 60_000;
const CAPACITY = 1024;

export const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex");

/** 只记录请求指纹和消息位置。正文、引用和附件只从原会话读取。 */
interface Receipt {
  key: string;
  payload: string;
  startedAt: number;
  expiresAt: number;
  itemId?: string;
  topicId?: string;
}

export class MessageReceipts {
  private file?: string;
  private entries = new Map<string, Receipt>();
  private completed = new Set<string>();
  private writes = 0;

  constructor(home?: string) {
    if (!home) return;
    const dir = systemDir(home);
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "message-receipts.jsonl");
    if (!existsSync(this.file)) return;
    for (const line of readFileSync(this.file, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const entry = JSON.parse(line) as Receipt;
        if (typeof entry?.key === "string" && typeof entry.payload === "string" && Number.isFinite(entry.expiresAt)) this.update(entry);
      } catch { /* 忽略崩溃时的末尾半行，保留前面的在途记录。 */ }
    }
    this.compact();
  }

  get(key: string): Receipt | undefined {
    const row = this.entries.get(key);
    return row && row.expiresAt > Date.now() ? row : undefined;
  }

  record(key: string, payload: string, itemId?: string, topicId?: string): void {
    const now = Date.now();
    const startedAt = itemId !== undefined ? this.entries.get(key)?.startedAt ?? now : now;
    this.append({ key, payload, startedAt, expiresAt: now + WINDOW_MS, itemId, topicId });
  }

  forget(key: string): void {
    this.append({ key, payload: "", startedAt: 0, expiresAt: 0 });
  }

  private update(row: Receipt) {
    this.entries.delete(row.key);
    this.completed.delete(row.key);
    if (row.expiresAt <= Date.now()) return;
    this.entries.set(row.key, row);
    if (row.itemId === undefined) return;
    this.completed.add(row.key);
    if (this.completed.size > CAPACITY) {
      const first = this.completed.values().next().value!;
      this.entries.delete(first);
      this.completed.delete(first);
    }
  }

  private append(row: Receipt) {
    if (this.file) appendFileSync(this.file, JSON.stringify(row) + "\n", { mode: 0o600 });
    this.update(row);
    if (++this.writes >= CAPACITY * 2) this.compact();
  }

  private compact() {
    const now = Date.now();
    for (const [key, row] of this.entries) {
      if (row.expiresAt <= now) {
        this.entries.delete(key);
        this.completed.delete(key);
      }
    }
    this.writes = 0;
    if (!this.file) return;
    const tmp = this.file + "." + process.pid + ".tmp";
    const lines = [...this.entries.values()].map(r => JSON.stringify(r) + "\n");
    writeFileSync(tmp, lines.join(""), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
