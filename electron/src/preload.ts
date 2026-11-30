import { contextBridge, ipcRenderer } from "electron";
import type { HobDesktop } from "../../web/src/desktop-bridge.ts";

if (process.isMainFrame && location.protocol === "http:" && location.hostname === "127.0.0.1" && location.pathname === "/") {
  const bridge: HobDesktop = {
    pickDirectory: () => ipcRenderer.invoke("hob:pick-directory"),
    openExternal: (url) => ipcRenderer.invoke("hob:open-external", url),
    revealPath: (path) => ipcRenderer.invoke("hob:reveal-path", path),
    notify: (title, body, target) => ipcRenderer.invoke("hob:notify", title, body, target),
    setTheme: (theme) => ipcRenderer.invoke("hob:set-theme", theme),
    onOpenSettings(callback) {
      const listener = () => callback();
      ipcRenderer.on("hob:open-settings", listener);
      return () => { ipcRenderer.removeListener("hob:open-settings", listener); };
    },
    onNotificationClick(callback) {
      const listener = (_event: Electron.IpcRendererEvent, target: Parameters<typeof callback>[0]) => callback(target);
      ipcRenderer.on("hob:notification-click", listener);
      return () => { ipcRenderer.removeListener("hob:notification-click", listener); };
    },
  };
  contextBridge.exposeInMainWorld("hobDesktop", bridge);
  window.addEventListener("DOMContentLoaded", () => document.documentElement.classList.add("macos-app"), { once: true });
}
