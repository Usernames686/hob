import { EventEmitter } from "node:events";
import { app, type BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { DesktopTrayStatus } from "../../web/src/desktop-bridge.ts";
import { createShortcutBinding, normalizeDesktopPrefs, normalizeGlobalShortcut } from "../src/prefs.ts";
import { buildTrayMenuItems, formatTraySummary, sanitizeTrayStatus } from "../src/tray.ts";
import { watchWindowResources } from "../src/window-resources.ts";

vi.mock("electron", () => ({ app: new EventEmitter() }));

describe("window resources", () => {
  function track(initiallyHidden = false) {
    const clearCache = vi.fn().mockResolvedValue(undefined);
    const throttle = vi.fn(), persist = vi.fn();
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, isVisible: () => false,
      webContents: { isDestroyed: () => false, setBackgroundThrottling: throttle, session: { clearCache } },
    });
    watchWindowResources(window as unknown as BrowserWindow, persist, initiallyHidden);
    return { window, clearCache, throttle, persist };
  }

  it("writes the last bounds once after a drag and flushes pending writes on close or quit", () => {
    vi.useFakeTimers();
    const { window, persist } = track();
    try {
      for (const event of ["moved", "resized", "moved"]) { window.emit(event); vi.advanceTimersByTime(200); }
      expect(persist).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(persist).toHaveBeenCalledTimes(1);
      window.emit("resized"); window.emit("close");
      expect(persist).toHaveBeenCalledTimes(2);
      window.emit("moved"); app.emit("before-quit");
      expect(persist).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(300);
      expect(persist).toHaveBeenCalledTimes(3);
    } finally { window.emit("closed"); vi.useRealTimers(); }
  });

  it("trims once after five continuously hidden minutes, including a hidden startup", () => {
    vi.useFakeTimers();
    const { window, clearCache, throttle } = track(true);
    try {
      vi.advanceTimersByTime(300_000);
      expect(clearCache).toHaveBeenCalledTimes(1);
      for (const event of ["show", "focus"]) {
        window.emit("hide");
        vi.advanceTimersByTime(299_999);
        window.emit(event);
        vi.advanceTimersByTime(300_000);
        expect(clearCache).toHaveBeenCalledTimes(1);
      }
      window.emit("hide");
      vi.advanceTimersByTime(600_000);
      expect(clearCache).toHaveBeenCalledTimes(2);
      expect(throttle.mock.calls).toEqual([[true], [true]]);
      window.emit("hide"); window.emit("closed");
      expect(vi.getTimerCount()).toBe(0);
    } finally { window.emit("closed"); vi.useRealTimers(); }
  });
});

