import type { ReactNode } from "react";
import { t } from "../../../shared/i18n.ts";
import { desktopBridge } from "../desktop-bridge.ts";

export function DirectoryField({ onPick, children }: { onPick: (path: string) => void; children: ReactNode }) {
  const desktop = desktopBridge();
  if (!desktop?.pickDirectory) return children;
  const pick = async () => {
    const path = await desktop.pickDirectory();
    if (path) onPick(path);
  };
  return <div className="desktop-directory">{children}<button type="button" className="hob-btn" onClick={() => void pick()}>{t("选择目录")}</button></div>;
}
