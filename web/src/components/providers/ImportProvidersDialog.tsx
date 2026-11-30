// 从本机导入弹窗：读取本机其他客户端保存的服务商配置并批量导入。
import { useEffect, useState, type FormEvent } from "react";
import { t } from "../../../../shared/i18n.ts";
import type { ProviderImportItem, ProviderImportView, ProvidersView } from "../../../../shared/types.ts";
import { importProviders, loadProviderImports } from "../../store.ts";
import { DialogShell } from "../DialogShell.tsx";
import { Empty } from "../Empty.tsx";
import { providerApiLabel } from "./protocol-presets.ts";

function importKeyLabel(key: ProviderImportItem["key"]): string {
  if (key === "literal" || key === "env") return t("包含 Key");
  if (key === "command") return t("需手动填写");
  return t("无 Key");
}

export function ImportProvidersDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (next: ProvidersView, count: number) => void;
}) {
  const [view, setView] = useState<ProviderImportView | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadProviderImports().then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setView(result.view);
      setChosen(new Set(result.view.items.filter((item) => item.selectable && !item.exists).map((item) => item.id)));
    });
  }, []);

  const toggle = (id: string) =>
    setChosen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !chosen.size) return;
    setBusy(true);
    setError(null);
    const ids = [...chosen];
    const result = await importProviders(ids);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onImported(result.view, ids.length);
    onClose();
  };

  return (
    <DialogShell
      label={t("从本机导入")}
      title={t("从本机导入服务商")}
      className="ms-dialog"
      dismissible={!busy}
      onClose={onClose}
      onSubmit={(e) => void handleSubmit(e)}
      actions={
        <>
          <button type="button" className="hob-btn" disabled={busy} onClick={onClose}>{t("取消")}</button>
          <button type="submit" className="hob-btn hob-btn-primary" disabled={busy || !chosen.size}>
            {busy ? t("正在导入…") : t("导入所选")}
          </button>
        </>
      }
    >
      <div className="note" style={{ marginBottom: 10 }}>
        {t("读取本机其他客户端保存的服务商配置。来源文件只读，导入后 Key 存入 Hob，不再显示。")}
      </div>
      {view === null ? (
        error ? null : <Empty>{t("正在读取…")}</Empty>
      ) : (
        <>
          <div className="sline" style={{ marginBottom: 8 }}>{t("来源：{source}", { source: view.source })}</div>
          {view.items.length ? (
            <div className="ms-import-list">
              {view.items.map((item) => (
                <label className={`list-row setting-row${item.selectable ? "" : " gone"}`} key={item.id}>
                  <input
                    type="checkbox"
                    className="rcheck"
                    checked={chosen.has(item.id)}
                    disabled={!item.selectable || busy}
                    onChange={() => toggle(item.id)}
                  />
                  <div className="rmain">
                    <div className="rname">
                      {item.id}
                      <span className="rtags">
                        <span className="rtag">
                          {item.kind === "builtin"
                            ? t("内置服务商")
                            : t("兼容接口{api}", { api: item.api ? ` · ${providerApiLabel(item.api)}` : "" })}
                        </span>
                        {item.models ? <span className="rtag">{t("{n} 个模型", { n: item.models })}</span> : null}
                        {item.exists ? <span className="rtag">{t("将覆盖")}</span> : null}
                      </span>
                    </div>
                    {item.baseUrl ? <div className="rprov mono">{item.baseUrl}</div> : null}
                    <div className="rfoot">
                      <span className={item.key === "none" && !item.note ? "rtag bad" : "rtag"}>
                        {importKeyLabel(item.key)}
                      </span>
                    </div>
                    {item.note ? <div className="note">{item.note}</div> : null}
                  </div>
                </label>
              ))}
            </div>
          ) : (
            <Empty>{t("未找到可导入的配置。")}</Empty>
          )}
        </>
      )}
      {error ? <div className="badline" role="status" style={{ marginTop: 8 }}>{error}</div> : null}
    </DialogShell>
  );
}
