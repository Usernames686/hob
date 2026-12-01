// 左栏：搜索和回首页 + 置顶助手和群 + 首页各组（待确认 / 进行中 / 对话 / 最近任务 / 定时任务）+ 底部设置。
// 置顶跟着整栏一起滚，「设置」固定在底部；置顶头像可以按住拖着换位置。
import { t } from "../../../shared/i18n.ts";
import { conversations, pinList } from "../home.ts";
import { Icon } from "../icons.tsx";
import { useRows } from "../motion.ts";
import { goHome, openKnowledge, openPlugins, openSettings, openStars, toggleSideCollapsed, useApp } from "../store.ts";
import { cmdkShortcut, triggerCommandPalette } from "./CommandPalette.tsx";
import { HomeSections, pinLayout, Pin } from "./HomeSections.tsx";
import { GroupPin } from "./Groups.tsx";
import { PlusButton } from "./GroupCreate.tsx";
import { usePinDrag } from "./PinDrag.ts";
import { UpdateDot, useUpdateVersion } from "./SettingsParts.tsx";

export function SidebarFooter() {
  const s = useApp();
  const updateVersion = useUpdateVersion(s.update, s.updateMuted);
  const pluginUpdateCount = (s.pluginUpdates ?? []).length;

  return (
    <div className="side-foot">
      <div className="side-foot-dock">
        <button className="frow frow-stars" aria-label={t("收藏")} data-tip={t("收藏")} onClick={openStars}>
          <Icon name="star" size={18} />
        </button>
        <button
          className="frow"
          aria-label={t("插件")}
          data-tip={pluginUpdateCount > 0 ? `${t("插件")} · ${t("{n} 个插件有新版本", { n: pluginUpdateCount })}` : t("插件")}
          onClick={() => openPlugins()}
        >
          <Icon name="plugin" size={18} />
          {pluginUpdateCount > 0 ? <UpdateDot label={t("{n} 个插件有新版本", { n: pluginUpdateCount })} /> : null}
        </button>
        <button className="frow" aria-label={t("知识库")} data-tip={t("知识库")} onClick={openKnowledge}>
          <Icon name="archive" size={18} />
        </button>
        <button
          className="frow frow-settings"
          aria-label={t("设置")}
          data-tip={updateVersion ? `${t("设置")} · ${t("有新版本 {version}", { version: updateVersion })}` : t("设置")}
          onClick={openSettings}
        >
          <Icon name="gear" size={18} />
          {updateVersion ? <UpdateDot version={updateVersion} /> : null}
        </button>
      </div>
    </div>
  );
}

export function Sidebar() {
  const s = useApp();
  const pins = pinList(conversations(s.assistants, s.groups, s.groupPrefs, s.approvals, s.assistantTopics), "");
  const drag = usePinDrag(pins, false, () => true);
  const pinRows = useRows(drag.order, (row) => row.id);
  const layout = pinLayout(pins.length);

  return (
    <aside className="side">
      <div className="side-top">
        <button
          type="button"
          className="search"
          title={t("搜索对话和消息")}
          aria-label={t("搜索对话和消息")}
          onClick={triggerCommandPalette}
        >
          <Icon name="search" size={15} />
          <span className="search-text">{t("搜索")}</span>
          <kbd className="search-kbd">{cmdkShortcut()}</kbd>
        </button>
        {s.sel || s.gsel ? <button className="hob-icon-btn" title={t("收起左栏")} aria-label={t("收起左栏")} onClick={toggleSideCollapsed}><Icon name="panel" size={18} style={{ transform: "scaleX(-1)" }} /></button> : null}
        <button className={`hob-icon-btn side-home${!s.sel && !s.gsel ? " on" : ""}`} title={t("首页")} onClick={goHome}>
          <Icon name="home" size={18} />
        </button>
        <PlusButton />
      </div>
      <div className="side-scroll">
        <div className={`pins${layout.cls}${drag.locked ? " locked" : ""}`} ref={drag.grid}>
          {pinRows.map((row) => (
            <div
              className={["srow", row.state === "still" ? "" : row.state, drag.className(row.item.id)].filter(Boolean).join(" ")}
              key={row.key}
              data-pin={row.key}
            >
              <div className="srowclip">
                {row.item.kind === "assistant" ? (
                  <Pin a={row.item.a} sel={row.item.id === s.sel} size={layout.size} drag={drag.target(row.item.id)} />
                ) : (
                  <GroupPin g={row.item.g} sel={row.item.id === s.gsel} size={layout.size} drag={drag.target(row.item.id)} />
                )}
                {drag.unpin && drag.lifted === row.item.id ? <span className="pin-unpin-tag">{t("松手取消置顶")}</span> : null}
              </div>
            </div>
          ))}
        </div>
        <HomeSections size={42} markSel />
      </div>
      <SidebarFooter />
    </aside>
  );
}
