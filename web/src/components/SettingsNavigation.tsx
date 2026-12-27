import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { localeName, t } from "../../../shared/i18n.ts";
import { Icon, type IconName } from "../icons.tsx";
import { desktopPrefsBridge } from "../desktop-bridge.ts";
import { closeSettings, closeSub, setSection, useApp, type SettingsSection } from "../store.ts";
import { SetNavHead, UpdateDot, useUpdateVersion } from "./SettingsParts.tsx";
import "./settings.css";

export type SettingField = "theme" | "palette" | "locale" | "timezone" | "profile" | "proxy" | "password"
  | "showPage" | "picker" | "parallel" | "stall" | "history" | "device";

type Destination = { section: SettingsSection; field?: SettingField };
type Entry = Destination & { label: string; icon: IconName; hint?: string; aliases?: string[] };
type Section = Exclude<SettingsSection, "models">;

const common: Section[] = ["general", "providers", "push", "usage"];
const assistant: Section[] = ["work", "rules", "memory", "skills"];
const extra: Section[] = ["search", "image", "knowledge", "desktop"];

function sectionInfo() {
  return {
    general: { label: t("通用设置"), icon: "gear" },
    providers: { label: t("模型服务"), icon: "layers", aliases: [t("服务商与模型"), "API Key", "OpenAI", "Claude", "provider"] },
    push: { label: t("通知"), icon: "bell", aliases: [t("本机推送"), t("已订阅的设备"), t("推送服务联系邮箱（选填）"), "email"] },
    usage: { label: t("用量与费用"), icon: "chart", aliases: [t("消耗"), t("单价"), "token", "price", "cost"] },
    work: { label: t("任务"), icon: "tasks", aliases: ["jobs"] },
    rules: { label: t("全局规则"), icon: "rule" },
    memory: { label: t("记忆"), icon: "mem", aliases: ["Lore", t("本地记忆")] },
    skills: { label: t("技能"), icon: "book", aliases: [t("导入技能"), "Codex"] },
    search: { label: t("联网搜索"), icon: "globe", aliases: ["web", "SearXNG", "Tavily", "Exa"] },
    image: { label: t("图像生成"), icon: "image", aliases: [t("生成图片"), t("默认尺寸")] },
    knowledge: { label: t("知识库"), icon: "archive", aliases: [t("向量模型"), "embedding"] },
    desktop: { label: t("云桌面"), icon: "monitor", aliases: [t("打开桌面"), "VNC"] },
    about: { label: t("关于 Hob"), icon: "info", aliases: [t("显示更新提示"), t("Hob 版本"), t("数据目录"), "GitHub"] },
  } satisfies Record<Section, Omit<Entry, "section">>;
}

// 搜索只索引设置名称与同义词，不读取用户输入的值。子项直接跳到原表单。
function searchSettings(query: string, info: ReturnType<typeof sectionInfo>): Entry[] {
  const entries: Entry[] = [{ section: "about", ...info.about }];
  for (const [group, sections] of [[t("常用"), common], [t("助手与任务"), assistant], [t("扩展功能"), extra]] as const) {
    for (const section of sections) {
      const item: Entry = { section, ...info[section] };
      entries.push({ ...item, aliases: [...(item.aliases ?? []), group] });
    }
  }
  const add = (section: Section, field: SettingField, label: string, ...aliases: string[]) => {
    entries.push({ section, field, label, aliases, icon: info[section].icon, hint: info[section].label });
  };
  add("general", "theme", t("主题"), t("外观"), t("浅色"), t("深色"), t("跟随系统"), "theme", "dark", "light");
  add("general", "palette", t("配色"), t("海盐"), t("森林"), t("暮紫"), t("玫瑰"), "palette", "color");
  add("general", "locale", t("界面语言"), t("中文"), t("英文"), "English", "language");
  add("general", "timezone", t("时区"), t("定时任务"), "timezone");
  add("general", "showPage", t("展示页面"), t("可视化"), "page");
  add("general", "picker", t("对话框显示模型选择"), t("切换模型"), "model picker");
  add("general", "profile", t("个人信息"), t("称呼"), t("回复语言"), t("偏好"), "profile", "name");
  add("general", "proxy", t("网络代理"), t("不走代理的地址"), "proxy");
  add("general", "password", t("登录密码"), t("修改密码"), "password");
  if (desktopPrefsBridge()) add("general", "device", t("桌面端"), t("开机自动启动"), t("全局唤起快捷键"), "shortcut");
  add("work", "parallel", t("最大并行任务数"), t("并发"), "concurrency");
  add("work", "stall", t("无响应判定时间"), t("超时"), "timeout");
  add("work", "history", t("任务记录"), t("查看全部任务"), "history");
  entries.push({ section: "models", label: t("默认模型与分派"), hint: info.providers.label, icon: "layers",
    aliases: [t("对话模型"), t("任务模型"), t("思考强度"), t("后台模型"), t("辅助模型"), t("整理模型"), t("上下文整理"), "models", "defaults", "thinking", "compaction"] });

  const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, "");
  const key = normalize(query);
  const results = entries.filter(item =>
    [item.label, item.field ?? item.section, ...(item.aliases ?? [])]
      .some(word => normalize(word).includes(key)));
  const score = (entry: Entry) => normalize(entry.label) === key ? 0 : normalize(entry.label).includes(key) ? 1 : 2;
  return results.sort((a, b) => score(a) - score(b));
}

