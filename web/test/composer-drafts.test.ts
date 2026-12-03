import { localPath } from "../src/outbox.ts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let store: typeof import("../src/store.ts");
let api: typeof import("../src/api.ts").realApi;

beforeEach(async () => {
  vi.stubGlobal("location", { search: "", hash: "" });
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("window", { innerWidth: 1440, matchMedia: () => ({ matches: false, addEventListener() {} }), setTimeout, clearTimeout });
  api = (await import("../src/api.ts")).realApi;
  const mock = (await import("../src/mock.ts")).createMock("s1");
  vi.spyOn(api, "items").mockImplementation(mock.items);
  vi.spyOn(api, "profile").mockImplementation(mock.profile);
  vi.spyOn(api, "groupItems").mockImplementation(mock.groupItems);
  const item = { kind: "user" as const, id: "m", at: "2026-01-01T00:00:00Z", text: "已发送" };
  vi.spyOn(api, "sendMessage").mockResolvedValue({ item });
  vi.spyOn(api, "sendGroupMessage").mockResolvedValue({ item: { ...item, speaker: "user" } });
  store = await import("../src/store.ts");
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

it.each([
  ["assistant", "hob", "/api/assistants/hob/messages"],
  ["topic", "hob@tp-a", "/api/assistants/hob/topics/tp-a/messages"],
  ["group", "group:team", "/api/groups/team/messages"],
])("%s 未送达后重试沿用原请求头、正文和附件；重新发言生成新键", async (kind, key, path) => {
  vi.mocked(api.sendMessage).mockRestore();
  vi.mocked(api.sendGroupMessage).mockRestore();
  vi.spyOn(api, "assistantTopicItems").mockResolvedValue({ items: [], jobs: [], approvals: [], drafts: [], hasMore: false });
  if (kind === "topic") await store.openAssistantTopic("hob", "tp-a");
  else if (kind === "group") await store.selectGroup("team");
  else await store.select("hob");
  const uploaded = vi.spyOn(api, "upload").mockResolvedValue("/uploads/notes.txt");
  const quote = { itemId: "original", text: "引用的话" };
  const requests: RequestInit[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe(path);
    requests.push(init);
    if (requests.length === 1) throw new Error("连接中断");
    return Response.json({ item: { kind: "user", speaker: "user", text: "继续", id: String(requests.length), at: new Date().toISOString() } });
  });
  store.setQuote(quote);
  store.attach([new File(["笔记"], "notes.txt")]);
  store.setText("继续");
  await store.send();
  const [failed] = store.getState().pending[key];
  expect(failed.status).toBe("failed");
  await store.retryPending(failed);
  expect(store.getState().pending[key]).toEqual([]);
  expect(requests).toHaveLength(2);
  for (const request of requests) {
    expect(request.method).toBe("POST");
    expect(new Headers(request.headers).get("Idempotency-Key")).toBe(failed.localId);
    expect(JSON.parse(String(request.body))).toEqual({ text: "继续", quote, files: ["/uploads/notes.txt"], clientMessageId: failed.localId });
  }
  expect(uploaded).toHaveBeenCalledTimes(1);
  await store.send("继续");
  expect(requests).toHaveLength(3);
  const nextId = JSON.parse(String(requests[2].body)).clientMessageId;
  expect(new Headers(requests[2].headers).get("Idempotency-Key")).toBe(nextId);
  expect(nextId).not.toBe(failed.localId);
});

it("助手、同 id 的群和话题分别保留草稿和引用，发送只清当前草稿", async () => {
  const quote = { itemId: "quoted", text: "原话" };
  await store.select("hob");
  store.setText("给助手");
  store.setQuote(quote);
  await store.selectGroup("hob");
  await store.send();
  expect(api.sendGroupMessage).not.toHaveBeenCalled();
  store.setText("给群");
  await store.selectGroup("topic");
  store.setText("给话题");
  store.goHome();

  await store.selectGroup("hob");
  await store.send();
  expect(api.sendGroupMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "给群" });
  await store.select("hob");
  await store.send();
  expect(api.sendMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "给助手", quote });
  await store.selectGroup("topic");
  await store.send();
  expect(api.sendGroupMessage).toHaveBeenCalledWith("topic", { clientMessageId: expect.any(String), text: "给话题" });
  await store.selectGroup("hob");
  await store.send();
  expect(api.sendGroupMessage).toHaveBeenCalledTimes(2);
});

