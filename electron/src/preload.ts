import { contextBridge, ipcRenderer } from "electron";
import type { HobDesktop } from "../../web/src/desktop-bridge.ts";

function subscribe<T extends unknown[]>(channel: string, callback: (...args: T) => void) {
  const listener = (_event: Electron.IpcRendererEvent, ...args: T) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

if (process.isMainFrame && location.protocol === "http:" && location.hostname === "127.0.0.1" && location.pathname === "/") {
  const bridge: HobDesktop = {
    pickDirectory: () => ipcRenderer.invoke("hob:pick-directory"),
    openExternal: (url) => ipcRenderer.invoke("hob:open-external", url),
    revealPath: (path) => ipcRenderer.invoke("hob:reveal-path", path),
    notify: (title, body, target) => ipcRenderer.invoke("hob:notify", title, body, target),
    setTheme: (theme) => ipcRenderer.invoke("hob:set-theme", theme),
    getEnvironment: () => ipcRenderer.invoke("hob:get-environment"),
    getPrefs: () => ipcRenderer.invoke("hob:get-prefs"),
    onPrefsChanged: callback => subscribe("hob:prefs-changed", callback),
    setPrefs: patch => ipcRenderer.invoke("hob:set-prefs", patch),
    updateTrayStatus: status => ipcRenderer.invoke("hob:tray-status", status),
    onQuickFocus: callback => subscribe("hob:quick-focus", callback),
    onSystemResume: callback => subscribe("hob:system-resume", callback),
    moveToApplications: () => ipcRenderer.invoke("hob:move-to-applications"),
    openSystemPrivacy: pane => ipcRenderer.invoke("hob:open-system-privacy", pane),
    sendTestNotification: () => ipcRenderer.invoke("hob:send-test-notification"),
    getUpdateState: () => ipcRenderer.invoke("hob:get-update-state"),
    checkForUpdates: () => ipcRenderer.invoke("hob:check-for-updates"),
    downloadUpdate: () => ipcRenderer.invoke("hob:download-update"),
    cancelUpdateDownload: () => ipcRenderer.invoke("hob:cancel-update-download"),
    installUpdate: () => ipcRenderer.invoke("hob:install-update"),
    onOpenSettings: callback => subscribe("hob:open-settings", callback),
    onNotificationClick: callback => subscribe("hob:notification-click", callback),
    onUpdateState: callback => subscribe("hob:update-state", callback),
    onOpenAbout: callback => subscribe("hob:open-about", callback),
  };
  contextBridge.exposeInMainWorld("hobDesktop", bridge);
  window.addEventListener("DOMContentLoaded", () => {
    document.documentElement.classList.add("desktop-app");
    if (process.platform === "darwin") document.documentElement.classList.add("macos-app");
  }, { once: true });
}