describe("global shortcut preferences", () => {
  it("defaults old preferences to Alt+Space and ignores inherited or invalid shortcuts", () => {
    for (const raw of [undefined, { closeToTray: false }, Object.create({ globalShortcut: "" }), { globalShortcut: true }]) {
      expect(normalizeDesktopPrefs(raw).globalShortcut).toBe("Alt+Space");
    }
    for (const raw of [undefined, null, false, 42, ["Alt+Space"]]) expect(normalizeGlobalShortcut(raw)).toBeUndefined();
  });

  it("keeps the working binding on conflict, invalid accelerator or failed write", () => {
    const active = new Set<string>();
    const shortcuts = { register: vi.fn((key: string) => {
      if (key === "invalid") throw new Error("invalid accelerator");
      if (key === "busy") return false;
      active.add(key);
      return true;
    }), unregister: (key: string) => { active.delete(key); } };
    const { change, status } = createShortcutBinding(shortcuts, vi.fn());
    const save = vi.fn(() => "saved");
    const configured = normalizeDesktopPrefs({ globalShortcut: "busy" });
    expect(() => change(configured.globalShortcut, save)).toThrow("HOB_SHORTCUT_UNAVAILABLE");
    expect(status(configured)).toMatchObject({ globalShortcut: "busy", globalShortcutUnavailable: true });
    change("Alt+Space", save);
    expect(status(normalizeDesktopPrefs({})).globalShortcutUnavailable).toBeUndefined();
    for (const key of ["busy", "invalid", 123]) expect(() => change(key, save)).toThrow("HOB_SHORTCUT_UNAVAILABLE");
    expect(save).toHaveBeenCalledTimes(1);
    expect(() => change("Alt+H", () => { throw new Error("disk full"); })).toThrow("disk full");
    expect([...active]).toEqual(["Alt+Space"]);
    expect(change("Alt+H", () => [...active])).toEqual(["Alt+Space", "Alt+H"]);
    expect([...active]).toEqual(["Alt+H"]);
    expect(() => change("", () => { throw new Error("disk full"); })).toThrow();
    expect([...active]).toEqual(["Alt+H"]);
    change("", save);
    expect(active.size).toBe(0);
  });

  it("trims the accelerator and preserves an explicit opt-out", () => {
    expect(normalizeGlobalShortcut("  CommandOrControl+Shift+H  ")).toBe("CommandOrControl+Shift+H");
    expect(normalizeDesktopPrefs({ globalShortcut: "  Alt+H  " }).globalShortcut).toBe("Alt+H");
    for (const raw of ["", "  \t "]) {
      expect(normalizeGlobalShortcut(raw)).toBe("");
      expect(normalizeDesktopPrefs({ globalShortcut: raw }).globalShortcut).toBe("");
    }
  });

  it("rejects accelerators longer than 64 characters after trimming", () => {
    const limit = "a".repeat(64);
    expect(normalizeGlobalShortcut(` ${limit} `)).toBe(limit);
    expect(normalizeGlobalShortcut(limit + "b")).toBeUndefined();
    expect(normalizeDesktopPrefs({ globalShortcut: limit + "b" }).globalShortcut).toBe("Alt+Space");
  });
});

const idle: DesktopTrayStatus = { runningJobs: 0, pendingApprovals: 0, unreadCount: 0 };
const approvals = Array.from({ length: 7 }, (_, i) => ({ id: `approval-${i}`, title: `Proposal ${i}`, assistantName: `Reviewer ${i}` }));
const jobs = Array.from({ length: 7 }, (_, i) => ({ id: `job-${i}`, title: `Job ${i}`, assistantId: `assistant-${i}` }));

describe("tray status from the renderer", () => {
  it("accepts bounded nonnegative whole counts and handles malformed payloads", () => {
    const empty = { ...idle, approvals: [], jobs: [] };
    expect(sanitizeTrayStatus(null)).toEqual(empty);
    expect(sanitizeTrayStatus({ runningJobs: NaN, pendingApprovals: "5", unreadCount: Infinity, approvals: {}, jobs: true })).toEqual(empty);
    expect(sanitizeTrayStatus({ runningJobs: 2.9, pendingApprovals: -4, unreadCount: Number.MAX_VALUE }))
      .toEqual({ ...empty, runningJobs: 2, unreadCount: Number.MAX_SAFE_INTEGER });
  });

  it("validates menu labels and destination IDs before passing them to native menus", () => {
    expect(sanitizeTrayStatus({
      approvals: [null, { ...approvals[0], id: " " }, { ...approvals[1], title: 1 }, { ...approvals[2], assistantName: null },
        { ...approvals[3], id: "  approval-3 ", title: "  Review\n\tfile ", other: true }],
      jobs: [false, { ...jobs[0], assistantId: {} }, { ...jobs[1], id: "a".repeat(257) }, { ...jobs[2], assistantId: "a\0b" },
        { ...jobs[3], title: "x".repeat(200) }],
    })).toEqual({
      ...idle,
      approvals: [{ ...approvals[3], title: "Review file" }],
      jobs: [{ ...jobs[3], title: "x".repeat(120) }],
    });
  });

  it("keeps the first five entries of each kind and preserves the reported totals", () => {
    const counts = { runningJobs: 27, pendingApprovals: 18, unreadCount: 3 };
    expect(sanitizeTrayStatus({ ...counts, approvals, jobs })).toEqual({ ...counts, approvals: approvals.slice(0, 5), jobs: jobs.slice(0, 5) });
  });
});

