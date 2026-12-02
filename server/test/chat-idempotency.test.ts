import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issueCookie } from "../src/auth.ts";
import { createApp } from "../src/http.ts";
import { makeHob, text, type TestHob } from "./helpers.ts";

const direct = "/api/assistants/hob/messages";
const topic = "/api/assistants/hob/topics/tp-test/messages";
const group = "/api/groups/hob/messages";
const at = "2026-01-01T00:00:00.000Z";

describe("聊天消息幂等", () => {
  let hob: TestHob;
  let post: (path: string, body: object, key?: string) => Promise<Response>;
  beforeEach(() => {
    hob = makeHob({}, { memory: "off" });
    const { store, scriptTools, config } = hob.runtime;
    // 假模型只回文字，不需要脚本工具的本地 HTTP 服务。
    vi.spyOn(scriptTools, "start").mockResolvedValue(undefined);
    store.saveAssistantTopic({ id: "tp-test", assistantId: "hob", name: "测试", createdBy: "user", createdAt: at });
    store.saveGroup({ id: "hob", name: "测试群", purpose: "测试", ownerId: "hob", members: ["hob"], replyMode: "owner", createdAt: at });
    const app = createApp(hob.runtime, { home: hob.home });
    const cookie = `hob=${issueCookie(config)}`;
    post = async (path, body, key) => app.request(path, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", ...(key !== undefined ? { "Idempotency-Key": key } : {}) },
      body: JSON.stringify(body),
    });
  });
  afterEach(() => { hob.close(); vi.restoreAllMocks(); });

  it.each([direct, topic, group])("%s 并发和事后重试只写一条用户消息、只调用一次模型", async (path) => {
    const { router, groups } = hob.runtime;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const pause = async () => { entered.resolve(); await release.promise; };
    // 暂停真正的 send；重试进入 HTTP 处理时，首个请求仍拿不到 item。
    const realSend = router.send.bind(router);
    const realGroupSend = groups.send.bind(groups);
    const send = path === group
      ? vi.spyOn(groups, "send").mockImplementationOnce(async (...args) => { await pause(); return realGroupSend(...args); })
      : vi.spyOn(router, "send").mockImplementationOnce(async (...args) => { await pause(); return realSend(...args); });
    hob.faux.setResponses([text("收到")]);
    const body = { text: "你好", quote: { itemId: "origin", text: "原话" }, files: [] };
    const first = post(path, body, "same");
    await entered.promise;
    const retry = post(path, { ...body, clientMessageId: "same" });
    try {
      expect((await post(path, { ...body, text: "改过" }, "same")).status).toBe(409);
      expect(send).toHaveBeenCalledTimes(1);
    } finally { release.resolve(); }
    const [created, repeated] = await Promise.all([first, retry]);
    const original = await created.json();
    expect(created.status).toBe(202);
    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toEqual(original);
    // 字段顺序不影响实际载荷，三个位置的键也能彼此重放。
    const replay = await post(path, { quote: { text: "原话", itemId: "origin" }, text: "你好", idempotencyKey: "same" });
    expect(replay.status).toBe(200);
    expect(replay.headers.get("Idempotency-Replayed")).toBe("true");
    expect(await replay.json()).toEqual(original);
    for (const changed of [{ text: "另一句" }, { quote: { itemId: "another", text: "原话" } }, { quote: { itemId: "origin", text: "别的引用" } }, { files: ["a"] }]) {
      expect((await post(path, { ...body, ...changed }, "same")).status).toBe(409);
    }
    const place = path === topic ? { topicId: "tp-test" } : path === group ? { groupId: "hob" } : undefined;
    await router.waitIdle("hob", 5000, place);
    const items = path === group ? groups.items("hob").items : router.items("hob", {}, place).items;
    expect(items.filter((item) => item.kind === "user")).toEqual([original.item]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(hob.faux.state.callCount).toBe(1);
  });

  it("同一个键按助手、话题和群隔离；没给键时连续发两次「继续」都有各自的回合", async () => {
    const { store, router } = hob.runtime;
    store.saveAssistant({ ...store.assistant("hob")!, id: "ops", name: "运维", primary: false });
    store.saveAssistantTopic({ ...store.assistantTopic("hob", "tp-test")!, id: "tp-other" });
    store.saveGroup({ ...store.group("hob")!, id: "team" });
    hob.faux.setResponses(Array.from({ length: 9 }, () => text("收到")));
    const directIds: string[] = [];
    for (const path of [direct, topic, group, topic.replace("tp-test", "tp-other"), direct.replace("hob", "ops"), "/api/groups/team/messages"]) {
      const response = await post(path, { text: "继续", clientMessageId: "same", idempotencyKey: "same" }, "same");
      expect(response.status).toBe(202);
      if (path === direct) directIds.push((await response.json()).item.id);
    }
    for (const key of [undefined, undefined, "new"]) {
      await router.waitIdle("hob");
      const next = await post(direct, { text: "继续" }, key);
      expect(next.status).toBe(202);
      directIds.push((await next.json()).item.id);
    }
    await Promise.all([
      router.waitIdle("hob"), router.waitIdle("ops"),
      ...["tp-test", "tp-other"].map((topicId) => router.waitIdle("hob", 5000, { topicId })),
      ...["hob", "team"].map((groupId) => router.waitIdle("hob", 5000, { groupId })),
    ]);
    expect(new Set(directIds).size).toBe(4);
    expect(router.items("hob").items.filter((item) => item.kind === "user")).toHaveLength(4);
    for (const gid of ["hob", "team"]) expect(store.groupItems(gid).filter((item) => item.kind === "user")).toHaveLength(1);
    expect(hob.faux.state.callCount).toBe(9);
  });

  it("拒绝矛盾、空白或非文字的键；消息校验和会话发送失败都可以用原键重试", async () => {
    const send = vi.spyOn(hob.runtime.router, "send");
    for (const [fields, header] of [
      [{ clientMessageId: "different" }, "key"], [{ idempotencyKey: "different" }, "key"],
      [{ clientMessageId: "key", idempotencyKey: "other" }, undefined],
      [{ clientMessageId: 1 }, undefined], [{ idempotencyKey: null }, undefined], [{}, " "],
    ] as const) expect((await post(topic, { text: "继续", ...fields }, header)).status).toBe(400);
    expect((await post(topic, { text: "  " }, "key")).status).toBe(400);
    expect((await post(topic, { text: "继续", quote: {} }, "key")).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
    const stored = hob.runtime.store.assistantTopic("hob", "tp-test")!;
    hob.runtime.store.saveAssistantTopic({ ...stored, closedAt: at });
    const files = ["a.txt", "b.txt"].map((name) => join(hob.home, name));
    for (const file of files) writeFileSync(file, "附件");
    expect((await post(topic, { files }, "key")).status).toBe(400);
    hob.runtime.store.saveAssistantTopic(stored);
    send.mockRejectedValueOnce(new Error("暂时无法写入"));
    expect((await post(topic, { files }, "key")).status).toBe(500);
    hob.faux.setResponses([text("收到")]);
    const ok = await post(topic, { files }, "key");
    expect(ok.status).toBe(202);
    expect((await ok.json()).item).toMatchObject({ text: "", files });
    expect((await post(topic, { files: [...files].reverse() }, "key")).status).toBe(409);
    await hob.runtime.router.waitIdle("hob", 5000, { topicId: "tp-test" });
    expect(send).toHaveBeenCalledTimes(3);
    expect(hob.faux.state.callCount).toBe(1);
  });

  it("回执从发送成功起保留十分钟，到期后允许新发送", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const item = { kind: "user" as const, id: "first", at, text: "原文" };
    const release = Promise.withResolvers<typeof item>();
    const send = vi.spyOn(hob.runtime.router, "send").mockReturnValueOnce(release.promise)
      .mockResolvedValue({ ...item, id: "next" });
    const first = post(direct, { text: "原文" }, "key");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    clock.mockReturnValue(now + 20 * 60_000);
    const retry = post(direct, { text: "原文" }, "key");
    expect((await post(direct, { text: "冲突" }, "key")).status).toBe(409);
    release.resolve(item);
    expect((await first).status).toBe(202);
    expect((await retry).status).toBe(200);
    clock.mockReturnValue(now + 30 * 60_000 - 1);
    expect((await post(direct, { text: "原文" }, "key")).status).toBe(200);
    clock.mockReturnValue(now + 30 * 60_000);
    expect((await (await post(direct, { text: "新消息" }, "key")).json()).item.id).toBe("next");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("在途发送失败时两个请求都得到错误，下次用原键重新发送", async () => {
    const gate = Promise.withResolvers<never>();
    const send = vi.spyOn(hob.runtime.router, "send").mockReturnValueOnce(gate.promise);
    const body = { text: "继续", clientMessageId: "retry" };
    const first = post(topic, body);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const retry = post(topic, body);
    expect((await post(topic, { ...body, text: "另一句" })).status).toBe(409);
    gate.reject(new Error("暂时无法受理"));
    const failed = await Promise.all([first, retry]);
    expect(failed.map((res) => res.status)).toEqual([500, 500]);
    expect(send).toHaveBeenCalledTimes(1);
    hob.faux.setResponses([text("收到")]);
    expect((await post(topic, body)).status).toBe(202);
    await hob.runtime.router.waitIdle("hob", 5000, { topicId: "tp-test" });
    expect(send).toHaveBeenCalledTimes(2);
    expect(hob.faux.state.callCount).toBe(1);
  });

  it("回执满了先淘汰最早完成的，保留在途请求", async () => {
    const item = { kind: "user" as const, id: "item", at, text: "原文" };
    const release = Promise.withResolvers<typeof item>();
    const send = vi.spyOn(hob.runtime.router, "send").mockReturnValueOnce(release.promise).mockResolvedValue(item);
    const request = (key: string) => post(direct, { text: "原文" }, key);
    const pending = request("pending");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    for (let i = 0; i <= 1024; i++) expect((await request(String(i))).status).toBe(202);
    expect((await request("1")).status).toBe(200);
    expect((await request("0")).status).toBe(202);
    const retry = request("pending");
    expect((await post(direct, { text: "冲突" }, "pending")).status).toBe(409);
    release.resolve(item);
    expect((await pending).status).toBe(202);
    expect((await retry).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1027);
  });
});
