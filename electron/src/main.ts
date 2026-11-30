import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, screen, session, shell } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { issueCookie } from "../../server/src/auth.ts";
import type { NotificationTarget } from "../../web/src/desktop-bridge.ts";
import { currentConfig, home, ServerRunner } from "./server-runner.ts";
import { createTray } from "./tray.ts";

const root = app.isPackaged ? join(process.resourcesPath, "runtime") : resolve(__dirname, "../..");
const runner = new ServerRunner(root, app.isPackaged);
const lifetime = new AbortController();
let win: BrowserWindow | undefined;
let tray: ReturnType<typeof createTray> | undefined;
let origin = "";
let busy = false;
let isQuitting = false;
let stopped = false;

function focus() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function trustedPage(raw: string) {
  const url = URL.parse(raw);
  return !!url && url.origin === origin && url.pathname === "/";
}

async function openExternal(raw: string) {
  const url = typeof raw === "string" && URL.parse(raw);
  if (url && ["https:", "http:"].includes(url.protocol)) await shell.openExternal(url.href);
}

function registerIpc() {
  function trusted(event: Electron.IpcMainInvokeEvent) {
    if (!win || event.sender !== win.webContents || !event.senderFrame ||
        event.senderFrame !== win.webContents.mainFrame || !trustedPage(event.senderFrame.url)) {
      throw new Error("该页面无法调用 Hob 桌面功能");
    }
    return win;
  }
  ipcMain.handle("hob:pick-directory", async (event) => {
    const result = await dialog.showOpenDialog(trusted(event), { properties: ["openDirectory", "createDirectory"] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle("hob:open-external", (event, url) => { trusted(event); return openExternal(url); });
  ipcMain.handle("hob:reveal-path", (event, path) => {
    trusted(event);
    if (typeof path === "string" && isAbsolute(path)) shell.showItemInFolder(path);
  });
  ipcMain.handle("hob:set-theme", (event, theme) => {
    trusted(event);
    if (theme === "light" || theme === "dark" || theme === "system") nativeTheme.themeSource = theme;
    updateBackground();
  });
  ipcMain.handle("hob:notify", (event, title, body, target: NotificationTarget) => {
    const window = trusted(event);
    if (window.isFocused() || !Notification.isSupported() || typeof title !== "string" ||
        typeof body !== "string" || !target || typeof target.id !== "string" ||
        !["assistant", "group", "approval"].includes(target.kind)) return;
    const notification = new Notification({ title: title.slice(0, 160), body: body.slice(0, 320) });
    notification.on("click", () => {
      focus();
      if (win && trustedPage(win.webContents.getURL())) win.webContents.send("hob:notification-click", target);
    });
    notification.show();
  });
}

const stateFile = () => join(app.getPath("userData"), "window-state.json");
function initialBounds() {
  const fallback = { width: 1220, height: 800 };
  try {
    const { x, y, width, height } = JSON.parse(readFileSync(stateFile(), "utf8"));
    if (![x, y, width, height].every(Number.isSafeInteger) || width < 960 || height < 620) return fallback;
    const { workArea } = screen.getDisplayMatching({ x, y, width, height });
    const w = Math.max(960, Math.min(width, workArea.width));
    const h = Math.max(620, Math.min(height, workArea.height));
    return {
      width: w, height: h,
      x: Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - w)),
      y: Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - h)),
    };
  } catch { return fallback; }
}

function saveBounds() {
  if (!win || win.isDestroyed()) return;
  try {
    const path = stateFile();
    writeFileSync(path + ".tmp", JSON.stringify(win.getNormalBounds()));
    renameSync(path + ".tmp", path);
  } catch (error) { console.error("保存窗口位置失败", error); }
}

const background = () => nativeTheme.shouldUseDarkColors ? "#1b1b1d" : "#f6f6f4";
function updateBackground() { win?.setBackgroundColor(background()); }

