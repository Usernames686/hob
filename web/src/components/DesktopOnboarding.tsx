// 桌面端首次启动引导：准备环境 → 连接首个模型 → 外观与称呼。
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../../shared/i18n.ts";
import { guessModelScores } from "../../../shared/model-note.ts";
import type { ProviderImportView, ProvidersView } from "../../../shared/types.ts";
import { BrandIcon, providerBrand } from "../brand-icons.tsx";
import { desktopPrefsBridge, type DesktopPrefs } from "../desktop-bridge.ts";
import { closeDesktopOnboarding, syncDesktopPrefs, useDesktopEnvironment, useDesktopPrefs, useManualDesktopOnboarding } from "../desktop-state.ts";
import { Icon } from "../icons.tsx";
import type { Palette } from "../palette.ts";
import { Avatar } from "../sprites.tsx";
import {
  getState,
  loadProviderImports,
  loadProviders,
  saveSettings,
  setPalette,
  useApp,
  type Theme,
} from "../store.ts";
import { Disclosure } from "./Disclosure.tsx";
import { PalettePicker, Seg } from "./SettingsParts.tsx";
import { AddProviderDialog } from "./providers/AddProviderDialog.tsx";
import { ImportProvidersDialog } from "./providers/ImportProvidersDialog.tsx";
import { providerApiShortLabel } from "./providers/protocol-presets.ts";

