import { app, Menu, nativeImage, shell, Tray } from "electron";
import { join } from "node:path";

export function createTray(assets: string, home: string, show: () => void, restart: () => void) {
  const icon = nativeImage.createFromPath(join(assets, "trayTemplate.png"));
  icon.setTemplateImage(true);
  const tray = new Tray(icon);
  tray.setToolTip("Hob");
  function update(canRestart: boolean) {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "打开 Hob", click: show },
      { label: "打开数据目录", click: () => { void shell.openPath(home); } },
      { type: "separator" },
      { label: "开机自动启动", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }) },
      { label: "重启内置服务", enabled: canRestart, click: restart },
      { type: "separator" },
      { label: "退出 Hob", role: "quit" },
    ]));
  }
  update(false);
  return { update, destroy: () => tray.destroy() };
}
