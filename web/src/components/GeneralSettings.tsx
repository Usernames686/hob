import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../../../shared/i18n.ts";
import { Icon, type IconName } from "../icons.tsx";
import { PALETTE_SWATCHES, type Palette } from "../palette.ts";
import { changePassword, setComposerModelPicker, setPalette, useApp, type Theme } from "../store.ts";
import { desktopPrefsBridge } from "../desktop-bridge.ts";
import { DesktopGeneralCard } from "./DesktopSettingsCards.tsx";
import { AutoField, SaveFeedback, SaveRow, SettingRow, useSaveFeedback } from "./SettingsFields.tsx";
import { PageHead, Seg } from "./SettingsParts.tsx";
import type { SettingField } from "./SettingsNavigation.tsx";

function Appearance() {
  const { theme, palette } = useApp();
  const feedback = useSaveFeedback();
  const groupId = useId();
  const colors: Record<Palette, string> = {
    default: t("默认"), ocean: t("海盐"), forest: t("森林"), dusk: t("暮紫"), rose: t("玫瑰"),
  };
  const themes: { mode: Theme; label: string }[] = [
    { mode: "system", label: t("跟随系统") },
    { mode: "light", label: t("浅色") },
    { mode: "dark", label: t("深色") },
  ];

  return <section className="pref-block">
    <h2>{t("外观")}</h2>
    <div className="pref-theme" data-setting="theme" tabIndex={-1} role="radiogroup" aria-label={t("主题")}>
      {themes.map(({ mode, label }) => (
        <label key={mode} className="pref-choice">
          <input type="radio" name={groupId + "-theme"} checked={mode === theme} disabled={feedback.busy}
            onChange={() => void feedback.save({ general: { theme: mode } })} />
          <span aria-hidden="true" className={`pref-demo mode-${mode}`}>
            <span className="pref-demo-side"><i /><i /><i /></span>
            <span className="pref-demo-chat"><i /><i /><i /></span>
          </span>
          <span>{label}</span>
        </label>
      ))}
    </div>
    <SaveFeedback message={feedback.message} toast={feedback.message === t("已保存")} />
    <SettingRow field="palette" label={t("配色")} note={t("{color} · 仅此浏览器", { color: colors[palette] })}>
      <div className="pref-swatches" role="radiogroup" aria-label={t("配色")}>
        {PALETTE_SWATCHES.map(({ id, light, dark }) => (
          <label key={id} title={colors[id]} style={{ "--swatch-light": light, "--swatch-dark": dark } as CSSProperties}>
            <input type="radio" name={groupId + "-palette"} aria-label={colors[id]} checked={palette === id}
              onChange={() => setPalette(id)} />
            <span>{palette === id && <Icon name="check" size={16} />}</span>
          </label>
        ))}
      </div>
    </SettingRow>
  </section>;
}

function Fold({ field, label, icon, value, children }: {
  field: SettingField;
  label: string;
  icon: IconName;
  value?: string;
  children: ReactNode;
}) {
  return <details className="pref-fold" data-setting={field}>
    <summary>
      <Icon name={icon} size={17} />
      {label}
      <span className="settings-hint">{value}</span>
      <Icon name="chev" className="settings-chevron" size={15} />
    </summary>
    <div className="pref-fields">{children}</div>
  </details>;
}

function Profile() {
  const about = useApp().settings.settings.general.aboutYou;
  const feedback = useSaveFeedback();
  return <Fold field="profile" icon="user" label={t("个人信息")} value={[about.name, about.language].filter(Boolean).join(" · ")}>
    <p>{t("所有助手都会参考这些信息，留空的项目会被忽略。")}</p>
    <label>{t("称呼")}
      <AutoField label={t("称呼")} placeholder={t("如「王先生」")} value={about.name} onSave={name => feedback.save({ general: { aboutYou: { name: name.trim() } } })} />
    </label>
    <label>{t("回复语言")}
      <AutoField label={t("回复语言")} placeholder={t("如「中文」")} value={about.language} onSave={language => feedback.save({ general: { aboutYou: { language: language.trim() } } })} />
    </label>
    <label>{t("其他偏好")}
      <AutoField label={t("其他偏好")} multiline placeholder={t("如「不要看融资新闻」")} value={about.notes} onSave={notes => feedback.save({ general: { aboutYou: { notes } } })} />
    </label>
    <SaveFeedback message={feedback.message} />
  </Fold>;
}

