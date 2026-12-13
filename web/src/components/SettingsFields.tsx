import { useEffect, useState, type ReactNode } from "react";
import { t } from "../../../shared/i18n.ts";
import type { SettingsFile, SettingsPatch } from "../../../shared/types.ts";
import { getState, saveSettings } from "../store.ts";
import { SaveMessage, useSaveMessage } from "./SaveMessage.tsx";
import type { SettingField } from "./SettingsNavigation.tsx";

export function SettingRow({ field, label, note, children, feedback }: {
  field?: SettingField;
  label: string;
  note?: string;
  children: ReactNode;
  feedback?: string | null;
}) {
  return <div className="pref-row" data-setting={field} tabIndex={field ? -1 : undefined}>
    <div className="pref-copy">
      <div>{label}</div>
      {note && <p>{note}</p>}
    </div>
    {children}
    {feedback && <SaveFeedback message={feedback} toast={feedback === t("已保存")} />}
  </div>;
}

/** 保存行。lead 放在最左边（测试连接这类），和保存按钮同一行。 */
export function SaveRow({
  saved,
  error,
  children,
  lead,
}: {
  saved: boolean;
  error: string | null;
  children: ReactNode;
  lead?: ReactNode;
}) {
  return (
    <div className="sfoot">
      {lead}
      {saved && !error ? <span className="okline">{t("已保存")}</span> : null}
      {error ? <span className="badline">{error}</span> : null}
      <span className="sp" />
      {children}
    </div>
  );
}

export function useSaveFeedback() {
  const [message, setMessage] = useSaveMessage();
  const [busy, setBusy] = useState(false);
  const save = async (patch: SettingsPatch | ((settings: SettingsFile["settings"]) => SettingsPatch)) => {
    setBusy(true);
    const ok = await saveSettings(patch);
    setBusy(false);
    setMessage(ok ? t("已保存") : getState().notice ?? t("保存失败，请重试。"));
    return ok;
  };
  return { save, busy, message };
}

/** toast：整页级的保存提示浮在右上角，出现和消失都不把页面内容顶下去。 */
export function SaveFeedback({ message, toast = false }: { message: string | null; toast?: boolean }) {
  return message ? <SaveMessage message={message} toast={toast} /> : null;
}

export function AutoField({ value, label, placeholder, multiline, numeric, onSave }: { value: string; label: string; placeholder?: string; multiline?: boolean; numeric?: boolean; onSave: (value: string) => Promise<boolean> }) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(value), [value]);
  const commit = async () => {
    if (busy || text === value) return;
    setBusy(true);
    const ok = await onSave(text);
    setBusy(false);
    if (!ok) setText(value);
  };
  const props = {
    "aria-label": label,
    inputMode: numeric ? "numeric" as const : undefined,
    value: text, placeholder, disabled: busy,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(e.target.value),
    onBlur: () => void commit(),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        e.currentTarget.blur();
      }
    },
  };
  return <span className="field">{multiline ? <textarea {...props} rows={3} /> : <input {...props} />}</span>;
}