function createWindow() {
  const window = new BrowserWindow({
    ...initialBounds(), minWidth: 960, minHeight: 620, show: false, title: "Hob",
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 15 }, backgroundColor: background(),
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url).catch(console.error);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!trustedPage(url)) {
      event.preventDefault();
      void openExternal(url).catch(console.error);
    }
  });
  window.webContents.on("will-redirect", (event, url, _inPlace, mainFrame) => {
    if (mainFrame && !trustedPage(url)) event.preventDefault();
  });
  window.on("close", (event) => {
    saveBounds();
    if (!isQuitting) { event.preventDefault(); window.hide(); }
  });
  window.on("moved", saveBounds);
  window.on("resized", saveBounds);
  win = window;
  return window;
}

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Hob", submenu: [
      { role: "about", label: "关于 Hob" }, { type: "separator" },
      { label: "设置…", accelerator: "Cmd+,", click: () => { focus(); win?.webContents.send("hob:open-settings"); } },
      { type: "separator" }, { role: "hide", label: "隐藏 Hob" }, { role: "hideOthers", label: "隐藏其他" },
      { role: "unhide", label: "全部显示" }, { type: "separator" }, { role: "quit", label: "退出 Hob" },
    ] },
    { label: "编辑", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    { label: "视图", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" }] },
    { role: "windowMenu", label: "窗口" },
  ]));
}

async function connect(restart = false) {
  if (busy || isQuitting || (restart && !runner.managed)) return;
  busy = true;
  tray?.update(false);
  try {
    if (restart) { origin = ""; await runner.stop(); }
    const url = await runner.start(lifetime.signal);
    const { cookieSecret } = await currentConfig();
    if (typeof cookieSecret !== "string" || !cookieSecret) throw new Error("找不到本地 Hob 服务的 cookieSecret，请检查 HOB_HOME 和服务端口。");
    const cookie = issueCookie({ cookieSecret });
    const response = await fetch(`${url}/api/me`, {
      headers: { Cookie: `hob=${cookie}` }, redirect: "error", signal: AbortSignal.timeout(3000),
    });
    if (!response.ok || (await response.json()).ok !== true) throw new Error("本地 Hob 服务与当前数据目录的登录凭据不匹配。");
    lifetime.signal.throwIfAborted();
    origin = url;
    await session.defaultSession.cookies.set({ url, name: "hob", value: cookie, httpOnly: true, sameSite: "lax", path: "/" });
    const window = win ?? createWindow();
    await window.loadURL(url);
    focus();
  } catch (error) {
    if (!isQuitting) {
      dialog.showErrorBox("无法打开 Hob", error instanceof Error ? error.message : String(error));
      if (!win) app.quit();
    }
  } finally {
    busy = false;
    if (!isQuitting) tray?.update(runner.managed);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", focus);
  app.on("activate", focus);
  app.on("before-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    if (isQuitting) return;
    isQuitting = true;
    lifetime.abort();
    saveBounds();
    void runner.stop().finally(() => { stopped = true; tray?.destroy(); app.quit(); });
  });
  void app.whenReady().then(() => {
    // Cookies are host-scoped. Keep this credential off other loopback ports, including WebSockets.
    session.defaultSession.webRequest.onBeforeSendHeaders((details, done) => {
      const url = new URL(details.url);
      if (url.hostname === "127.0.0.1" && url.origin.replace(/^ws/, "http") !== origin) {
        for (const name of Object.keys(details.requestHeaders)) {
          if (name.toLowerCase() !== "cookie") continue;
          const other = details.requestHeaders[name].split(/;\s*/).filter(item => !item.startsWith("hob="));
          if (other.length) details.requestHeaders[name] = other.join("; ");
          else delete details.requestHeaders[name];
        }
      }
      done({ requestHeaders: details.requestHeaders });
    });
    registerIpc();
    installMenu();
    nativeTheme.on("updated", updateBackground);
    tray = createTray(app.isPackaged ? process.resourcesPath : join(root, "electron/build"), home, focus, () => { void connect(true); });
    return connect();
  });
}