function ProxySettings() {
  const { proxy, noProxy } = useApp().settings.settings.general;
  const feedback = useSaveFeedback();
  const [input, setInput] = useState(proxy);
  const [focused, setFocused] = useState(false);
  useEffect(() => setInput(proxy), [proxy]);
  const saveProxy = async () => {
    setFocused(false);
    if (input !== proxy && !await feedback.save({ general: { proxy: input } })) setInput(proxy);
  };
  return <Fold field="proxy" icon="globe" label={t("网络代理")} value={proxy ? t("已配置") : t("未配置")}>
    <p>{t("代理适用于模型、插件、联网搜索和助手运行的命令。")}</p>
    <label>{t("代理地址")}
      <span className="field">
        <input aria-label={t("代理地址")} value={focused ? input : maskProxy(input)}
          placeholder={t("如 http://用户名:密码@127.0.0.1:7890")} disabled={feedback.busy}
          onFocus={() => setFocused(true)} onChange={e => setInput(e.target.value)} onBlur={() => void saveProxy()} />
      </span>
    </label>
    <label>{t("不走代理的地址")}
      <AutoField label={t("不走代理的地址")} value={noProxy} placeholder={t("如 localhost,127.0.0.1,::1")}
        onSave={value => feedback.save({ general: { noProxy: value } })} />
    </label>
    <SaveFeedback message={feedback.message} />
  </Fold>;
}

export function GeneralSection() {
  const s = useApp();
  const { timezone, showPage } = s.settings.settings.general;
  const language = useSaveFeedback();
  const zone = useSaveFeedback();
  const page = useSaveFeedback();
  return <>
    <PageHead title={t("通用设置")} />
    <Appearance />
    <section className="pref-block">
      <h2>{t("语言与时间")}</h2>
      <SettingRow field="locale" label={t("界面语言")} feedback={language.message}>
        <Seg label={t("界面语言")} items={[{ key: "zh-CN", label: t("中文") }, { key: "en", label: "English" }]}
          value={s.locale} disabled={language.busy} onChange={locale => void language.save({ general: { locale } })} />
      </SettingRow>
      <SettingRow field="timezone" label={t("时区")} note={t("用于助手和定时任务。")} feedback={zone.message}>
        <TimezoneField value={timezone} onSave={value => zone.save({ general: { timezone: value } })} />
      </SettingRow>
    </section>
    <section className="pref-block">
      <h2>{t("对话")}</h2>
      <SettingRow field="picker" label={t("对话框显示模型选择")} note={t("关闭后仍可从「+」菜单切换。")}>
        <button type="button" className={`tog${s.composerModelPicker ? "" : " off"}`}
          aria-label={t("对话框显示模型选择")} aria-pressed={s.composerModelPicker}
          onClick={() => setComposerModelPicker(!s.composerModelPicker)} />
      </SettingRow>
      <SettingRow field="showPage" label={t("展示页面")} note={t("允许助手用网页展示结果。")} feedback={page.message}>
        <button type="button" className={`tog${showPage === false ? " off" : ""}`} aria-label={t("展示页面")}
          aria-pressed={showPage !== false} disabled={page.busy}
          onClick={() => void page.save({ general: { showPage: showPage === false } })} />
      </SettingRow>
    </section>
    <section className="pref-block">
      <h2>{t("个人与系统")}</h2>
      <Profile />
      <ProxySettings />
      <Fold field="password" icon="lock" label={t("登录密码")}><PasswordSection /></Fold>
    </section>
    {desktopPrefsBridge() && <div className="pref-block" tabIndex={-1} data-setting="device"><DesktopGeneralCard /></div>}
  </>;
}

function timezones(): string[] {
  const list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
  return list ?? [];
}

function maskProxy(value: string): string {
  if (!value) return "";
  try {
    const parsed = new URL(value);
    if (!parsed.username && !parsed.password) return value;
    parsed.username = parsed.username ? "***" : "";
    parsed.password = parsed.password ? "***" : "";
    return parsed.toString();
  } catch {
    return value;
  }
}

