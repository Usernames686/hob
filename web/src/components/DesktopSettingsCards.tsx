// 桌面端设置与 GitHub Releases 更新。
import { useEffect, useRef, useState } from "react";
import { t } from "../../../shared/i18n.ts";
import { SHORTCUT_UNAVAILABLE, desktopPrefsBridge, desktopUpdateBridge, type DesktopPrefs } from "../desktop-bridge.ts";
import { openDesktopOnboarding, syncDesktopPrefs, useDesktopEnvironment, useDesktopPrefs, useDesktopUpdate } from "../desktop-state.ts";
import { fmtBytes } from "../util.ts";
import { Icon } from "../icons.tsx";
import { Disclosure } from "./Disclosure.tsx";
import { Markdown } from "./Markdown.tsx";
import { Select } from "./Select.tsx";
import { Group } from "./SettingsParts.tsx";

function fmtDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** 设置 → 通用设置 */
export function DesktopGeneralCard() {
  const bridge = desktopPrefsBridge();
  const prefs = useDesktopPrefs();
  const [env, setEnv] = useDesktopEnvironment();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [moving, setMoving] = useState(false);

  if (!bridge || !env) return null;
  const windows = env.platform === "win32";
  const closeLabel = windows ? t("关闭窗口时最小化到系统托盘") : t("关闭窗口时驻留菜单栏");
  const status = msg ?? (prefs?.globalShortcutUnavailable ? { ok: false, text: t("无法注册此快捷键，请选择其他组合。") } : null);

  const updatePref = async (patch: Partial<DesktopPrefs>) => {
    setMsg(null);
    try { syncDesktopPrefs(await bridge.setPrefs(patch)); }
    catch (error) {
      setMsg({ ok: false, text: error instanceof Error && error.message.includes(SHORTCUT_UNAVAILABLE)
        ? t("无法注册此快捷键，请选择其他组合。") : t("保存失败，请重试。") });
    }
  };

  const handleMove = async () => {
    if (moving) return;
    setMoving(true);
    setMsg(null);
    try {
      const res = await bridge.moveToApplications();
      if (res.ok) {
        setMsg({ ok: true, text: t("已移至「应用程序」文件夹") });
        void bridge.getEnvironment().then(setEnv).catch(() => {});
      } else {
        setMsg({ ok: false, text: res.error || t("未能自动移动，可手动将 Hob 拖入「应用程序」。") });
      }
    } catch {
      setMsg({ ok: false, text: t("未能自动移动，可手动将 Hob 拖入「应用程序」。") });
    } finally {
      setMoving(false);
    }
  };

  const handleTestNotify = async () => {
    setMsg(null);
    try {
      const res = await bridge.sendTestNotification();
      setMsg(res.ok ? { ok: true, text: t("测试通知已发送") } : { ok: false, text: res.error || t("无法发送测试通知。") });
    } catch {
      setMsg({ ok: false, text: t("无法发送测试通知。") });
    }
  };

  return (
    <Group>
      <div className="lbl">{windows ? t("Windows 桌面端") : t("macOS 桌面端")}</div>
      <div className="group-card settings-card">
        <div className="mline">
          <span className="k">{t("开机自动启动")}</span>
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
          <span className="k">{closeLabel}</span>
          <button
            type="button"
            className={`tog${prefs?.closeToTray !== false ? "" : " off"}`}
            aria-label={closeLabel}
            aria-pressed={prefs?.closeToTray !== false}
            disabled={!prefs}
            onClick={() => void updatePref({ closeToTray: !(prefs?.closeToTray !== false) })}
          />
        </div>
        {typeof prefs?.globalShortcut === "string" && <div className="mline">
          <span className="k">{t("全局唤起快捷键")}</span>
          <Select
            className="pick"
            aria-label={t("全局唤起快捷键")}
            value={prefs.globalShortcut}
            options={[
              { value: "Alt+Space", label: windows ? "Alt + Space" : "⌥ + Space" },
              { value: "CommandOrControl+Shift+Space", label: windows ? "Ctrl + Shift + Space" : "⇧⌘ Space" },
              ...(prefs?.globalShortcut && !["Alt+Space", "CommandOrControl+Shift+Space", "Alt+Shift+H"].includes(prefs.globalShortcut) ? [{ value: prefs.globalShortcut, label: prefs.globalShortcut, disabled: true }] : []),
              { value: "Alt+Shift+H", label: windows ? "Alt + Shift + H" : "⌥⇧H" },
              { value: "", label: t("不启用") },
            ]}
            onChange={(value) => void updatePref({ globalShortcut: value })}
          />
        </div>}
        {!windows && env.canMoveToApplications ? (
          <div className="mline">
            <span className="k">{t("移至「应用程序」文件夹")}</span>
            <button type="button" className="hob-btn" disabled={moving} onClick={() => void handleMove()}>
              {moving ? t("正在移动…") : t("一键移至应用")}
            </button>
          </div>
        ) : null}
      </div>
      <div className="ctl" style={{ gap: 8, flexWrap: "wrap", marginTop: 4 }}>
        <button type="button" className="hob-btn" onClick={() => void handleTestNotify()}>
          {t("测试系统通知")}
        </button>
        <button type="button" className="hob-btn" onClick={() => void bridge.openSystemPrivacy(windows ? "notifications" : "all-files")}>
          {windows ? t("打开通知设置") : t("磁盘访问权限")}
        </button>
        {env?.homeDir ? (
          <button type="button" className="hob-btn" onClick={() => void bridge.revealPath(env.homeDir)}>
            {windows ? t("在资源管理器中显示数据目录") : t("在 Finder 打开数据目录")}
          </button>
        ) : null}
        <button type="button" className="hob-btn" onClick={openDesktopOnboarding}>
          {t("重新查看新手引导")}
        </button>
      </div>
      {status ? <div className={status.ok ? "okline" : "badline"} role="status">{status.text}</div> : null}
      <div className="note">{windows ? t("后台任务会继续运行，单击系统托盘图标可重新打开 Hob。") : t("关闭窗口驻留菜单栏后，后台任务仍会继续执行；可随时从顶部菜单栏图标重新打开或退出。")}</div>
    </Group>
  );
}

