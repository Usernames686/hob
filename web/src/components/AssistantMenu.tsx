// 助手 / 群聊的右键 / 长按菜单：放在顶部、取消置顶、收起、设置。桌面右键，手机长按约 500ms。
import { t } from "../../../shared/i18n.ts";
import { useEffect, useRef } from "react";
import { useLeave } from "../motion.ts";
import { closeAssistantMenu, openAssistantMenu, openAssistantPanel, openGroupSettings, patchAssistant, pinConversation, select, selectGroup, unpinConversation, useApp } from "../store.ts";
import { useHoldMenu, type HoldMenuHandlers } from "./hold-menu.ts";

export type AssistantMenuHandlers = HoldMenuHandlers;

/**
 * 挂在助手 / 群头像或列表行上：右键或长按弹菜单。
 * 长按弹出后还会跟一次 click，takeHeld 让那个 click 不算数（不然会顺手把对话打开）。
 */
export function useAssistantMenu(item: { id: string }): {
  handlers: AssistantMenuHandlers;
  takeHeld: () => boolean;
} {
  return useHoldMenu((x, y) => openAssistantMenu(item.id, x, y));
}

/** 菜单本体（挂在 App 上，两种布局共用）。 */
export function AssistantMenu() {
  const s = useApp();
  const menu = s.menu;
  const leave = useLeave(Boolean(menu), 165);
  const lastMenu = useRef(menu);
  if (menu) lastMenu.current = menu;
  const shown = menu ?? (leave.mounted ? lastMenu.current : null);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) closeAssistantMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeAssistantMenu(); }
    };
    // 捕获阶段：点在其他控件上也先关菜单
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  if (!leave.mounted || !shown) return null;
  const a = s.assistants.find((x) => x.id === shown.id);
  const g = a ? null : s.groups.find((x) => x.id === shown.id);
  if (!a && !g) return null;

  const run = (fn: () => void) => {
    closeAssistantMenu();
    fn();
  };
  // 贴着窗口边弹的时候往里收，菜单不出界
  const items = a ? (a.primary ? 1 : 3) : 2;
  const left = Math.max(8, Math.min(shown.x, window.innerWidth - 172));
  const top = Math.max(8, Math.min(shown.y, window.innerHeight - (items * 34 + 16)));

  if (g) {
    const pinned = Boolean(s.groupPrefs[g.id]?.pinned);
    return (
      <div className={`amenu${leave.leaving ? " leaving" : ""}`} ref={box} style={{ left, top, transformOrigin: `${shown.x - left}px ${shown.y - top}px` }} onContextMenu={(e) => e.preventDefault()}>
        <button onClick={() => run(() => void (pinned ? unpinConversation(g.id) : pinConversation(g.id)))}>
          {pinned ? t("取消置顶") : t("放在顶部")}
        </button>
        <button
          onClick={() =>
            run(() => {
              void selectGroup(g.id, false);
              openGroupSettings(g.parentId ?? g.id);
            })
          }
        >
          {t("编辑群")}
        </button>
      </div>
    );
  }

  return (
    <div className={`amenu${leave.leaving ? " leaving" : ""}`} ref={box} style={{ left, top, transformOrigin: `${shown.x - left}px ${shown.y - top}px` }} onContextMenu={(e) => e.preventDefault()}>
      {a!.primary ? null : (
        <button onClick={() => run(() => void patchAssistant(a!.id, { pinned: !a!.pinned }))}>
          {a!.pinned ? t("取消置顶") : t("放在顶部")}
        </button>
      )}
      {a!.primary ? null : (
        <button onClick={() => run(() => void patchAssistant(a!.id, { hidden: !a!.hidden }))}>
          {a!.hidden ? t("放回列表") : t("收起这个助手")}
        </button>
      )}
      <button
        onClick={() =>
          run(() => {
            void select(a!.id, false);
            openAssistantPanel();
          })
        }
      >
        {t("助手设置")}
      </button>
    </div>
  );
}
