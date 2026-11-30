// 单模型配置弹窗：编辑名称、单模型协议覆盖、能力参数、思考档与分派用途说明（避免列表页层层展开变乱）。
import { useState, type FormEvent } from "react";
import { t } from "../../../../shared/i18n.ts";
import { contextText } from "../../../../shared/model-note.ts";
import type {
  ModelInfo,
  ModelThinkingView,
  ProviderApi,
  ProviderModelSetting,
  RosterEntry,
  SettingsFile,
} from "../../../../shared/types.ts";
import { BrandIcon, modelBrand } from "../../brand-icons.tsx";
import { DialogShell } from "../DialogShell.tsx";
import { DEFAULT_CONTEXT, DEFAULT_MAX_TOKENS, ThinkingLevels } from "../ModelParams.tsx";
import { Select } from "../Select.tsx";
import {
  CONTEXT_PRESETS,
  MAX_TOKENS_PRESETS,
  protocolList,
  providerApiLabel,
} from "./protocol-presets.ts";

export function ModelConfigDialog({
  providerId,
  providerName,
  providerKind,
  providerApi,
  model,
  thinkingInfo,
  rosterEntry,
  modelInfo,
  defaultRoles,
  onClose,
  onSaveModel,
  onRemoveModel,
  onThinkingSaved,
  renderUseEditor,
}: {
  providerId: string;
  providerName: string;
  providerKind: "builtin" | "custom";
  providerApi?: ProviderApi;
  model: ProviderModelSetting | ModelThinkingView;
  thinkingInfo?: ModelThinkingView;
  rosterEntry?: RosterEntry;
  modelInfo?: ModelInfo;
  defaultRoles: string[];
  onClose: () => void;
  onSaveModel?: (patch: Partial<ProviderModelSetting>) => Promise<boolean>;
  onRemoveModel?: () => Promise<boolean>;
  onThinkingSaved: (thinking: ModelThinkingView, settings: SettingsFile) => void;
  renderUseEditor?: (entry: RosterEntry, info?: ModelInfo) => React.ReactNode;
}) {
  const editable = providerKind === "custom";
  const customModel = editable ? (model as ProviderModelSetting) : null;

  const [name, setName] = useState(model.name || "");
  const [api, setApi] = useState<ProviderApi | "">(customModel?.api ?? "");
  const [baseUrl, setBaseUrl] = useState(customModel?.baseUrl ?? "");
  const [image, setImage] = useState(Boolean(model.input?.includes("image")));
  const [reasoning, setReasoning] = useState(Boolean(model.reasoning));
  const [contextWindow, setContextWindow] = useState(String(customModel?.contextWindow ?? model.contextWindow ?? DEFAULT_CONTEXT));
  const [maxTokens, setMaxTokens] = useState(String(customModel?.maxTokens ?? DEFAULT_MAX_TOKENS));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const isDefault = defaultRoles.length > 0;
  const ref = `${providerId}/${model.id}`;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editable || !onSaveModel) {
      onClose();
      return;
    }
    const ctxNum = Math.round(Number(contextWindow));
    const maxNum = Math.round(Number(maxTokens));
    if (!Number.isFinite(ctxNum) || ctxNum <= 0) {
      setError(t("上下文窗口必须为正整数。"));
      return;
    }
    if (!Number.isFinite(maxNum) || maxNum <= 0) {
      setError(t("单次最多输出必须为正整数。"));
      return;
    }
    setBusy(true);
    setError(null);
    const ok = await onSaveModel({
      name: name.trim() || undefined,
      api: api || undefined,
      baseUrl: baseUrl.trim() || undefined,
      input: image ? ["text", "image"] : ["text"],
      reasoning,
      contextWindow: ctxNum,
      maxTokens: maxNum,
    });
    setBusy(false);
    if (ok) onClose();
    else setError(t("保存失败，请检查地址或参数格式。"));
  };

  const handleRemove = async () => {
    if (!onRemoveModel || busy) return;
    setBusy(true);
    const ok = await onRemoveModel();
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <DialogShell
      label={t("配置模型")}
      title={model.name || model.id}
      className="ms-dialog"
      dismissible={!busy}
      onClose={onClose}
      onSubmit={(e) => void handleSubmit(e)}
      actions={
        <>
          {editable && !isDefault ? (
            confirmRemove ? (
              <div className="ms-inline-confirm">
                <span>{t("确认移除？")}</span>
                <button type="button" className="hob-btn" disabled={busy} onClick={() => setConfirmRemove(false)}>{t("取消")}</button>
                <button type="button" className="hob-btn hob-btn-danger" disabled={busy} onClick={() => void handleRemove()}>{t("移除")}</button>
              </div>
            ) : (
              <button type="button" className="hob-btn ms-btn-ghost-danger" disabled={busy} onClick={() => setConfirmRemove(true)}>
                {t("移除模型")}
              </button>
            )
          ) : null}
          <span className="sp" />
          {editable ? (
            <>
              <button type="button" className="hob-btn" disabled={busy} onClick={onClose}>{t("取消")}</button>
              <button type="submit" className="hob-btn hob-btn-primary" disabled={busy}>
                {busy ? t("正在保存…") : t("保存")}
              </button>
            </>
          ) : (
            <button type="button" className="hob-btn hob-btn-primary" onClick={onClose}>{t("完成")}</button>
          )}
        </>
      }
    >
      <div className="ms-mcfg-head">
        <BrandIcon size={34} brand={modelBrand(model.id, model.name, providerId, providerName)} />
        <div className="ms-mcfg-meta">
          <div className="mono ms-mcfg-ref">{ref}</div>
          {defaultRoles.length ? (
            <div className="ms-mcfg-roles">
              {defaultRoles.map((role) => <span className="mrole" key={role}>{role}</span>)}
            </div>
          ) : null}
        </div>
      </div>

      <div className="ms-mcfg-body">
        {editable ? (
          <div className="ms-mcfg-section">
            <div className="lbl">{t("基础与协议")}</div>
            <div className="ms-grid-2">
              <div className="srow">
                <div className="lbl sub">{t("显示名称")}</div>
                <div className="field">
                  <input value={name} placeholder={model.id} disabled={busy} onChange={(e) => setName(e.target.value)} />
                </div>
              </div>
              <div className="srow">
                <div className="lbl sub">{t("接口协议")}</div>
                <Select
                  value={api}
                  disabled={busy}
                  aria-label={t("接口协议")}
                  onChange={(v) => setApi(v as ProviderApi | "")}
                  options={[
                    { value: "", label: providerApi ? t("跟随服务商（{api}）", { api: providerApiLabel(providerApi) }) : t("跟随服务商") },
                    ...protocolList().map((p) => ({ value: p.key, label: `${p.shortLabel} · ${p.label}` })),
                  ]}
                />
              </div>
            </div>
            {api ? (
              <div className="srow" style={{ marginTop: 8 }}>
                <div className="lbl sub">{t("单独服务地址（选填，留空则沿用服务商地址）")}</div>
                <div className="field">
                  <input value={baseUrl} placeholder={t("留空沿用服务商地址")} disabled={busy} onChange={(e) => setBaseUrl(e.target.value)} />
                </div>
              </div>
            ) : null}

            <div className="lbl" style={{ marginTop: 14 }}>{t("模型能力")}</div>
            <div className="ms-mcfg-card">
              <div className="mline">
                <span>{t("能看图（多模态视觉输入）")}</span>
                <button type="button" className={`tog${image ? "" : " off"}`} aria-label={t("能看图")} aria-pressed={image} disabled={busy} onClick={() => setImage(!image)} />
              </div>
              <div className="mline">
                <span>{t("会推理（支持思考强度档位）")}</span>
                <button type="button" className={`tog${reasoning ? "" : " off"}`} aria-label={t("会推理")} aria-pressed={reasoning} disabled={busy} onClick={() => setReasoning(!reasoning)} />
              </div>
              <div className="ms-num-row">
                <div className="ms-num-top">
                  <span>{t("上下文窗口（token）")}</span>
                  <div className="field provider-model-ctx">
                    <input type="number" min={1} value={contextWindow} disabled={busy} onChange={(e) => setContextWindow(e.target.value)} />
                  </div>
                </div>
                <div className="ms-quick-chips">
                  {CONTEXT_PRESETS.map((p) => (
                    <button key={p.label} type="button" className={`ms-chip${Number(contextWindow) === p.value ? " on" : ""}`} disabled={busy} onClick={() => setContextWindow(String(p.value))}>
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="ms-num-row">
                <div className="ms-num-top">
                  <span>{t("单次最多输出（token）")}</span>
                  <div className="field provider-model-ctx">
                    <input type="number" min={1} value={maxTokens} disabled={busy} onChange={(e) => setMaxTokens(e.target.value)} />
                  </div>
                </div>
                <div className="ms-quick-chips">
                  {MAX_TOKENS_PRESETS.map((p) => (
                    <button key={p.label} type="button" className={`ms-chip${Number(maxTokens) === p.value ? " on" : ""}`} disabled={busy} onClick={() => setMaxTokens(String(p.value))}>
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="ms-mcfg-section">
            <div className="lbl">{t("模型规格（由内置目录提供）")}</div>
            <div className="kvcard">
              <div className="kvrow"><span className="k">{t("图片输入")}</span><span className="v">{model.input?.includes("image") ? t("支持") : t("不支持")}</span></div>
              <div className="kvrow"><span className="k">{t("推理")}</span><span className="v">{model.reasoning ? t("支持") : t("不支持")}</span></div>
              {model.contextWindow ? <div className="kvrow"><span className="k">{t("上下文")}</span><span className="v">{contextText(model.contextWindow)}</span></div> : null}
            </div>
          </div>
        )}

        {(reasoning || thinkingInfo?.reasoning) && thinkingInfo ? (
          <div className="ms-mcfg-section">
            <ThinkingLevels modelRef={ref} info={thinkingInfo} disabled={busy} onSaved={onThinkingSaved} />
          </div>
        ) : null}

        {rosterEntry && renderUseEditor ? (
          <div className="ms-mcfg-section">
            {renderUseEditor(rosterEntry, modelInfo)}
          </div>
        ) : null}

        {isDefault ? (
          <div className="note">{t("该模型正被设为默认模型，不能从服务商移除；如需移除请先在「默认模型与分派」中更换。")}</div>
        ) : null}
        {error ? <div className="badline" role="status">{error}</div> : null}
      </div>
    </DialogShell>
  );
}