it("切走后才完成的上传留在原话题，另一对话只发送自己输入的文字", async () => {
  const upload = Promise.withResolvers<string>();
  vi.spyOn(api, "upload").mockReturnValue(upload.promise);
  const file = new File(["demo"], "notes.txt");
  await store.selectGroup("topic");
  store.attach([file]);
  await store.select("hob");
  store.setText("另一件事");
  const sending = store.send();
  upload.resolve("/topic/notes.txt");
  await sending;
  expect(api.sendMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "另一件事" });

  await store.selectGroup("topic");
  expect(store.composerDraft(store.getState()).attachments).toMatchObject([{ status: "done", path: "/topic/notes.txt" }]);
  await store.send();
  expect(api.sendGroupMessage).toHaveBeenCalledWith("topic", { clientMessageId: expect.any(String), text: "", files: ["/topic/notes.txt"] });
  expect(api.upload).toHaveBeenCalledExactlyOnceWith(file, { groupId: "topic" });
});

it("从首页给主助手发消息时，只发送首页文字并保留主助手原来的草稿", async () => {
  const quote = { itemId: "m1", text: "稍后回复" };
  vi.spyOn(api, "upload").mockResolvedValue("/hob/draft.txt");
  await store.select("hob");
  store.setText("未写完");
  store.setQuote(quote);
  store.attach([new File(["draft"], "draft.txt")]);
  store.goHome();
  await store.select("hob");
  await store.send("来自首页");
  expect(api.sendMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "来自首页" });
  await store.send();
  expect(api.sendMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "未写完", quote, files: ["/hob/draft.txt"] });
});

it("首页挂载附件并发送时，发给主助手且不覆盖主助手原有的草稿和附件", async () => {
  vi.spyOn(api, "upload").mockImplementation(async (file) => `/hob/${file.name}`);
  store.applyEvent({
    type: "assistant",
    assistant: { id: "hob", name: "Hob", duty: "", sprite: "spark", primary: true, pinned: true, hidden: false, notify: true, createdAt: "2026-01-01T00:00:00Z", unread: 0, busy: false },
  });
  await store.select("hob");
  store.setText("原草稿");
  store.attach([new File(["a"], "old.txt")]);
  store.goHome();

  store.attachHome([new File(["b"], "home.png", { type: "image/png" })]);
  expect(store.getState().homeAttachments).toHaveLength(1);
  await store.sendFromHome("");
  expect(store.getState().homeAttachments).toEqual([]);
  expect(api.sendMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "", files: ["/hob/home.png"] });
  expect(store.composerDraft(store.getState(), "hob").text).toBe("原草稿");
  expect(store.composerDraft(store.getState(), "hob").attachments).toHaveLength(1);
});

it("切走后上传失败，回到原对话发送时用原文件重试", async () => {
  const upload = Promise.withResolvers<string>();
  vi.spyOn(api, "upload").mockReturnValueOnce(upload.promise).mockResolvedValueOnce("/hob/notes.txt");
  const file = new File(["notes"], "notes.txt");
  await store.select("hob");
  store.attach([file]);
  await store.select("page");
  upload.reject(new Error("offline"));
  await store.select("hob");
  expect(store.composerDraft(store.getState()).attachments).toMatchObject([{ status: "failed" }]);
  await store.send();
  expect(api.upload).toHaveBeenNthCalledWith(2, file, { assistantId: "hob" });
  expect(api.sendMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "", files: ["/hob/notes.txt"] });
});

it("归档会话移除它的草稿，退出登录清理其余草稿", async () => {
  vi.spyOn(api, "logout").mockResolvedValue();
  await store.selectGroup("team");
  store.setText("群草稿");
  await store.select("hob");
  store.setText("助手草稿");
  store.applyEvent({ type: "group_removed", id: "team" });
  expect(store.composerDraft(store.getState()).text).toBe("助手草稿");
  await store.selectGroup("team");
  expect(store.composerDraft(store.getState()).text).toBe("");
  await store.logout();
  await store.select("hob");
  expect(store.composerDraft(store.getState()).text).toBe("");
});

