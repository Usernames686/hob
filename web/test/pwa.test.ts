import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/store.ts", () => ({ markUpdateReady: () => undefined }));
const { newerBuild, registerServiceWorker } = await import("../src/pwa.ts");

function loadSw(overrides?: { fetch?: ReturnType<typeof vi.fn>; cacheMatch?: ReturnType<typeof vi.fn>; cachePut?: ReturnType<typeof vi.fn> }) {
  const listeners = new Map<string, (event: any) => void>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const existingNotifications: { data?: { url?: string }; close: ReturnType<typeof vi.fn> }[] = [];
  const opened: string[] = [];
  const cacheObj = {
    match: overrides?.cacheMatch ?? vi.fn(async () => undefined),
    put: overrides?.cachePut ?? vi.fn(async () => undefined),
  };
  const fetchMock = overrides?.fetch ?? vi.fn();
  const selfObj = {
    location: { origin: "https://hob.example" },
    addEventListener: (type: string, fn: (event: any) => void) => { listeners.set(type, fn); },
    registration: {
      active: null,
      showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); }),
      getNotifications: vi.fn(async () => existingNotifications),
    },
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => []),
      openWindow: vi.fn(async (url: string) => { opened.push(url); }),
    },
    skipWaiting: vi.fn(async () => undefined),
  };
  const code = readFileSync(resolve(import.meta.dirname, "../public/sw.js"), "utf8");
  vm.runInNewContext(code, {
    self: selfObj,
    URL,
    Response,
    caches: { open: vi.fn(async () => cacheObj), keys: vi.fn(async () => []), delete: vi.fn() },
    fetch: fetchMock,
  });
  return { listeners, shown, existingNotifications, opened, selfObj, fetchMock, cacheObj };
}

describe("newerBuild", () => {
  const page = (src: string) => `<head><script type="module" crossorigin src="${src}"></script></head>`;
  it("服务器上的入口脚本换了才算有新构建", () => {
    expect(newerBuild(page("/assets/index-B.js"), "/assets/index-A.js")).toBe(true);
    expect(newerBuild(page("/assets/index-A.js"), "/assets/index-A.js")).toBe(false);
  });
  it("取不到首页或者自己不是构建出来的页面，不提示", () => {
    expect(newerBuild("", "/assets/index-A.js")).toBe(false);
    expect(newerBuild(page("/assets/index-B.js"), "")).toBe(false);
  });
});

describe("sw.js 通知行为", () => {
  it("不加会话级 tag，即使 payload 含未知 tag 字段也忽略", async () => {
    const { listeners, shown } = loadSw();
    const waitPromises: Promise<unknown>[] = [];
    const push = listeners.get("push")!;

    push({
      data: { json: () => ({ title: "话题 A", body: "第一条", url: "/#/group/g1" }) },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    });
    push({
      data: { json: () => ({ title: "话题 A", body: "第二条", url: "/#/group/g1", tag: "custom-tag" }) },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    });
    await Promise.all(waitPromises);

    expect(shown).toHaveLength(2);
    expect(shown[0]?.options).not.toHaveProperty("tag");
    expect(shown[0]?.options).toMatchObject({ body: "第一条", data: { url: "/#/group/g1" } });
    expect(shown[1]?.options).not.toHaveProperty("tag");
    expect(shown[1]?.options).not.toHaveProperty("renotify");
    expect(shown[1]?.options).toMatchObject({ body: "第二条", data: { url: "/#/group/g1" } });
  });

  it("点开通知时清理同 url 旧通知，不影响其他会话通知", async () => {
    const { listeners, existingNotifications, opened } = loadSw();
    const same1 = { data: { url: "/#/group/g1" }, close: vi.fn() };
    const same2 = { data: { url: "/#/group/g1" }, close: vi.fn() };
    const other = { data: { url: "/#/group/g2" }, close: vi.fn() };
    existingNotifications.push(same1, same2, other);

    const clickedClose = vi.fn();
    const waitPromises: Promise<unknown>[] = [];
    listeners.get("notificationclick")!({
      notification: { close: clickedClose, data: { url: "/#/group/g1" } },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    });
    await Promise.all(waitPromises);

    expect(clickedClose).toHaveBeenCalledTimes(1);
    expect(same1.close).toHaveBeenCalledTimes(1);
    expect(same2.close).toHaveBeenCalledTimes(1);
    expect(other.close).not.toHaveBeenCalled();
    expect(opened).toEqual(["https://hob.example/#/group/g1"]);
  });
});

describe("sw.js 导航防旧缓存 & 桌面端清理 SW", () => {
  it("导航请求使用 cache: no-store 绕过启发式 HTTP 缓存", async () => {
    const fresh = new Response("<html>new</html>", { status: 200 });
    const fetchMock = vi.fn(async () => fresh);
    const cachePut = vi.fn(async () => undefined);
    const { listeners } = loadSw({ fetch: fetchMock, cachePut });
    const responses: Promise<Response>[] = [];

    listeners.get("fetch")!({
      request: { method: "GET", mode: "navigate", url: "https://hob.example/" },
      respondWith: (p: Promise<Response>) => responses.push(p),
    });

    const result = await responses[0]!;
    expect(await result.text()).toBe("<html>new</html>");
    expect(fetchMock).toHaveBeenCalledWith("https://hob.example/", { cache: "no-store", credentials: "same-origin" });
    expect(cachePut).toHaveBeenCalledTimes(1);
  });

  it("桌面客户端不注册 SW，且会注销旧 SW 并清理 hob-shell-* 缓存", async () => {
    const unregister = vi.fn(async () => true);
    const register = vi.fn();
    const deleteCache = vi.fn(async () => true);
    vi.stubGlobal("window", { hobDesktop: {}, addEventListener: vi.fn() });
    vi.stubGlobal("navigator", {
      serviceWorker: {
        register,
        getRegistrations: vi.fn(async () => [{ unregister }]),
      },
    });
    vi.stubGlobal("caches", {
      keys: vi.fn(async () => ["hob-shell-v7", "hob-shell-v8", "hob-share-v1"]),
      delete: deleteCache,
    });
    try {
      registerServiceWorker();
      await Promise.resolve();
      await Promise.resolve();
      expect(register).not.toHaveBeenCalled();
      expect(unregister).toHaveBeenCalledTimes(1);
      expect(deleteCache).toHaveBeenCalledWith("hob-shell-v7");
      expect(deleteCache).toHaveBeenCalledWith("hob-shell-v8");
      expect(deleteCache).not.toHaveBeenCalledWith("hob-share-v1");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
