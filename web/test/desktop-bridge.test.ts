import { afterEach, expect, it, vi } from "vitest";
import { desktopBridge, desktopPrefsBridge, desktopTrayBridge, desktopUpdateBridge } from "../src/desktop-bridge.ts";
import { watchDesktopState } from "../src/desktop-state.ts";

afterEach(() => { vi.unstubAllGlobals(); });

it("keeps the original preload usable without activating newer desktop features", () => {
  const legacy = { pickDirectory: vi.fn(), onOpenSettings: vi.fn(), onNotificationClick: vi.fn() };
  vi.stubGlobal("window", { hobDesktop: legacy });
  expect(desktopBridge()).toBe(legacy);
  expect(desktopPrefsBridge()).toBeUndefined();
  expect(desktopUpdateBridge()).toBeUndefined();
  expect(desktopTrayBridge()).toBeUndefined();
  expect(() => watchDesktopState()()).not.toThrow();
});

it("detects tray status independently of preferences and updates", () => {
  const prefs = {
    getEnvironment: vi.fn(), getPrefs: vi.fn(), setPrefs: vi.fn(),
    moveToApplications: vi.fn(), openSystemPrivacy: vi.fn(), sendTestNotification: vi.fn(),
  };
  vi.stubGlobal("window", { hobDesktop: prefs });
  expect(desktopPrefsBridge()).toBe(prefs);
  expect(desktopTrayBridge()).toBeUndefined();

  const tray = { updateTrayStatus: vi.fn() };
  vi.stubGlobal("window", { hobDesktop: tray });
  expect(desktopTrayBridge()).toBe(tray);
  expect(desktopPrefsBridge()).toBeUndefined();
  expect(desktopUpdateBridge()).toBeUndefined();
});

it("subscribes only to complete capabilities and releases the IPC listener", () => {
  const off = vi.fn();
  const updater = {
    getUpdateState: vi.fn().mockResolvedValue({ status: "idle" }), onUpdateState: vi.fn(() => off),
    checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), cancelUpdateDownload: vi.fn(), installUpdate: vi.fn(),
    getEnvironment: vi.fn(),
  };
  vi.stubGlobal("window", { hobDesktop: updater });
  expect(desktopUpdateBridge()).toBe(updater);
  expect(desktopPrefsBridge()).toBeUndefined();
  const stop = watchDesktopState();
  expect(updater.getUpdateState).toHaveBeenCalledOnce();
  expect(updater.onUpdateState).toHaveBeenCalledOnce();
  stop();
  expect(off).toHaveBeenCalledOnce();
});