it("系统分享始终发给主助手，即使等待时间线时切走；首页附件仍可发送", async () => {
  store.applyEvent({ type: "assistant", assistant: {
    id: "hob", name: "Hob", duty: "", sprite: "hob", primary: true, pinned: true, hidden: false,
    notify: true, createdAt: "2026-01-01T00:00:00Z", unread: 0, busy: false,
  } });
  vi.spyOn(api, "upload").mockImplementation(async (file) => `/hob/${file.name}`);
  const history = Promise.withResolvers<Awaited<ReturnType<typeof api.items>>>();
  vi.mocked(api.items).mockReturnValueOnce(history.promise);
  store.attachHome([new File(["home"], "home.txt")]);
  const sending = store.sendFromHome("分享", [new File(["shared"], "share.txt")]);
  await store.selectGroup("team");
  history.resolve({ items: [], drafts: [], approvals: [], jobs: [], hasMore: false });
  await sending;
  expect(api.sendMessage).toHaveBeenCalledWith("hob", { clientMessageId: expect.any(String), text: "分享", files: ["/hob/share.txt"] });
  expect(store.getState().gsel).toBe("team");
  expect(store.getState().homeAttachments).toMatchObject([{ path: "/hob/home.txt", status: "done" }]);
});

it("助手话题回退只刷新该话题一次，离开后还原的文字留在原话题", async () => {
  const topic = { id: "tp-a", assistantId: "hob", name: "A", createdBy: "user", createdAt: "2026-01-01T00:00:00Z", unread: 0, busy: false };
  store.applyEvent({ type: "assistant_topic", topic });
  const timeline = vi.spyOn(api, "assistantTopicItems").mockResolvedValue({ items: [], drafts: [], approvals: [], jobs: [], hasMore: false });
  await store.openAssistantTopic("hob", topic.id);
  const response = Promise.withResolvers<Awaited<ReturnType<typeof api.rewindAssistantTopic>>>();
  vi.spyOn(api, "rewindAssistantTopic").mockReturnValue(response.promise);
  const request = store.rewindConversation({ kind: "topic", id: topic.id }, "m");
  await store.select("hob");
  store.setText("主对话草稿");
  timeline.mockClear();
  store.applyEvent({ type: "conversation-rewound", target: "assistant", id: "hob", topicId: topic.id });
  response.resolve({ ok: true, removedCount: 1, restoredText: "恢复的消息" });
  await request;
  expect(api.rewindAssistantTopic).toHaveBeenCalledExactlyOnceWith("hob", topic.id, "m");
  expect(timeline).toHaveBeenCalledExactlyOnceWith("hob", topic.id);
  expect(store.composerDraft(store.getState()).text).toBe("主对话草稿");
  expect(store.composerDraft(store.getState(), store.assistantSessionKey("hob", topic.id)).text).toBe("恢复的消息");
});

it("回退期间重新打开对话且只收到其他话题的推送，也能刷新旧时间线", async () => {
  const empty = { items: [], approvals: [], jobs: [], drafts: [], hasMore: false };
  const item = { kind: "user" as const, id: "cut", at: "2026-01-01T00:00:00Z", text: "原文" };
  const timeline = vi.mocked(api.items).mockResolvedValue({ ...empty, items: [item] });
  await store.select("hob");
  const response = Promise.withResolvers<Awaited<ReturnType<typeof api.rewindAssistant>>>();
  vi.spyOn(api, "rewindAssistant").mockReturnValue(response.promise);
  const rewind = store.rewindConversation({ kind: "assistant", id: "hob" }, item.id);
  store.goHome();
  await store.openAssistantMain("hob");
  store.applyEvent({ type: "conversation-rewound", target: "assistant", id: "hob", topicId: "other" });
  expect(store.getState().items.hob).toEqual([item]);

  timeline.mockResolvedValue(empty);
  response.resolve({ ok: true, removedCount: 1, restoredText: item.text });
  await rewind;
  expect(store.getState().items.hob).toEqual([]);
  expect(store.composerDraft(store.getState()).text).toBe(item.text);
});

