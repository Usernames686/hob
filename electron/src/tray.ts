import { app, Menu, nativeImage, shell, Tray } from "electron";
import { join } from "node:path";
import { getDesktopPrefs, setDesktopPrefs } from "./prefs.ts";
import type { DesktopPrefs } from "../../web/src/desktop-bridge.ts";

export function createTray(assets: string, home: string, show: () => void, restart: () => void, prefsChanged: (prefs: DesktopPrefs) => void) {
  const icon = nativeImage.createFromPath(join(assets, "trayTemplate.png"));
  icon.setTemplateImage(true);
  const tray = new Tray(icon);
  const zh = app.getLocale().startsWith("zh");
  tray.setToolTip("Hob");
  function update(canRestart: boolean) {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: zh ? "打开 Hob" : "Open Hob", click: show },
      { label: zh ? "打开数据目录" : "Open Data Folder", click: () => { void shell.openPath(home); } },
      { type: "separator" },
      { label: zh ? "开机自动启动" : "Launch at Login", type: "checkbox", checked: getDesktopPrefs().openAtLogin,
        click: (item) => {
          const prefs = setDesktopPrefs({ openAtLogin: item.checked });
          item.checked = prefs.openAtLogin;
          prefsChanged(prefs);
        } },
      { label: zh ? "重启内置服务" : "Restart Built-in Server", enabled: canRestart, click: restart },
      { type: "separator" },
      { role: "quit" },
    ]));
  }
  update(false);
  return { update, destroy: () => tray.destroy() };
}
