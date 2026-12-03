import { app, Menu, nativeImage, shell, Tray } from "electron";
import { join } from "node:path";
import { getDesktopPrefs, setDesktopPrefs } from "./prefs.ts";
import type { DesktopPrefs, DesktopTrayStatus, NotificationTarget } from "../../web/src/desktop-bridge.ts";

const maxMenuEntries = 5;

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(value))) : 0;
}

function entries(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.slice(0, maxMenuEntries).filter(entry => entry && typeof entry === "object") : [];
}

function targetId(value: unknown): string {
  if (typeof value !== "string") return "";
  const id = value.trim();
  return id.length <= 256 && !/[\x00-\x1f\x7f]/u.test(id) ? id : "";
}

function menuText(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 120).replace(/[\s\x00-\x1f\x7f]+/gu, " ").trim() : "";
}

export function sanitizeTrayStatus(raw: unknown): DesktopTrayStatus {
  const status = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    runningJobs: count(status.runningJobs),
    pendingApprovals: count(status.pendingApprovals),
    unreadCount: count(status.unreadCount),
    approvals: entries(status.approvals).flatMap(entry => {
      const id = targetId(entry.id), title = menuText(entry.title), assistantName = menuText(entry.assistantName);
      return id && title && assistantName ? [{ id, title, assistantName }] : [];
    }),
    jobs: entries(status.jobs).flatMap(entry => {
      const id = targetId(entry.id), title = menuText(entry.title), assistantId = targetId(entry.assistantId);
      return id && title && assistantId ? [{ id, title, assistantId }] : [];
    }),
  };
}

export function dockBadgeText(status: DesktopTrayStatus): string {
  const total = status.pendingApprovals + status.unreadCount;
  return total > 99 ? "99+" : total > 0 ? String(total) : "";
}

export function formatTraySummary(status: DesktopTrayStatus, zh: boolean): { tooltip: string; badgeText: string } {
  const { runningJobs, pendingApprovals, unreadCount } = status;
  const parts = ["Hob"];
  if (runningJobs) parts.push(zh ? `${runningJobs} 个任务运行中` : `${runningJobs} running job${runningJobs === 1 ? "" : "s"}`);
  if (pendingApprovals) parts.push(zh ? `${pendingApprovals} 个待确认` : `${pendingApprovals} pending approval${pendingApprovals === 1 ? "" : "s"}`);
  if (unreadCount) parts.push(zh ? `${unreadCount} 条未读` : `${unreadCount} unread`);
  return { tooltip: parts.join(" · "), badgeText: dockBadgeText(status) };
}

interface TrayMenuOptions {
  zh: boolean;
  mac: boolean;
  openAtLogin: boolean;
  canRestart: boolean;
  show: () => void;
  openDataFolder: () => void;
  toggleLogin: (item: Electron.MenuItem) => void;
  restart: () => void;
  onTarget?: (target: NotificationTarget) => void;
}

export function buildTrayMenuItems(status: DesktopTrayStatus, options: TrayMenuOptions): Electron.MenuItemConstructorOptions[] {
  const { zh, onTarget } = options;
  const items: Electron.MenuItemConstructorOptions[] = [];
  for (const { id, title, assistantName } of (status.approvals ?? []).slice(0, maxMenuEntries)) {
    items.push({ label: `${zh ? "待确认" : "Approval"} · ${assistantName} · ${title}`, enabled: !!onTarget,
      click: () => onTarget?.({ kind: "approval", id }) });
  }
  for (const { id, title, assistantId } of (status.jobs ?? []).slice(0, maxMenuEntries)) {
    items.push({ label: `${zh ? "运行中" : "Running"} · ${title}`, enabled: !!onTarget,
      click: () => onTarget?.({ kind: "assistant", id: assistantId, jobId: id }) });
  }
  if (items.length) items.push({ type: "separator" });
  return [
    ...items,
    { label: zh ? "打开 Hob" : "Open Hob", click: options.show },
    { label: zh ? "打开数据目录" : "Open Data Folder", click: options.openDataFolder },
    { type: "separator" },
    { label: zh ? "开机自动启动" : "Launch at Login", type: "checkbox", checked: options.openAtLogin, click: options.toggleLogin },
    { label: zh ? "重启内置服务" : "Restart Built-in Server", enabled: options.canRestart, click: options.restart },
    { type: "separator" },
    { role: "quit", label: options.mac ? undefined : zh ? "退出 Hob" : "Quit Hob" },
  ];
}

export function createTray(assets: string, home: string, show: () => void, restart: () => void,
  prefsChanged: (prefs: DesktopPrefs) => void, onTarget?: (target: NotificationTarget) => void) {
  const mac = process.platform === "darwin";
  const icon = nativeImage.createFromPath(join(assets, mac ? "trayTemplate.png" : "tray.png"));
  if (mac) icon.setTemplateImage(true);
  const tray = new Tray(icon);
  if (process.platform === "win32") tray.on("click", show);
  let status: DesktopTrayStatus = { runningJobs: 0, pendingApprovals: 0, unreadCount: 0 };
  const options: TrayMenuOptions = {
    zh: app.getLocale().startsWith("zh"), mac, canRestart: false, openAtLogin: getDesktopPrefs().openAtLogin,
    show, restart, onTarget, openDataFolder: () => { void shell.openPath(home); },
    toggleLogin: item => {
      const prefs = setDesktopPrefs({ openAtLogin: item.checked });
      options.openAtLogin = prefs.openAtLogin;
      item.checked = prefs.openAtLogin;
      prefsChanged(prefs);
    },
  };
  function refreshMenu() {
    tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuItems(status, options)));
  }
  function update(canRestart: boolean) {
    options.canRestart = canRestart;
    options.openAtLogin = getDesktopPrefs().openAtLogin;
    refreshMenu();
  }
  function setStatus(next: DesktopTrayStatus) {
    status = next;
    tray.setToolTip(formatTraySummary(status, options.zh).tooltip);
    refreshMenu();
  }
  setStatus(status);
  return { update, setStatus, destroy: () => tray.destroy() };
}