it("主对话、群和群话题各自调用回退接口，并恢复到各自输入框", async () => {
  const group = { id: "team", ownerId: "hob", name: "Team", purpose: "", members: ["hob"], busy: [], unread: 0, createdAt: "2026-01-01T00:00:00Z" };
  store.applyEvent({ type: "group", group });
  store.applyEvent({ type: "group", group: { ...group, id: "topic", parentId: "team" } });
  for (const [kind, id, method, key] of [
    ["assistant", "hob", "rewindAssistant", "hob"],
    ["group", "team", "rewindGroup", "group:team"],
    ["group", "topic", "rewindGroupTopic", "group:topic"],
  ] as const) {
    const spy = vi.spyOn(api, method).mockResolvedValue({ ok: true, removedCount: 2, restoredText: id });
    await store.rewindConversation({ kind, id }, "m");
    expect(spy).toHaveBeenCalledExactlyOnceWith(id, "m");
    expect(store.composerDraft(store.getState(), key).text).toBe(id);
  }
});

it("releases removed uploads once, including late results and an image still open in the viewer", async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValueOnce("blob:removed").mockReturnValueOnce("blob:viewed");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const late = Promise.withResolvers<string>();
  vi.spyOn(api, "upload").mockReturnValueOnce(late.promise).mockResolvedValueOnce("/hob/viewed.png");
  await store.select("hob");
  const file = new File(["image"], "demo.png");
  store.attach([file]);
  const [removed] = store.composerDraft(store.getState()).attachments;
  store.removeAttachment(removed.id);
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:removed");
  late.resolve("/hob/removed.png");
  await late.promise;
  expect(store.localImage("/hob/removed.png")).toBeUndefined();

  store.attach([file]);
  await Promise.resolve();
  const [viewed] = store.composerDraft(store.getState()).attachments;
  store.openFilePreview(viewed.path!);
  store.removeAttachment(viewed.id);
  expect(store.localImage(localPath(viewed))).toBeUndefined();
  expect(store.localImage(viewed.path!)).toBe("blob:viewed");
  expect(revoke).toHaveBeenCalledTimes(1);
  store.closeImageViewer();
  expect(revoke.mock.calls).toEqual([["blob:removed"], ["blob:viewed"]]);
  expect(store.localImage(viewed.path!)).toBeUndefined();
});

it("releases outbox previews on realtime acknowledgement, discard, and logout", async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValueOnce("blob:sent").mockReturnValueOnce("blob:failed").mockReturnValueOnce("blob:logout");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(api, "upload").mockResolvedValue("/hob/sent.png");
  vi.spyOn(api, "logout").mockResolvedValue();
  const ack = Promise.withResolvers<Awaited<ReturnType<typeof api.sendMessage>>>();
  vi.mocked(api.sendMessage).mockReturnValueOnce(ack.promise).mockRejectedValueOnce(new Error("offline"));
  await store.select("hob");
  const file = new File(["image"], "sent.png");
  store.attach([file]);
  const photo = { kind: "user" as const, id: "server-photo", at: new Date().toISOString(), text: "", files: ["/hob/sent.png"] };
  const posting = store.send();
  await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
  store.applyEvent({ type: "item", assistantId: "hob", item: photo });
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:sent");
  ack.resolve({ item: photo });
  await posting;
  expect(revoke).toHaveBeenCalledTimes(1);

  store.attach([file]);
  await store.send();
  const [failed] = store.getState().pending.hob;
  expect(failed.status).toBe("failed");
  expect(store.localImage("/hob/sent.png")).toBe("blob:failed");
  store.discardPending(failed);
  expect(revoke).toHaveBeenCalledWith("blob:failed");
  store.attach([file]);
  await store.logout();
  expect(revoke.mock.calls).toEqual([["blob:sent"], ["blob:failed"], ["blob:logout"]]);
  expect(store.getState()).toMatchObject({ pending: {}, items: {}, groupProfiles: {}, sidebarFiles: {}, delegations: {}, steps: {}, worklog: null, viewer: null });
});