describe("tray tooltip and Dock badge", () => {
  it.each([true, false])("clears the tooltip detail and badge when idle (zh=%s)", zh => {
    expect(formatTraySummary(idle, zh)).toEqual({ tooltip: "Hob", badgeText: "" });
  });

  it("localizes active counts and handles singular and plural English labels", () => {
    const status = { ...idle, runningJobs: 2, pendingApprovals: 1 };
    expect(formatTraySummary(status, true)).toEqual({ tooltip: "Hob · 2 个任务运行中 · 1 个待确认", badgeText: "1" });
    expect(formatTraySummary(status, false)).toEqual({ tooltip: "Hob · 2 running jobs · 1 pending approval", badgeText: "1" });
    expect(formatTraySummary({ runningJobs: 1, pendingApprovals: 2, unreadCount: 3 }, false))
      .toEqual({ tooltip: "Hob · 1 running job · 2 pending approvals · 3 unread", badgeText: "5" });
    expect(formatTraySummary({ ...idle, unreadCount: 3 }, true)).toEqual({ tooltip: "Hob · 3 条未读", badgeText: "3" });
  });

  it("badges only approvals plus unread items and caps totals above 99", () => {
    expect(formatTraySummary({ ...idle, runningJobs: 300 }, false).badgeText).toBe("");
    expect(formatTraySummary({ ...idle, pendingApprovals: 1, unreadCount: 98 }, true).badgeText).toBe("99");
    expect(formatTraySummary({ ...idle, pendingApprovals: 1, unreadCount: 99 }, false).badgeText).toBe("99+");
  });
});

describe("tray menu", () => {
  const options = { zh: false, mac: false, openAtLogin: true, canRestart: false,
    show: vi.fn(), openDataFolder: vi.fn(), toggleLogin: vi.fn(), restart: vi.fn() };

  it("places up to five approvals and five jobs above the usual commands and routes each click", () => {
    const onTarget = vi.fn();
    const items = buildTrayMenuItems({ ...idle, pendingApprovals: 7, runningJobs: 7, approvals, jobs }, { ...options, onTarget });
    expect(items.slice(0, 10).map(item => item.label)).toEqual([
      ...approvals.slice(0, 5).map(a => `Approval · ${a.assistantName} · ${a.title}`),
      ...jobs.slice(0, 5).map(j => `Running · ${j.title}`),
    ]);
    for (const item of items.slice(0, 10)) {
      expect(item.enabled).toBe(true);
      item.click!({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    }
    expect(onTarget.mock.calls.map(([target]) => target)).toEqual([
      ...approvals.slice(0, 5).map(a => ({ kind: "approval", id: a.id })),
      ...jobs.slice(0, 5).map(j => ({ kind: "assistant", id: j.assistantId, jobId: j.id })),
    ]);
    expect(items[10]).toEqual({ type: "separator" });
    expect(items.slice(11)).toEqual(buildTrayMenuItems(idle, options));
  });

  it("keeps the idle menu actionable and localizes entries even without a navigation callback", () => {
    const commands = buildTrayMenuItems(idle, options);
    expect(commands[0]).toMatchObject({ label: "Open Hob", click: options.show });
    expect(commands).toContainEqual(expect.objectContaining({ type: "checkbox", checked: true }));
    expect(commands).toContainEqual(expect.objectContaining({ label: "Restart Built-in Server", enabled: false }));
    const items = buildTrayMenuItems({ ...idle, jobs: [jobs[0]] }, { ...options, zh: true, canRestart: true });
    expect(items[0]).toMatchObject({ label: "运行中 · Job 0", enabled: false });
    expect(items[1]).toEqual({ type: "separator" });
    expect(items[2]).toMatchObject({ label: "打开 Hob" });
    expect(items).toContainEqual(expect.objectContaining({ label: "重启内置服务", enabled: true }));
  });
});
