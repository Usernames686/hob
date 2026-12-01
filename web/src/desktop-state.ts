import { useEffect, useState, useSyncExternalStore } from "react";
import { desktopBridge, desktopPrefsBridge, desktopUpdateBridge, type DesktopEnvironment, type DesktopPrefs, type DesktopUpdateState } from "./desktop-bridge.ts";

export function useDesktopEnvironment(enabled = true) {
  const [env, setEnv] = useState<DesktopEnvironment | null>(null);
  useEffect(() => {
    if (enabled) void desktopBridge()?.getEnvironment?.().then(setEnv).catch(() => {});
  }, [enabled]);
  return [env, setEnv] as const;
}

function snapshot<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const read = () => value;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  return {
    useValue: () => useSyncExternalStore(subscribe, read, read),
    set(next: T) { value = next; for (const listener of listeners) listener(); },
  };
}

const updates = snapshot<DesktopUpdateState | null>(null);
const preferences = snapshot<DesktopPrefs | null>(null);
const manualOnboarding = snapshot(false);
export const useDesktopUpdate = updates.useValue;
export const useDesktopPrefs = preferences.useValue;
export const syncDesktopPrefs = preferences.set;
export const useManualDesktopOnboarding = manualOnboarding.useValue;
export const openDesktopOnboarding = () => manualOnboarding.set(true);
export const closeDesktopOnboarding = () => manualOnboarding.set(false);

// Subscribe before reading so a late initial reply cannot overwrite a newer event.
function watch<T>(read: () => Promise<T>, listen: ((fn: (value: T) => void) => () => void) | undefined, set: (value: T) => void) {
  let acceptInitial = true;
  const off = listen?.(value => { acceptInitial = false; set(value); });
  void read().then(value => { if (acceptInitial) set(value); }).catch(() => {});
  return () => { acceptInitial = false; off?.(); };
}

export function watchDesktopState() {
  const updater = desktopUpdateBridge(), prefs = desktopPrefsBridge();
  const offUpdates = updater && watch(updater.getUpdateState, updater.onUpdateState, updates.set);
  const offPrefs = prefs && watch(prefs.getPrefs, desktopBridge()?.onPrefsChanged, preferences.set);
  return () => { offUpdates?.(); offPrefs?.(); };
}

/** 桌面端有可安装新版本时返回版本号，否则返回 null。 */
export function desktopUpdateVersion(state: DesktopUpdateState | null, muted = false): string | null {
  if (muted || !state) return null;
  if (state.status === "available" || state.status === "downloading" || state.status === "verifying" || state.status === "ready") {
    return state.latestVersion;
  }
  return null;
}
