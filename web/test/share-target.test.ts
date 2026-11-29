import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  consumeIncomingShare, formatSharedText, readShareFromSearch,
} from "../src/share-target.ts";

afterEach(() => vi.unstubAllGlobals());

function cacheStorage() {
  const caches = new Map<string, Map<string, Response>>();
  return {
    async open(name: string) {
      if (!caches.has(name)) caches.set(name, new Map());
      const entries = caches.get(name)!;
      return { put: async (key: string, value: Response) => { entries.set(key, value); } };
    },
    match: async (key: string, { cacheName }: { cacheName: string }) => caches.get(cacheName)?.get(key)?.clone(),
    keys: async () => [...caches.keys()],
    delete: async (name: string) => caches.delete(name),
  };
}

describe("PWA Web Share Target", () => {
  it("manifest 声明了系统分享的文字、链接和文件字段", () => {
    const manifest = JSON.parse(readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
    expect(manifest.share_target).toMatchObject({
      action: "/share-target", method: "POST", enctype: "multipart/form-data",
      params: {
        title: "title", text: "text", url: "url",
        files: [{ name: "files", accept: expect.arrayContaining(["image/*", "application/pdf", "text/*"]) }],
      },
    });
  });

  it("合并标题、正文和链接并去重", () => {
    const title = "好文章", url = "https://example.com/a";
    expect(formatSharedText({ title, text: " 值得一看 ", url })).toBe(`好文章\n值得一看\n${url}`);
    expect(formatSharedText({ title, text: `${title} ${url}`, url })).toBe(`${title} ${url}`);
  });

  it("从查询参数提取分享内容，忽略空分享", () => {
    expect(readShareFromSearch("?title=%E6%96%87%E7%AB%A0&url=https%3A%2F%2Fexample.com")).toEqual({
      title: "文章", url: "https://example.com", files: [],
    });
    expect(readShareFromSearch("?text=+&a=hob")).toBeNull();
  });

  it("读取查询分享后只清理分享字段，保留路由状态", async () => {
    const history = { state: { panel: "home" }, replaceState: vi.fn() };
    vi.stubGlobal("history", history);
    vi.stubGlobal("location", new URL("https://hob.example/share-target?keep=1&text=hello&url=https%3A%2F%2Fexample.com#/home"));
    expect(await consumeIncomingShare()).toEqual({ text: "hello", url: "https://example.com", files: [] });
    expect(history.replaceState).toHaveBeenCalledWith(history.state, "", "/?keep=1#/home");
  });

  it("两次 POST 分享在 SW 升级后仍可各自领取一次，保留同名文件的顺序和内容", async () => {
    const storage = cacheStorage();
    vi.stubGlobal("caches", storage);
    const origin = "https://hob.example";
    type WorkerEvent = { request: Request; respondWith: (p: Promise<Response>) => void }
      | { waitUntil: (p: Promise<unknown>) => void };
    const listeners = new Map<string, (event: WorkerEvent) => void>();
    const self = {
      location: { origin }, clients: { claim: vi.fn() },
      addEventListener: (name: string, handler: (event: WorkerEvent) => void) => listeners.set(name, handler),
    };
    const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
    vm.runInNewContext(sw, { self, caches: storage, crypto, URL, Response });
    async function post(form: FormData) {
      const request = new Request(`${origin}/share-target`, { method: "POST", body: form });
      const respondWith = vi.fn<(p: Promise<Response>) => void>();
      listeners.get("fetch")!({ request, respondWith });
      const response = await respondWith.mock.calls[0]![0];
      expect(response.status).toBe(303);
      return new URL(response.headers.get("location")!);
    }
    const first = new FormData(), second = new FormData();
    first.set("title", " 第一份 ");
    first.set("text", "正文");
    first.set("url", "https://example.com");
    for (const text of ["a", "b"]) first.append("files", new File([text], "note.txt", { type: "text/plain" }));
    second.append("files", new File(["pdf"], "report.pdf", { type: "application/pdf" }));
    const [firstUrl, secondUrl] = await Promise.all([post(first), post(second)]);
    expect(firstUrl.href).not.toBe(secondUrl.href);
    await storage.open("hob-shell-v5");
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    listeners.get("activate")!({ waitUntil });
    await waitUntil.mock.calls[0]![0];
    expect(await storage.keys()).not.toContain("hob-shell-v5");

    vi.stubGlobal("history", { state: null, replaceState: vi.fn() });
    vi.stubGlobal("location", secondUrl);
    const secondPayload = await consumeIncomingShare();
    expect(secondPayload?.files).toMatchObject([{ name: "report.pdf", type: "application/pdf" }]);
    vi.stubGlobal("location", firstUrl);
    const [claimed, repeated] = await Promise.all([consumeIncomingShare(), consumeIncomingShare()]);
    const payloads = [claimed, repeated].filter((payload) => payload !== null);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({
      title: "第一份", text: "正文", url: "https://example.com",
      files: [{ name: "note.txt", type: "text/plain" }, { name: "note.txt", type: "text/plain" }],
    });
    expect(await Promise.all(payloads[0]!.files.map((file) => file.text()))).toEqual(["a", "b"]);
    expect(await storage.keys()).toEqual([]);
  });
});
