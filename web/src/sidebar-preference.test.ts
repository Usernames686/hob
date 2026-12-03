import { afterEach, expect, it, vi } from "vitest";

function stubBrowser(storage: Map<string, string>, innerWidth = 1440) {
  vi.stubGlobal("location", { search: "", hash: "" });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener: () => undefined }), innerWidth });
  vi.stubGlobal("document", { documentElement: { classList: { toggle: () => undefined }, style: {} } });
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
}

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it("收起右栏退出云桌面展开和页面栈，再展开回到首页", async () => {
  const storage = new Map<string, string>();
  stubBrowser(storage);
  const store = await import("./store.ts");
  store.showNowWide();
  store.openRoutine("routine");
  store.openNewRoutine();
  store.collapsePanel();
  expect(store.getState()).toMatchObject({ collapsed: true, nowWide: false, panelStack: [] });
  store.expandPanel();
  expect(store.getState()).toMatchObject({ collapsed: false, nowWide: false, panelStack: [] });
});

it("左栏偏好保存、恢复并保留其他界面偏好", async () => {
  const storage = new Map([["hob.ui", JSON.stringify({ other: 42 })]]);
  stubBrowser(storage);
  const first = await import("./store.ts");
  expect(first.getState().sideCollapsed).toBe(false);
  first.toggleSideCollapsed();
  expect(JSON.parse(storage.get("hob.ui")!)).toEqual({ other: 42, sideCollapsed: true });
  vi.resetModules();
  const reopened = await import("./store.ts");
  expect(reopened.getState().sideCollapsed).toBe(true);
  reopened.toggleSideCollapsed();
  expect(JSON.parse(storage.get("hob.ui")!).sideCollapsed).toBe(false);
});

it("右栏默认收起，手动展开/收起保存并恢复，临时展开云桌面不覆盖偏好，中屏始终默认收起", async () => {
  const storage = new Map([["hob.ui", JSON.stringify({ other: 7 })]]);
  stubBrowser(storage, 1440);

  const first = await import("./store.ts");
  expect(first.getState().collapsed).toBe(true);

  // 云桌面自动展开只改内存状态，不改持久化偏好
  first.showNowWide();
  expect(first.getState().collapsed).toBe(false);
  expect(JSON.parse(storage.get("hob.ui")!)).toEqual({ other: 7 });

  // 手动展开后持久化，刷新恢复展开
  first.expandPanel();
  expect(JSON.parse(storage.get("hob.ui")!)).toEqual({ other: 7, panelCollapsed: false });
  vi.resetModules();
  const expanded = await import("./store.ts");
  expect(expanded.getState().collapsed).toBe(false);

  // 中等宽度窗口下即使保存了展开偏好也默认收起，避免浮层遮挡对话
  vi.resetModules();
  stubBrowser(storage, 1024);
  const medium = await import("./store.ts");
  expect(medium.getState().collapsed).toBe(true);

  // 手动收起后持久化，刷新恢复收起
  vi.resetModules();
  stubBrowser(storage, 1440);
  const restored = await import("./store.ts");
  restored.collapsePanel();
  expect(JSON.parse(storage.get("hob.ui")!)).toEqual({ other: 7, panelCollapsed: true });
  vi.resetModules();
  const collapsedAgain = await import("./store.ts");
  expect(collapsedAgain.getState().collapsed).toBe(true);
});