/** 设置 → 关于 */
export function DesktopUpdaterCard() {
  const bridge = desktopUpdateBridge();
  const state = useDesktopUpdate();
  const [notesOpen, setNotesOpen] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const autoInstallHot = useRef(false);

  const runInstall = async () => {
    if (!bridge || installing) return;
    setInstalling(true);
    setInstallError(null);
    try {
      const res = await bridge.installUpdate();
      if (!res.ok) {
        setInstallError(res.error ? t(res.error) : t("启动更新安装失败，请重试。"));
      }
    } catch {
      setInstallError(t("启动更新安装失败，请重试。"));
    } finally {
      setInstalling(false);
    }
  };

  useEffect(() => {
    if (!autoInstallHot.current || !state) return;
    if (state.status === "ready" && state.installMode === "hot") {
      autoInstallHot.current = false;
      void runInstall();
    } else if (state.status === "error" || state.status === "idle" || state.status === "available") {
      autoInstallHot.current = false;
    }
  }, [state]);

  if (!bridge || !state) return null;

  const busyCheck = state.status === "checking" || state.status === "downloading" || state.status === "verifying";

  const handleCheck = () => {
    autoInstallHot.current = false;
    setInstallError(null);
    void bridge.checkForUpdates();
  };

  const handleDownload = () => {
    setInstallError(null);
    autoInstallHot.current = state.status === "available" && state.installMode === "hot";
    void bridge.downloadUpdate();
  };

  const handleCancel = () => {
    autoInstallHot.current = false;
    void bridge.cancelUpdateDownload();
  };

  const handleInstall = () => runInstall();

  return (
    <div className="du-card">
      <div className="du-head">
        <div className="du-head-main">
          <div className="du-title">
            <span>{t("软件更新")}</span>
            <span className="du-repo-pill mono">{state.repo}</span>
          </div>
          <div className="note">
            {t("通过 GitHub Releases 同步更新（当前 v{ver}）", { ver: state.currentVersion })}
          </div>
        </div>
        <button type="button" className="hob-btn" disabled={busyCheck || installing} onClick={handleCheck}>
          <Icon name={state.status === "checking" ? "spin" : "retry"} size={14} className={state.status === "checking" ? "ms-spin" : undefined} />
          {state.status === "checking" ? t("正在检查…") : t("检查更新")}
        </button>
      </div>

      {state.status === "idle" ? (
        <div className="du-status note">{t("点击「检查更新」查看 GitHub Releases 是否有新版本。")}</div>
      ) : null}

      {state.status === "up-to-date" ? (
        <div className="du-status okline">
          <Icon name="check" size={14} />
          <span>{t("已是最新版本 (v{ver})", { ver: state.latestVersion })}</span>
        </div>
      ) : null}

      {state.status === "available" ? (
        <div className="du-release">
          <div className="du-release-top">
            <span className="du-new-ver">{t("发现新版本 v{ver}", { ver: state.latestVersion })}</span>
            {state.publishedAt ? <span className="note">{fmtDate(state.publishedAt)}</span> : null}
            {state.assetSize ? <span className="note">{fmtBytes(state.assetSize)}</span> : null}
          </div>
          {state.releaseNotes.trim() ? (
            <Disclosure
              className="du-notes"
              label={t("查看更新日志")}
              open={notesOpen}
              onToggle={() => setNotesOpen(!notesOpen)}
            >
              <div className="du-notes-body"><Markdown text={state.releaseNotes} /></div>
            </Disclosure>
          ) : null}
          <div className="du-acts">
            <button type="button" className="hob-btn hob-btn-primary" onClick={handleDownload}>
              <Icon name="dl" size={14} />
              {state.installMode === "hot" ? t("一键快速更新") : t("下载并更新")}
            </button>
            <button type="button" className="hob-btn" onClick={() => void bridge.openExternal(state.releaseUrl)}>
              {t("在 GitHub 查看")}
              <Icon name="out" size={13} />
            </button>
          </div>
        </div>
      ) : null}

      {state.status === "downloading" ? (
        <div className="du-progress-wrap">
          <div className="du-progress-top">
            <span>{t("正在下载 v{ver}…", { ver: state.latestVersion })}</span>
            <span className="mono">{Math.round(state.percent)}%</span>
          </div>
          <div className="du-bar" role="progressbar" aria-valuenow={Math.round(state.percent)} aria-valuemin={0} aria-valuemax={100}>
            <div className="du-bar-fill" style={{ width: `${Math.max(2, Math.min(100, state.percent))}%` }} />
          </div>
          <div className="du-progress-foot">
            <span className="note mono">
              {fmtBytes(state.receivedBytes)}
              {state.totalBytes > 0 ? ` / ${fmtBytes(state.totalBytes)}` : ""}
              {state.bytesPerSecond > 0 ? ` · ${fmtBytes(state.bytesPerSecond)}/s` : ""}
            </span>
            <button type="button" className="hob-btn" onClick={handleCancel}>{t("取消下载")}</button>
          </div>
        </div>
      ) : null}

      {state.status === "verifying" ? (
        <div className="du-status note">
          <Icon name="spin" size={14} className="ms-spin" />
          <span>{t("正在校验下载文件完整性 (SHA-256)…")}</span>
        </div>
      ) : null}

      {state.status === "ready" ? (
        <div className="du-release">
          <div className="du-status okline">
            <Icon name="check" size={14} />
            <span>{t("v{ver} 已下载并校验通过，随时可以安装", { ver: state.latestVersion })}</span>
          </div>
          {state.installMode === "hot" ? (
            <div className="note">{t("轻量热更新包，将仅重启内置服务并刷新页面，保留所有数据与系统权限。")}</div>
          ) : state.installMode === "dmg" ? (
            <div className="note">{t("当前运行目录不支持原地替换，点击后将打开 DMG 安装包，拖入「应用程序」覆盖即可。")}</div>
          ) : state.installMode === "installer" ? (
            <div className="note">{t("Hob 将退出，安装程序将覆盖更新当前版本，保留你的数据与配置。")}</div>
          ) : (
            <div className="note">{t("点击后将自动停止本地服务、替换应用并重新启动 Hob，你的数据与配置不受影响。")}</div>
          )}
          <div className="du-acts">
            <button type="button" className="hob-btn hob-btn-primary" disabled={installing} onClick={() => void handleInstall()}>
              {installing
                ? state.installMode === "hot" ? t("正在应用更新…") : t("正在准备重启…")
                : state.installMode === "hot"
                  ? t("立即更新并刷新")
                  : state.installMode === "inplace"
                    ? t("立即重启并更新")
                    : t("打开安装包")}
            </button>
          </div>
        </div>
      ) : null}

      {state.status === "error" ? (
        <div className="du-error">
          <div className="badline" role="status">{t(state.error)}</div>
          <div className="du-acts">
            <button type="button" className="hob-btn" onClick={handleCheck}>{t("重试")}</button>
            {state.releaseUrl ? (
              <button type="button" className="hob-btn" onClick={() => void bridge.openExternal(state.releaseUrl!)}>
                {t("打开 GitHub Releases")}
                <Icon name="out" size={13} />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {installError ? <div className="badline" role="status" style={{ marginTop: 8 }}>{installError}</div> : null}
    </div>
  );
}
