import { app, type BrowserWindow } from "electron";

export function watchWindowResources(window: BrowserWindow, persistBounds: () => void, initiallyHidden: boolean) {
  let boundsTimer: NodeJS.Timeout | undefined;
  let trimTimer: NodeJS.Timeout | undefined;
  const flushBounds = () => {
    clearTimeout(boundsTimer);
    if (!window.isDestroyed()) persistBounds();
  };
  const scheduleBounds = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(flushBounds, 300);
  };
  const cancelTrim = () => { clearTimeout(trimTimer); };
  const scheduleTrim = () => {
    cancelTrim();
    trimTimer = setTimeout(() => {
      if (window.isDestroyed() || window.isVisible() || window.webContents.isDestroyed()) return;
      window.webContents.setBackgroundThrottling(true);
      void window.webContents.session.clearCache().catch(error => console.warn("Cache trim failed", error));
    }, 5 * 60_000);
    trimTimer.unref();
  };
  const beforeQuit = () => { cancelTrim(); flushBounds(); };

  window.on("moved", scheduleBounds);
  window.on("resized", scheduleBounds);
  window.on("close", flushBounds);
  window.on("hide", scheduleTrim);
  window.on("show", cancelTrim);
  window.on("focus", cancelTrim);
  app.once("before-quit", beforeQuit);
  window.once("closed", () => {
    clearTimeout(boundsTimer);
    cancelTrim();
    app.removeListener("before-quit", beforeQuit);
  });
  if (initiallyHidden) scheduleTrim();
}