function PasswordSection() {
  const [notice, onDone] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => onDone(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!old || !next) {
      onDone(t("请填写旧密码和新密码。"));
      return;
    }
    if (next !== again) {
      onDone(t("两次输入的新密码不一致。"));
      return;
    }
    setBusy(true);
    const error = await changePassword(old, next);
    setBusy(false);
    if (error) {
      onDone(t("修改失败：{error}", { error }));
      return;
    }
    setOld("");
    setNext("");
    setAgain("");
    onDone(t("密码已修改。"));
  };

  return (
    <>
      <div className="field">
        <input type="password" autoComplete="current-password" aria-label={t("旧密码")} placeholder={t("旧密码")} value={old} onChange={(e) => setOld(e.target.value)} />
      </div>
      <div className="field">
        <input type="password" autoComplete="new-password" aria-label={t("新密码")} placeholder={t("新密码")} value={next} onChange={(e) => setNext(e.target.value)} />
      </div>
      <div className="field">
        <input type="password" autoComplete="new-password" aria-label={t("再次输入新密码")} placeholder={t("再次输入新密码")} value={again} onChange={(e) => setAgain(e.target.value)} />
      </div>
      <SaveRow saved={false} error={null}>
        {old || next || again ? <span className="note">{t("未保存的修改")}</span> : null}
        <button className="hob-btn" disabled={busy || !(old || next || again)} onClick={() => { setOld(""); setNext(""); setAgain(""); onDone(""); }}>{t("取消")}</button>
        <button className="hob-btn hob-btn-primary" onClick={() => void submit()} disabled={busy || !old || !next || !again}>
          {busy ? t("正在验证…") : t("保存")}
        </button>
      </SaveRow>
      {notice && <p role="status">{notice}</p>}
    </>
  );
}

function TimezoneField({ value, onSave }: { value: string; onSave: (zone: string) => Promise<boolean> }) {
  const id = useId();
  const [zones] = useState(timezones);
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [error, setError] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const choices = [...new Set([value, "UTC", ...zones])];
  const matches = choices.filter(zone => query === value || zone.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => setQuery(value), [value]);
  useEffect(() => {
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function commit(zone: string) {
    const match = choices.find(choice => choice.toLowerCase() === zone.trim().toLowerCase());
    setOpen(false);
    setActive(-1);
    setError(!match);
    setQuery(match ?? value);
    if (match && match !== value) void onSave(match).then(ok => { if (!ok) setQuery(value); });
  }

  const visible = open && matches.length > 0;
  return <div className="tz">
    <label className="field">
      <input aria-label={t("时区")} value={query} placeholder={t("搜索时区，如 Berlin")} autoComplete="off"
        role="combobox" aria-expanded={visible} aria-autocomplete="list"
        aria-controls={visible ? id : undefined} aria-activedescendant={visible && active >= 0 ? id + active : undefined}
        onFocus={e => { e.currentTarget.select(); setOpen(true); }}
        onClick={() => setOpen(true)}
        onChange={e => { setQuery(e.target.value); setActive(-1); setOpen(true); setError(false); }}
        onBlur={() => { if (open) commit(query); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && open) {
            e.preventDefault();
            commit(value);
          } else if (e.key === "Enter") {
            e.preventDefault();
            commit(matches[active] ?? (matches.length === 1 ? matches[0] : query));
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setActive(Math.min(matches.length - 1, Math.max(0, active + (e.key === "ArrowDown" ? 1 : -1))));
          }
        }} />
      <Icon name="down" size={14} />
    </label>
    {error && <div className="badline" role="status">{t("时区无效，请从列表中选择。")}</div>}
    {visible && <div className="tzlist" id={id} role="listbox" ref={list} aria-label={t("时区")}>
      {matches.map((zone, index) => (
        <button key={zone} id={id + index} role="option" aria-selected={zone === value} tabIndex={-1}
          className={index === active || (active < 0 && zone === value) ? "sel" : ""}
          onMouseDown={e => e.preventDefault()} onClick={() => commit(zone)}>{zone}</button>
      ))}
    </div>}
  </div>;
}