export function DesktopOnboarding() {
  const s = useApp();
  const manualOpen = useManualDesktopOnboarding();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const prefs = useDesktopPrefs();
  const [providersView, setProvidersView] = useState<ProvidersView | null>(null);
  const [providerError, setProviderError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [importView, setImportView] = useState<ProviderImportView | null>(null);

  const [moving, setMoving] = useState(false);
  const [moveMsg, setMoveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [notifyMsg, setNotifyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [nameInput, setNameInput] = useState(s.settings.settings.general.aboutYou.name);
  const [finishing, setFinishing] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const bridge = desktopPrefsBridge();
  const visible = Boolean(bridge) && (manualOpen || (s.phase === "ready" && prefs?.onboardingDone === false));
  const [env, setEnv] = useDesktopEnvironment(visible);
  const windows = env?.platform === "win32";

  // 手动重新打开引导时刷新状态并回到第 1 步
  useEffect(() => {
    if (!visible || !bridge) return;
    setStep(0);
    setSaveFailed(false);
    setMoveMsg(null);
    setNotifyMsg(null);
    setNameInput(getState().settings.settings.general.aboutYou.name);
    setShowAdd(false);
    setShowImport(false);
    let active = true;
    setImportView(null);
    void loadProviderImports().then((result) => {
      if (active && result.ok) setImportView(result.view);
    }).catch(() => {});
    return () => { active = false; };
  }, [visible, bridge]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setProvidersView(null);
    setProviderError("");
    void loadProviders().then((result) => {
      if (!active) return;
      if (result.ok) setProvidersView(result.view);
      else setProviderError(result.error);
    }).catch((error: unknown) => {
      if (active) setProviderError(error instanceof Error ? error.message : String(error));
    });
    return () => { active = false; };
  }, [visible, attempt]);

  if (!visible || !bridge) return null;
  const closeLabel = windows ? t("关闭窗口时最小化到系统托盘") : t("关闭窗口时驻留菜单栏");

  const updatePref = async (patch: Partial<DesktopPrefs>) => {
    try { syncDesktopPrefs(await bridge.setPrefs(patch)); }
    catch { setSaveFailed(true); }
  };

  const handleMove = async () => {
    if (moving) return;
    setMoving(true);
    setMoveMsg(null);
    try {
      const res = await bridge.moveToApplications();
      if (res.ok) {
        setMoveMsg({ ok: true, text: t("已移至「应用程序」文件夹") });
        void bridge.getEnvironment().then(setEnv).catch(() => {});
      } else {
        setMoveMsg({ ok: false, text: res.error || t("未能自动移动，可手动将 Hob 拖入「应用程序」。") });
      }
    } catch {
      setMoveMsg({ ok: false, text: t("未能自动移动，可手动将 Hob 拖入「应用程序」。") });
    } finally {
      setMoving(false);
    }
  };

  const handleTestNotify = async () => {
    setNotifyMsg(null);
    try {
      const res = await bridge.sendTestNotification();
      setNotifyMsg(res.ok ? { ok: true, text: windows ? t("测试通知已发送") : t("测试通知已发送，请在屏幕右上角查看或允许通知权限。") } : { ok: false, text: res.error || t("无法发送测试通知。") });
    } catch {
      setNotifyMsg({ ok: false, text: t("无法发送测试通知。") });
    }
  };

  /** 新增或导入服务商后，若默认对话/任务模型为空，自动选第一个可用模型，让新手开箱即聊。 */
  const ensureDefaultModels = async (next: ProvidersView, preferredProviderId?: string) => {
    setProvidersView(next);
    const models = getState().settings.settings.models;
    if (models.conversation.ref && models.work.ref) return;

    const targetProvider = preferredProviderId
      ? next.providers.find((p) => p.id === preferredProviderId)
      : next.providers[0];
    if (!targetProvider) return;
    const providerModels = next.models[targetProvider.id] ?? [];
    const first = providerModels[0];
    if (!first) return;

    const ref = first.ref;
    const hasRoster = models.roster.some((r) => r.ref === ref);
    const nextRoster = hasRoster
      ? models.roster
      : [
          ...models.roster,
          {
            ref,
            note: "",
            scores: guessModelScores({ id: first.id, name: first.name, reasoning: first.reasoning }),
            scoresConfirmed: false,
          },
        ];
    const defaultThinking = first.reasoning && first.levels.some((l) => l.level === "medium") ? "medium" : "off";
    await saveSettings({
      models: {
        roster: nextRoster,
        ...(!models.conversation.ref ? { conversation: { ref, thinking: "off" } } : {}),
        ...(!models.work.ref ? { work: { ref, thinking: defaultThinking } } : {}),
      },
    });
  };

  const finish = async (saveProfile: boolean) => {
    if (finishing) return;
    setFinishing(true);
    setSaveFailed(false);
    try {
      if (saveProfile) {
        const trimmed = nameInput.trim();
        if (trimmed !== s.settings.settings.general.aboutYou.name) {
          if (!await saveSettings({ general: { aboutYou: { name: trimmed } } })) {
            setSaveFailed(true);
            return;
          }
        }
      }
      syncDesktopPrefs(await bridge.setPrefs({ onboardingDone: true }));
      closeDesktopOnboarding();
    } catch {
      setSaveFailed(true);
    } finally {
      setFinishing(false);
    }
  };

  const dark = s.theme === "dark" || (s.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const themeOptions: { key: Theme; label: string }[] = [
    { key: "system", label: t("跟随系统") },
    { key: "light", label: t("浅色") },
    { key: "dark", label: t("深色") },
  ];
  const paletteOptions: { key: Palette; label: string }[] = [
    { key: "default", label: t("默认") },
    { key: "ocean", label: t("海盐") },
    { key: "forest", label: t("森林") },
    { key: "dusk", label: t("暮紫") },
    { key: "rose", label: t("玫瑰") },
  ];

  const configuredProviders = providersView?.providers ?? [];
  const importableCount = importView?.items.filter((i) => i.selectable && !i.exists).length ?? 0;
  const builtinName = (id: string) => providersView?.builtin.find((b) => b.id === id)?.name ?? id;

  const steps = [
    { idx: 0 as const, label: t("准备环境") },
    { idx: 1 as const, label: t("连接模型") },
    { idx: 2 as const, label: t("外观与称呼") },
  ];

  return createPortal(
    <div className="ob-backdrop" role="dialog" aria-modal="true" aria-label={t("欢迎使用 Hob 桌面端")}>
      <div className="ob-card">
        <div className="ob-stepper" role="tablist">
          {steps.map((item) => (
            <button
              key={item.idx}
              type="button"
              role="tab"
              aria-selected={step === item.idx}
              className={`ob-step${step === item.idx ? " active" : step > item.idx ? " done" : ""}`}
              onClick={() => setStep(item.idx)}
            >
              <span className="ob-step-num">{step > item.idx ? <Icon name="check" size={11} /> : item.idx + 1}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        <div className="ob-body">
          {step === 0 ? (
            <div className="ob-pane">
              <div className="ob-hero">
                <Avatar sprite="sphere" size={64} free live interactive follow ambient />
                <h2 className="ob-title">{t("欢迎来到 Hob 桌面端")}</h2>
                <p className="ob-desc">{t("你的本地 AI 助手工作台。聊天记录、模型密钥与文件都在本机保存，只需半分钟即可就绪。")}</p>
              </div>

              {!windows && env?.canMoveToApplications ? (
                <div className="ob-callout">
                  <div className="ob-callout-main">
                    <div className="ob-callout-title">{t("建议移至「应用程序」文件夹")}</div>
                    <div className="note">
                      {env.canInstallInPlace
                        ? t("移至「应用程序」文件夹便于日常打开与管理。")
                        : t("当前位置不支持原地更新。请将 Hob 移至可写的「应用程序」文件夹。")}
                    </div>
                  </div>
                  <button type="button" className="hob-btn hob-btn-primary" disabled={moving} onClick={() => void handleMove()}>
                    {moving ? t("正在移动…") : t("一键移至应用")}
                  </button>
                </div>
              ) : null}
              {moveMsg ? <div className={moveMsg.ok ? "okline" : "badline"}>{moveMsg.text}</div> : null}

              <div className="group-card settings-card ob-list">
                <div className="mline">
                  <div className="ob-row-info">
                    <span className="k">{t("系统通知权限")}</span>
                    <span className="note">{t("助手完成长任务或需要你审批操作时提醒")}</span>
                  </div>
                  <div className="ctl" style={{ gap: 6 }}>
                    {windows && <button type="button" className="hob-btn" onClick={() => void bridge.openSystemPrivacy("notifications")}>{t("打开通知设置")}</button>}
                    <button type="button" className="hob-btn" onClick={() => void handleTestNotify()}>
                      {t("测试授权")}
                    </button>
                  </div>
                </div>
                {notifyMsg ? <div className={`ob-inline-note ${notifyMsg.ok ? "okline" : "badline"}`}>{notifyMsg.text}</div> : null}

                <div className="mline">
                  <div className="ob-row-info">
                    <span className="k">{t("开机自动启动")}</span>
                    <span className="note">{windows ? t("登录系统时自动在后台启动 Hob") : t("登录 macOS 时自动在后台启动 Hob")}</span>
                  </div>
                  <button
                    type="button"
                    className={`tog${prefs?.openAtLogin ? "" : " off"}`}
                    aria-label={t("开机自动启动")}
                    aria-pressed={Boolean(prefs?.openAtLogin)}
                    disabled={!prefs}
                    onClick={() => void updatePref({ openAtLogin: !prefs?.openAtLogin })}
                  />
                </div>

                <div className="mline">
                  <div className="ob-row-info">
                    <span className="k">{closeLabel}</span>
                    <span className="note">{windows ? t("后台任务会继续运行，单击系统托盘图标可重新打开 Hob。") : t("点左上角红叉隐藏到顶部菜单栏，后台任务不断开")}</span>
                  </div>
                  <button
                    type="button"
                    className={`tog${prefs?.closeToTray !== false ? "" : " off"}`}
                    aria-label={closeLabel}
                    aria-pressed={prefs?.closeToTray !== false}
                    disabled={!prefs}
                    onClick={() => void updatePref({ closeToTray: !(prefs?.closeToTray !== false) })}
                  />
                </div>
              </div>

              {env && !windows && <Disclosure
                className="ob-privacy"
                label={t("文件夹访问与系统权限说明（按需）")}
                open={privacyOpen}
                onToggle={() => setPrivacyOpen(!privacyOpen)}
              >
                <div className="ob-privacy-body">
                  <p className="note">{t("Hob 默认不索取多余系统权限。当你让助手读取桌面、文稿或项目目录时，macOS 会自动弹出一次性授权提示。如需跨目录无阻碍读写，也可按需在系统设置中开启「完全磁盘访问权限」。")}</p>
                  <div className="ctl" style={{ gap: 8, flexWrap: "wrap" }}>
                    <button type="button" className="hob-btn" onClick={() => void bridge.openSystemPrivacy("all-files")}>
                      {t("打开完全磁盘访问设置")}
                    </button>
                    <button type="button" className="hob-btn" onClick={() => void bridge.openSystemPrivacy("notifications")}>
                      {t("打开通知设置")}
                    </button>
                  </div>
                </div>
              </Disclosure>}
            </div>
          ) : step === 1 ? (
            <div className="ob-pane">
              <div className="ob-hero compact">
                <h2 className="ob-title">{t("连接你的第一个 AI 模型")}</h2>
                <p className="ob-desc">{t("支持 OpenAI Chat、OpenAI Responses、Anthropic、Google Gemini 协议及 40+ 官方内置目录。API Key 仅保存在本机。")}</p>
              </div>

              {!providersView && (providerError
                ? <div className="badline" role="alert">{t("加载失败：{error}", { error: providerError })} <button className="hob-btn" onClick={() => setAttempt((n) => n + 1)}>{t("重试")}</button></div>
                : <div className="note" role="status">{t("正在加载…")}</div>)}
              {configuredProviders.length ? (
                <div className="group-card settings-card ob-prov-done">
                  <div className="ob-done-head">
                    <span className="okline">{t("已配置 {n} 个服务商，可以开始对话", { n: configuredProviders.length })}</span>
                    <button type="button" className="hob-btn" disabled={!providersView} onClick={() => setShowAdd(true)}>
                      <Icon name="plus" size={14} />
                      {t("再添加一个")}
                    </button>
                  </div>
                  <div className="ob-prov-chips">
                    {configuredProviders.map((p) => {
                      const label = p.kind === "builtin" ? builtinName(p.id) : p.name;
                      return (
                        <div className="ob-prov-chip" key={p.id}>
                          <BrandIcon size={22} brand={providerBrand(p.id, label, providersView?.models[p.id])} />
                          <span>{label}</span>
                          <span className="note">{p.kind === "builtin" ? t("内置") : providerApiShortLabel(p.api)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="ob-connect-grid">
                  <button type="button" className="ob-connect-card primary" disabled={!providersView} onClick={() => setShowAdd(true)}>
                    <div className="ob-connect-ic"><Icon name="plus" size={20} /></div>
                    <div className="ob-connect-title">{t("添加模型服务商")}</div>
                    <div className="note">{t("填写官方 API Key 或配置中转站（含预设模板与自动拉取模型）")}</div>
                  </button>
                  {importableCount > 0 ? (
                    <button type="button" className="ob-connect-card" onClick={() => setShowImport(true)}>
                      <div className="ob-connect-ic"><Icon name="doc" size={20} /></div>
                      <div className="ob-connect-title">{t("从本机一键导入 ({n})", { n: importableCount })}</div>
                      <div className="note">{t("检测到本机其他客户端已有服务商配置，只读复制到 Hob")}</div>
                    </button>
                  ) : null}
                </div>
              )}

              <div className="note" style={{ textAlign: "center" }}>
                {t("添加完成后会自动设为默认模型，随时可在「设置 → 模型服务」里增改。")}
              </div>
            </div>
          ) : (
            <div className="ob-pane">
              <div className="ob-hero compact">
                <h2 className="ob-title">{t("调整你的工作台风格")}</h2>
                <p className="ob-desc">{t("选一套顺眼的配色，让助手知道怎么称呼你（都可以随时在通用设置里修改）。")}</p>
              </div>

              <div className="formcard ob-style-card">
                <div className="srow">
                  <div className="lbl sub">{t("你的称呼（选填）")}</div>
                  <div className="field">
                    <input
                      value={nameInput}
                      placeholder={t("如「王先生」或你的昵称")}
                      onChange={(e) => setNameInput(e.target.value)}
                    />
                  </div>
                </div>

                <div className="srow">
                  <div className="lbl sub">{t("主题")}</div>
                  <Seg
                    items={themeOptions}
                    value={s.theme}
                    onChange={(theme) => void saveSettings({ general: { theme } })}
                  />
                </div>

                <div className="srow">
                  <div className="lbl sub">{t("配色")}</div>
                  <PalettePicker
                    items={paletteOptions}
                    value={s.palette}
                    dark={dark}
                    onChange={setPalette}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="ob-foot">
          {saveFailed && <span className="badline" role="alert">{t("保存失败，请重试。")}</span>}
          <button type="button" className="hob-btn" disabled={finishing} onClick={() => void finish(false)}>
            {t("跳过引导")}
          </button>
          <span className="sp" />
          {step > 0 ? (
            <button type="button" className="hob-btn" disabled={finishing} onClick={() => setStep((step - 1) as 0 | 1)}>
              {t("上一步")}
            </button>
          ) : null}
          {step < 2 ? (
            <button type="button" className="hob-btn hob-btn-primary" onClick={() => setStep((step + 1) as 1 | 2)}>
              {step === 1 && configuredProviders.length === 0 ? t("稍后配置，下一步") : t("下一步")}
            </button>
          ) : (
            <button type="button" className="hob-btn hob-btn-primary" disabled={finishing} onClick={() => void finish(true)}>
              {finishing ? t("正在进入…") : t("开始使用 Hob")}
            </button>
          )}
        </div>
      </div>

      {showAdd && providersView ? (
        <AddProviderDialog
          view={providersView}
          onClose={() => setShowAdd(false)}
          onAdded={(next, newId) => { void ensureDefaultModels(next, newId); }}
        />
      ) : null}

      {showImport ? (
        <ImportProvidersDialog
          onClose={() => setShowImport(false)}
          onImported={(next) => { void ensureDefaultModels(next); }}
        />
      ) : null}
    </div>,
    document.body,
  );
}
