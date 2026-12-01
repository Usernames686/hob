import { app } from "electron";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DesktopPrefs } from "../../web/src/desktop-bridge.ts";

const defaults: DesktopPrefs = { onboardingDone: false, openAtLogin: false, closeToTray: true };

function applyPatch(base: DesktopPrefs, raw: unknown): DesktopPrefs {
  const prefs = { ...base };
  if (!raw || typeof raw !== "object") return prefs;
  for (const key of Object.keys(defaults) as (keyof DesktopPrefs)[]) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = (raw as Partial<DesktopPrefs>)[key];
    if (typeof value === "boolean") prefs[key] = value;
  }
  return prefs;
}

export function normalizeDesktopPrefs(raw: unknown): DesktopPrefs {
  return applyPatch(defaults, raw);
}

const prefsPath = () => join(app.getPath("userData"), "desktop-prefs.json");
const supportsLoginItems = () => (process.platform === "darwin" || process.platform === "win32") && app.isPackaged;
const loginOptions = process.platform === "win32" ? { args: ["--hidden"] } : {};

export function getDesktopPrefs(): DesktopPrefs {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(prefsPath(), "utf8"));
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const prefs = normalizeDesktopPrefs(raw);
  if (supportsLoginItems()) prefs.openAtLogin = app.getLoginItemSettings(loginOptions).openAtLogin;
  return prefs;
}

export function setDesktopPrefs(patch: unknown): DesktopPrefs {
  const previous = getDesktopPrefs();
  const prefs = applyPatch(previous, patch);
  if (supportsLoginItems() && previous.openAtLogin !== prefs.openAtLogin) {
    app.setLoginItemSettings({ ...loginOptions, openAtLogin: prefs.openAtLogin });
    prefs.openAtLogin = app.getLoginItemSettings(loginOptions).openAtLogin;
  }
  const path = prefsPath();
  mkdirSync(app.getPath("userData"), { recursive: true });
  rmSync(path + ".tmp", { force: true }); // A previous process may have exited before rename.
  try {
    writeFileSync(path + ".tmp", JSON.stringify(prefs), { mode: 0o600, flag: "wx" });
    renameSync(path + ".tmp", path);
  } finally {
    rmSync(path + ".tmp", { force: true });
  }
  return prefs;
}