export function SettingsLayout({ narrow, leaving, current, children }: {
  narrow: boolean;
  leaving: boolean;
  current: SettingsSection | null;
  children: ReactNode;
}) {
  const s = useApp();
  const { models, work, image, knowledge, search } = s.settings.settings;
  const info = sectionInfo();
  const active = current === "models" ? "providers" : current;
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [jump, setJump] = useState<Destination | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const updateVersion = useUpdateVersion(s.update, s.updateMuted);
  const showNav = !narrow || !current;
  const results = showNav && query.trim() ? searchSettings(query, info) : null;

  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [current, s.sub]);

  // 同页重复搜索也要定位，历史导航则不重放上一次搜索。
  useLayoutEffect(() => {
    if (!jump?.field) return;
    const target = main.current?.querySelector<HTMLElement>(`[data-setting="${jump.field}"]`);
    if (!target) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    (target.querySelector("summary") ?? target).focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
  }, [jump]);

  useLayoutEffect(() => {
    if (active && extra.includes(active)) setExpanded(true);
    if (!current && list.current && narrow) list.current.scrollTop = scroll.current;
  }, [current, active, narrow]);

  const go = ({ section, field }: Destination) => {
    scroll.current = list.current?.scrollTop ?? 0;
    if (!narrow) setQuery("");
    if (section !== "models" && extra.includes(section)) setExpanded(true);
    setJump({ section, field });
    setSection(section);
  };

  const hints: Partial<Record<Section, string>> = narrow ? {
    general: [({ system: t("跟随系统"), light: t("浅色"), dark: t("深色") })[s.theme], localeName(s.locale)].join(" · "),
    providers: models.roster.length ? t("{n} 个模型", { n: models.roster.length }) : t("未配置"),
    work: t("最多并行 {n} 个", { n: work.maxJobs }),
    search: search.some(p => p.enabled) ? t("已启用") : t("未启用"),
    image: image.source === "off" ? t("未启用") : image.model,
    knowledge: knowledge?.embedding.source === "openai" ? knowledge.embedding.model : t("仅按关键词搜索"),
  } : {};

  function row(item: Entry) {
    const selected = !results && item.section === active;
    return (
      <button type="button" key={item.field ?? item.section}
        className={`settings-link${selected ? " sel" : ""}`}
        aria-current={selected ? "page" : undefined} onClick={() => go(item)}>
        <Icon name={item.icon} size={17} />
        <span className="settings-link-name">{item.label}
          {item.section === "about" && updateVersion && <UpdateDot version={updateVersion} />}
        </span>
        {item.hint && <span className="settings-hint">{item.hint}</span>}
        {narrow && <Icon name="chev" size={15} className="settings-chevron" />}
      </button>
    );
  }

  const sectionRow = (section: Section) => row({ section, ...info[section], hint: hints[section] });
  function group(title: string, items: Section[]) {
    return <section className="settings-group">
      <h2>{title}</h2>
      <div className="settings-links">{items.map(sectionRow)}</div>
    </section>;
  }

  const navigation = showNav && <>
    <div className="setnav-search-wrap">
      <div className="setnav-search">
        <Icon name="search" size={16} className="setnav-search-ic" />
        <input ref={input} type="search" value={query} placeholder={t("搜索设置…")} aria-label={t("搜索设置…")}
          onChange={event => {
            setQuery(event.target.value);
            if (list.current) list.current.scrollTop = 0;
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); }
            if (event.key === "Enter" && results?.length) { event.preventDefault(); go(results[0]); }
          }} />
        {query && <button type="button" className="setnav-search-clear" title={t("清除搜索")} aria-label={t("清除搜索")}
          onClick={() => { setQuery(""); input.current?.focus(); }}>
          <Icon name="close" size={14} />
        </button>}
      </div>
    </div>
    <div className="setnav-scroll" ref={list}>
      {results ? (
        results.length ? <section className="settings-results">
          <div className="settings-links">{results.map(row)}</div>
        </section> : <div role="status" className="setnav-empty">{t("没有匹配的设置项")}</div>
      ) : <>
        {group(t("常用"), common)}
        {group(t("助手与任务"), assistant)}
        <div className="settings-group">
          <div className="settings-links">
            <button type="button" className="settings-link settings-more" aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}>
              <Icon name="plugin" size={17} />
              <span className="settings-link-name">{t("扩展功能")}
                {!expanded && <small>{t("搜索、图像、知识库、云桌面")}</small>}
              </span>
              <Icon name="down" size={16} className="settings-chevron" />
            </button>
            {expanded && <div className="settings-extra">{extra.map(sectionRow)}</div>}
            {sectionRow("about")}
          </div>
        </div>
      </>}
    </div>
  </>;

  return (
    <div className={`setpage settings-page${narrow ? " narrow" : ""}${leaving ? " leaving" : ""}`}>
      {narrow ? <>
        <div className="sethead">
          <button type="button" className="hob-icon-btn" aria-label={t("返回")}
            onClick={!current ? closeSettings : s.sub ? closeSub : () => { setJump(null); setSection(null); }}>
            <Icon name="left" size={18} />
          </button>
          <h1 className="t">{s.sub?.title ?? (active ? info[active].label : t("设置"))}</h1>
        </div>
        {showNav && <nav className="settings-menu" aria-label={t("设置")}>{navigation}</nav>}
      </> : (
        <nav className="setnav" aria-label={t("设置")}>
          <SetNavHead title={t("设置")} onBack={closeSettings} />
          {navigation}
        </nav>
      )}
      {current && <main className="setmain" ref={main}>{children}</main>}
    </div>
  );
}
