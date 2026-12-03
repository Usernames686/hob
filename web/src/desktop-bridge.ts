import type { Theme } from "../../shared/types.ts";

export type NotificationTarget =
  | { kind: "approval"; id: string }
  | { kind: "assistant"; id: string; topicId?: string; jobId?: string }
  | { kind: "group"; id: string };

export const SHORTCUT_UNAVAILABLE = "HOB_SHORTCUT_UNAVAILABLE";

export interface DesktopPrefs {
  onboardingDone: boolean;
  openAtLogin: boolean;
  closeToTray: boolean;
  /** Electron accelerator. An empty string disables the shortcut. */
  globalShortcut: string;
  /** Runtime status if the OS rejected the saved accelerator at startup. */
  globalShortcutUnavailable?: boolean;
}

export interface DesktopTrayStatus {
  runningJobs: number;
  pendingApprovals: number;
  unreadCount: number;
  approvals?: Array<{ id: string; title: string; assistantName: string }>;
  jobs?: Array<{ id: string; title: string; assistantId: string }>;
}

export interface DesktopEnvironment {
  platform: "darwin" | "win32" | "other";
  inApplications: boolean;
  canMoveToApplications: boolean;
  notificationsSupported: boolean;
  appVersion: string;
  releaseRepo: string;
  homeDir: string;
  canInstallInPlace: boolean;
}

interface UpdateRelease {
  latestVersion: string;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt?: string;
  assetName: string;
  installMode: "hot" | "inplace" | "dmg" | "installer";
}

export type DesktopUpdateState = { currentVersion: string; repo: string } & (
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up-to-date"; latestVersion: string; checkedAt: string }
  | (UpdateRelease & { status: "available"; assetSize?: number })
  | (UpdateRelease & { status: "downloading"; receivedBytes: number; totalBytes: number; percent: number; bytesPerSecond: number })
  | (UpdateRelease & { status: "verifying" })
  | (UpdateRelease & { status: "ready"; downloadedPath: string; sha256: string })
  | { status: "error"; error: string; releaseUrl?: string }
);

interface BaseDesktop {
  pickDirectory(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  revealPath(path: string): Promise<void>;
  notify(title: string, body: string, target: NotificationTarget): Promise<void>;
  setTheme(theme: Theme): Promise<void>;
  onOpenSettings(callback: () => void): () => void;
  onNotificationClick(callback: (target: NotificationTarget) => void): () => void;
}

export interface HobDesktop extends BaseDesktop {
  getEnvironment(): Promise<DesktopEnvironment>;
  getPrefs(): Promise<DesktopPrefs>;
  onPrefsChanged(callback: (prefs: DesktopPrefs) => void): () => void;
  setPrefs(patch: Partial<DesktopPrefs>): Promise<DesktopPrefs>;
  updateTrayStatus(status: DesktopTrayStatus): Promise<void>;
  onQuickFocus(callback: () => void): () => void;
  onSystemResume(callback: () => void): () => void;
  moveToApplications(): Promise<{ ok: boolean; error?: string }>;
  openSystemPrivacy(pane: "all-files" | "notifications"): Promise<void>;
  sendTestNotification(): Promise<{ ok: boolean; error?: string }>;
  getUpdateState(): Promise<DesktopUpdateState>;
  checkForUpdates(): Promise<DesktopUpdateState>;
  downloadUpdate(): Promise<DesktopUpdateState>;
  cancelUpdateDownload(): Promise<DesktopUpdateState>;
  installUpdate(): Promise<{ ok: boolean; error?: string }>;
  onUpdateState(callback: (state: DesktopUpdateState) => void): () => void;
  onOpenAbout(callback: () => void): () => void;
}

declare global {
  interface Window { hobDesktop?: BaseDesktop & Partial<HobDesktop> }
}

export function desktopBridge() {
  return typeof window === "undefined" ? undefined : window.hobDesktop;
}

function withMethods<K extends keyof HobDesktop>(...keys: K[]) {
  const api = desktopBridge();
  if (api && keys.every(key => typeof api[key] === "function")) return api as BaseDesktop & Pick<HobDesktop, K>;
}

export const desktopPrefsBridge = () => withMethods("getEnvironment", "getPrefs", "setPrefs", "moveToApplications", "openSystemPrivacy", "sendTestNotification");
export const desktopUpdateBridge = () => withMethods("getUpdateState", "onUpdateState", "checkForUpdates", "downloadUpdate", "cancelUpdateDownload", "installUpdate");
export const desktopTrayBridge = () => withMethods("updateTrayStatus");
