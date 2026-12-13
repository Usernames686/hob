import type { Context } from "hono";
import type { Item, SendMessageBody } from "../../shared/types.ts";

import { MessageReceipts, fingerprint } from "./message-receipts.ts";
import { t } from "../../shared/i18n.ts";
import type { HobRuntime } from "./runtime.ts";
import type { CreateAssistantTopicResult } from "./assistant-topics.ts";
import { newId } from "./ids.ts";

interface MessageRequest {
  text?: unknown;
  files?: unknown;
  quote?: { itemId?: unknown; text?: unknown } | null;
  clientMessageId?: unknown;
  idempotencyKey?: unknown;
}

function requestKey(c: Context, raw: MessageRequest | null) {
  const keys = [c.req.header("Idempotency-Key"), raw?.clientMessageId, raw?.idempotencyKey].filter((key) => key !== undefined);
  if (keys.some((key) => typeof key !== "string" || !key.trim())) return { error: "幂等键必须是非空字符串" };
  if (new Set(keys).size > 1) return { error: "请求中的幂等键不一致" };
  return { clientMessageId: keys[0] as string | undefined };
}

const uncertain = () => t("原消息已回退或受理结果不明，请核对对话后重新发送。");

/** 三个发送接口共用同一份受理逻辑。只有显式带键才算重试，连续两句相同的话各自发送。 */
export function createChatMessageSender(runtime?: HobRuntime, receipts = new MessageReceipts(runtime?.home)) {
  const sending = new Map<string, { payload: string; item: Promise<Item> }>();
  const transient = new Map<string, Item>();

  return async (c: Context, conversation: string[], send: (body: SendMessageBody) => Promise<Item>) => {
    const raw = await c.req.json<MessageRequest>().catch(() => null);
    const { clientMessageId, error } = requestKey(c, raw);
    if (error) return c.json({ error }, 400);

    const text = typeof raw?.text === "string" ? raw.text.trim() : "";
    const files = Array.isArray(raw?.files) ? raw.files.filter((file): file is string => typeof file === "string" && !!file) : [];
    if (!text && !files.length) return c.json({ error: "消息内容为空" }, 400);
    const body: SendMessageBody = { text };
    const quote = raw?.quote;
    if (quote !== undefined) {
      if (typeof quote?.itemId !== "string" || typeof quote?.text !== "string") return c.json({ error: "引用的消息无效：要 itemId 和 text" }, 400);
      body.quote = { itemId: quote.itemId, text: quote.text };
    }
    if (files.length) body.files = files;
    if (!clientMessageId) return c.json({ item: await send(body) }, 202);

    // 键和会话分段编码；正文按实际发给助手的字段比较，附件顺序也算在内。
    const key = fingerprint(JSON.stringify([...conversation, clientMessageId]));
    const payload = fingerprint(JSON.stringify(body));
    const findMessage = (itemId?: string) => {
      const local = transient.get(key);
      if (!runtime || local) return local;
      const [type, id, , topicId] = conversation;
      const items = type === "group" ? runtime.store.groupItems(id) : runtime.router.messageHistory(id, topicId ? { topicId } : undefined);
      const startedAt = receipts.get(key)?.startedAt ?? 0;
      return items.findLast(row => row.kind === "user" && row.clientMessageId === clientMessageId &&
        (itemId ? itemId === row.id : Date.parse(row.at) >= startedAt && row.text === body.text &&
          row.quote?.itemId === body.quote?.itemId && row.quote?.text === body.quote?.text &&
          JSON.stringify(row.files ?? []) === JSON.stringify(files)));
    };
    const previous = sending.get(key) ?? receipts.get(key);
    if (previous) {
      if (previous.payload !== payload) return c.json({ error: "同一幂等键已用于不同的消息" }, 409);
      const item = "item" in previous ? await previous.item : findMessage(previous.itemId);
      if (!item) return c.json({ error: uncertain() }, 409);
      if (!("item" in previous) && !previous.itemId) receipts.record(key, payload, item.id);
      c.header("Idempotency-Replayed", "true");
      return c.json({ item }, 200);
    }

    transient.delete(key);
    // 先留在途标记。即使进程在写入消息和完成回执之间退出，重试也先核对原会话。
    receipts.record(key, payload);
    const pending = Promise.resolve().then(() => send({ ...body, clientMessageId })).catch(error => {
      const saved = findMessage();
      if (saved) return saved;
      receipts.forget(key);
      throw error;
    });
    sending.set(key, { payload, item: pending });
    try {
      const item = await pending;
      receipts.record(key, payload, item.id);
      if (!runtime || item.kind !== "user" || !item.clientMessageId) {
        if (transient.size >= 1024) transient.delete(transient.keys().next().value!);
        transient.set(key, item);
      }
      return c.json({ item }, 202);
    } finally {
      sending.delete(key);
    }
  };
}

/** 创建和首条消息共用一次受理。预留内部编号，使崩溃后的重试能直接核对原话题。 */
export function createTopicSender(runtime: HobRuntime, receipts: MessageReceipts) {
  const creating = new Map<string, { payload: string; result: Promise<CreateAssistantTopicResult> }>();
  return async (c: Context, aid: string) => {
    const raw = await c.req.json<MessageRequest & { title?: unknown; cwd?: unknown }>().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return c.json({ error: t("话题参数无效") }, 400);
    const { clientMessageId, error } = requestKey(c, raw);
    if (error) return c.json({ error }, 400);
    const { title, cwd, text, quote, files } = raw;
    const input = { title, cwd, text, quote, files };
    if (!clientMessageId) return c.json(await runtime.assistantTopics.create(aid, input), 201);
    const key = fingerprint(JSON.stringify(["new-topic", aid, clientMessageId]));
    const payload = fingerprint(JSON.stringify({ ...input, quote: quote ? { itemId: quote.itemId, text: quote.text } : quote }));
    const previous = creating.get(key) ?? receipts.get(key);
    if (previous) {
      if (previous.payload !== payload) return c.json({ error: "同一幂等键已用于不同的消息" }, 409);
      let result: CreateAssistantTopicResult;
      if ("result" in previous) result = await previous.result;
      else {
        const { topicId, itemId } = previous;
        if (!topicId || !runtime.store.assistantTopic(aid, topicId)) return c.json({ error: uncertain() }, 409);
        const topic = runtime.assistantTopics.summary(aid, topicId);
        const hasMessage = (typeof text === "string" && text.trim()) || (Array.isArray(files) && files.some(f => typeof f === "string" && f));
        const item = hasMessage ? runtime.router.messageHistory(aid, { topicId }).find(row =>
          row.kind === "user" && row.clientMessageId === clientMessageId && (!itemId || itemId === row.id)) : undefined;
        if (hasMessage && !item) return c.json({ error: uncertain() }, 409);
        if (itemId === undefined) receipts.record(key, payload, item?.id ?? "", topicId);
        result = { topic, item };
      }
      c.header("Idempotency-Replayed", "true");
      return c.json(result, 200);
    }
    const topicId = newId("tp-");
    receipts.record(key, payload, undefined, topicId);
    const result = runtime.assistantTopics.create(aid, { ...input, clientMessageId }, topicId).catch(error => {
      if (!runtime.store.assistantTopic(aid, topicId)) receipts.forget(key);
      throw error;
    });
    creating.set(key, { payload, result });
    try {
      const created = await result;
      receipts.record(key, payload, created.item?.id ?? "", topicId);
      return c.json(created, 201);
    } finally {
      creating.delete(key);
    }
  };
}
