// 右栏上半：服务商头部 + 可折叠连接配置卡片 + 4 协议卡片 + 实时路径预览 + 折叠高级选项（自定义 Headers、兼容参数、删除）。
import { useEffect, useMemo, useState } from "react";
import { t } from "../../../../shared/i18n.ts";
import { protocolPreview } from "../../../../shared/model-infer.ts";
import type {
  ProviderApi,
  ProviderView,
  ProvidersView,
} from "../../../../shared/types.ts";
import { BrandIcon, providerBrand } from "../../brand-icons.tsx";
import { Icon } from "../../icons.tsx";
import { removeProvider, saveProvider, testProviderConnection } from "../../store.ts";
import { Disclosure } from "../Disclosure.tsx";
import { Select } from "../Select.tsx";
import {
  hostOf,
  protocolList,
  protocolWarningText,
  providerApiShortLabel,
} from "./protocol-presets.ts";

export interface ProviderConn {
  status: "connected" | "failed" | "testing";
  ms?: number;
  fingerprint: string;
}

interface HeaderRow {
  k: string;
  v: string;
}

function headersFromExtra(extra: Record<string, unknown> | undefined): HeaderRow[] {
  const raw = extra?.headers;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, unknown>)
    .filter(([, v]) => typeof v === "string")
    .map(([k, v]) => ({ k, v: String(v) }));
}

function headersToRecord(rows: HeaderRow[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.k.trim();
    if (!k) continue;
    out[k] = row.v.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

export function ProviderEditor({
  view,
  provider,
  conn,
  narrow,
  onBack,
  onSaved,
  onDeleted,
  onConnection,
}: {
  view: ProvidersView;
  provider: ProviderView;
  conn?: ProviderConn;
  narrow?: boolean;
  onBack?: () => void;
  onSaved: (next: ProvidersView, message: string) => void;
  onDeleted: (next: ProvidersView) => void;
  onConnection: (id: string, status: "connected" | "failed", ms?: number) => void;
}) {
  const builtinName = view.builtin.find((b) => b.id === provider.id)?.name ?? provider.id;
  const displayName = provider.kind === "builtin" ? builtinName : provider.name;

  const [collapsed, setCollapsed] = useState(false);
  const [name, setName] = useState(provider.kind === "custom" ? provider.name : builtinName);
  const [api, setApi] = useState<ProviderApi>(provider.kind === "custom" ? provider.api : "openai-completions");
  const [baseUrl, setBaseUrl] = useState(provider.kind === "custom" ? provider.baseUrl : (provider.baseUrl ?? ""));
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [headers, setHeaders] = useState<HeaderRow[]>(() =>
    provider.kind === "custom" ? headersFromExtra(provider.extra) : [],
  );
  const [maxTokensField, setMaxTokensField] = useState<string>(() => {
    if (provider.kind !== "custom") return "";
    const compat = provider.extra?.compat as Record<string, unknown> | undefined;
    return typeof compat?.maxTokensField === "string" ? compat.maxTokensField : "";
  });
  const [thinkingFormat, setThinkingFormat] = useState<string>(() => {
    if (provider.kind !== "custom") return "";
    const compat = provider.extra?.compat as Record<string, unknown> | undefined;
    return typeof compat?.thinkingFormat === "string" ? compat.thinkingFormat : "";
  });

  const [advOpen, setAdvOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 切换服务商或服务端刷新后同步表单
  useEffect(() => {
    setName(provider.kind === "custom" ? provider.name : builtinName);
    setApi(provider.kind === "custom" ? provider.api : "openai-completions");
    setBaseUrl(provider.kind === "custom" ? provider.baseUrl : (provider.baseUrl ?? ""));
    setKey("");
    setShowKey(false);
    setHeaders(provider.kind === "custom" ? headersFromExtra(provider.extra) : []);
    const compat = provider.kind === "custom" ? (provider.extra?.compat as Record<string, unknown> | undefined) : undefined;
    setMaxTokensField(typeof compat?.maxTokensField === "string" ? compat.maxTokensField : "");
    setThinkingFormat(typeof compat?.thinkingFormat === "string" ? compat.thinkingFormat : "");
    setAdvOpen(false);
    setConfirmDelete(false);
    setTestMsg(null);
    setError(null);
  }, [provider, builtinName]);

  const initialHeaders = useMemo(
    () => (provider.kind === "custom" ? headersToRecord(headersFromExtra(provider.extra)) : undefined),
    [provider],
  );
  const currentHeaders = useMemo(() => headersToRecord(headers), [headers]);

  const dirty = useMemo(() => {
    if (key.trim()) return true;
    if (provider.kind === "builtin") {
      return baseUrl.trim() !== (provider.baseUrl ?? "");
    }
    const compat = (provider.extra?.compat as Record<string, unknown> | undefined) ?? {};
    const origMax = typeof compat.maxTokensField === "string" ? compat.maxTokensField : "";
    const origThink = typeof compat.thinkingFormat === "string" ? compat.thinkingFormat : "";
    return (
      name.trim() !== provider.name ||
      api !== provider.api ||
      baseUrl.trim() !== provider.baseUrl ||
      JSON.stringify(currentHeaders ?? {}) !== JSON.stringify(initialHeaders ?? {}) ||
      maxTokensField !== origMax ||
      thinkingFormat !== origThink
    );
  }, [provider, key, name, api, baseUrl, currentHeaders, initialHeaders, maxTokensField, thinkingFormat]);

  const preview = useMemo(
    () => (provider.kind === "custom" ? protocolPreview(api, baseUrl) : null),
    [provider.kind, api, baseUrl],
  );
  const protocols = protocolList();

  const runTest = async () => {
    if (testing || busy) return;
    setTesting(true);
    setError(null);
    setTestMsg(null);
    const started = performance.now();
    const payload = provider.kind === "builtin"
      ? {
          kind: "builtin" as const,
          id: provider.id,
          ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
          ...(key.trim() ? { apiKey: key.trim() } : {}),
        }
      : {
          kind: "custom" as const,
          id: provider.id,
          api,
          baseUrl: baseUrl.trim(),
          ...(key.trim() ? { apiKey: key.trim() } : {}),
          ...(currentHeaders ? { headers: currentHeaders } : {}),
        };
    const err = await testProviderConnection(payload);
    const ms = Math.max(1, Math.round(performance.now() - started));
    setTesting(false);
    if (!dirty) onConnection(provider.id, err ? "failed" : "connected", err ? undefined : ms);
    if (err) {
      setTestMsg({ ok: false, text: err });
      return;
    }
    setTestMsg({ ok: true, text: t("连接成功 · {ms}ms", { ms }) });
  };

  const handleSave = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    setError(null);
    let body: Record<string, unknown>;
    if (provider.kind === "builtin") {
      body = {
        kind: "builtin",
        ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
        ...(key.trim() ? { key: key.trim() } : {}),
      };
    } else {
      const nextExtra: Record<string, unknown> = { ...(provider.extra ?? {}) };
      if (currentHeaders) nextExtra.headers = currentHeaders;
      else delete nextExtra.headers;

      const nextCompat: Record<string, unknown> = {
        ...(nextExtra.compat && typeof nextExtra.compat === "object" && !Array.isArray(nextExtra.compat)
          ? (nextExtra.compat as Record<string, unknown>)
          : {}),
      };
      if (maxTokensField) nextCompat.maxTokensField = maxTokensField;
      else delete nextCompat.maxTokensField;
      if (thinkingFormat) nextCompat.thinkingFormat = thinkingFormat;
      else delete nextCompat.thinkingFormat;
      if (Object.keys(nextCompat).length) nextExtra.compat = nextCompat;
      else delete nextExtra.compat;

      body = {
        kind: "custom",
        name: name.trim(),
        api,
        baseUrl: baseUrl.trim(),
        models: provider.models,
        ...(Object.keys(nextExtra).length ? { extra: nextExtra } : {}),
        ...(key.trim() ? { key: key.trim() } : {}),
      };
    }

    const res = await saveProvider(provider.id, body);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setKey("");
    setTestMsg(null);
    onSaved(res.view, t("已保存"));
  };

  const handleDelete = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await removeProvider(provider.id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onDeleted(res.view);
  };

  const affectedRoles = (["conversation", "work"] as const).filter((role) =>
    view.settings.settings.models[role].ref.startsWith(`${provider.id}/`),
  );

  const statusPill = (() => {
    if (!provider.keyConfigured) return { cls: "status-pill provider-status-bad", text: t("未填 Key") };
    if (testing || conn?.status === "testing") return { cls: "status-pill provider-status-muted", text: t("检测中…") };
    if (conn?.status === "connected") {
      return {
        cls: "status-pill provider-status-ok",
        text: conn.ms !== undefined ? `${t("已连接")} · ${conn.ms}ms` : t("已连接"),
      };
    }
    if (conn?.status === "failed") return { cls: "status-pill provider-status-bad", text: t("连接失败") };
    return { cls: "status-pill provider-status-muted", text: t("未验证") };
  })();

  const subMeta = provider.kind === "builtin"
    ? [t("官方内置"), provider.baseUrl ? hostOf(provider.baseUrl) : ""].filter(Boolean).join(" · ")
    : [providerApiShortLabel(provider.api), hostOf(provider.baseUrl)].filter(Boolean).join(" · ");

  return (
    <div className="ms-editor">
      {narrow && onBack ? (
        <button type="button" className="subback" onClick={onBack}>
          <Icon name="left" size={15} />
          {t("全部服务商")}
        </button>
      ) : null}

      <div className="ms-editor-head">
        <BrandIcon size={40} brand={providerBrand(provider.id, displayName, view.models[provider.id])} />
        <div className="rmain">
          <div className="ms-editor-title-row">
            <span className="ms-editor-title">{displayName}</span>
            <span className={statusPill.cls}>{statusPill.text}</span>
          </div>
          <div className="rprov mono">{subMeta}</div>
        </div>
        <div className="ms-editor-acts">
          <button
            type="button"
            className="hob-btn"
            disabled={busy || testing || (provider.kind === "custom" && !baseUrl.trim())}
            onClick={() => void runTest()}
          >
            {testing ? t("检测中…") : t("测试连接")}
          </button>
          {dirty ? (
            <button type="button" className="hob-btn hob-btn-primary" disabled={busy} onClick={() => void handleSave()}>
              {busy ? t("保存中…") : t("保存")}
            </button>
          ) : null}
        </div>
      </div>

      {testMsg ? (
        <div className={testMsg.ok ? "okline" : "badline"} role="status" style={{ marginTop: 6 }}>
          {testMsg.text}
        </div>
      ) : null}
      {error ? (
        <div className="badline" role="status" style={{ marginTop: 6 }}>
          {error}
        </div>
      ) : null}

      <div className={`ms-conn-card${collapsed ? " collapsed" : ""}`}>
        <button type="button" className="ms-conn-toggle" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
          <span className="ms-conn-toggle-title">{t("连接配置")}</span>
          {collapsed ? (
            <span className="ms-conn-summary mono">
              {provider.kind === "custom" ? `${providerApiShortLabel(api)} · ${hostOf(baseUrl)}` : (baseUrl ? hostOf(baseUrl) : t("官方默认地址"))}
              {" · "}
              {provider.keyConfigured ? t("Key 已保存") : t("未填 Key")}
            </span>
          ) : null}
          <Icon name={collapsed ? "chev" : "down"} size={14} />
        </button>

        {!collapsed ? (
          <div className="ms-conn-body">
            {provider.kind === "builtin" ? (
              <div className="ms-grid-2">
                <div className="srow">
                  <div className="lbl sub">API Key</div>
                  <div className="field ms-secret-field">
                    <input
                      type={showKey ? "text" : "password"}
                      value={key}
                      placeholder={provider.keyConfigured ? t("已保存，留空保持不变") : "sk-…"}
                      disabled={busy}
                      onChange={(e) => setKey(e.target.value)}
                    />
                    <button type="button" className="ms-eye-btn" onClick={() => setShowKey(!showKey)} aria-label={showKey ? t("隐藏") : t("显示")}>
                      <Icon name={showKey ? "eyeoff" : "eye"} size={15} />
                    </button>
                  </div>
                </div>
                <div className="srow">
                  <div className="lbl sub">{t("自定义代理地址（选填）")}</div>
                  <div className="field">
                    <input
                      value={baseUrl}
                      placeholder={t("留空使用官方默认地址")}
                      disabled={busy}
                      onChange={(e) => setBaseUrl(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="srow">
                  <div className="lbl sub">{t("接口协议")}</div>
                  <div className="ms-proto-grid">
                    {protocols.map((p) => (
                      <button
                        type="button"
                        key={p.key}
                        className={`ms-proto-card${api === p.key ? " sel" : ""}`}
                        disabled={busy}
                        onClick={() => setApi(p.key)}
                      >
                        <span className="ms-proto-title">{p.shortLabel}</span>
                        <span className="ms-proto-desc">{p.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ms-grid-2">
                  <div className="srow">
                    <div className="lbl sub">{t("名称")}</div>
                    <div className="field">
                      <input value={name} placeholder={t("如「我的中转」")} disabled={busy} onChange={(e) => setName(e.target.value)} />
                    </div>
                  </div>
                  <div className="srow">
                    <div className="lbl sub">API Key</div>
                    <div className="field ms-secret-field">
                      <input
                        type={showKey ? "text" : "password"}
                        value={key}
                        placeholder={provider.keyConfigured ? t("已保存，留空保持不变") : "sk-…"}
                        disabled={busy}
                        onChange={(e) => setKey(e.target.value)}
                      />
                      <button type="button" className="ms-eye-btn" onClick={() => setShowKey(!showKey)} aria-label={showKey ? t("隐藏") : t("显示")}>
                        <Icon name={showKey ? "eyeoff" : "eye"} size={15} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="srow">
                  <div className="lbl sub">{t("服务地址 (Base URL)")}</div>
                  <div className="field">
                    <input
                      value={baseUrl}
                      placeholder={protocols.find((p) => p.key === api)?.placeholderUrl ?? "https://api.example.com/v1"}
                      disabled={busy}
                      onChange={(e) => setBaseUrl(e.target.value)}
                    />
                  </div>
                  {preview ? (
                    <div className="ms-url-preview">
                      <div className="ms-url-line">
                        <span className="ms-url-tag">{t("对话")}</span>
                        <span className="mono">{preview.chatUrl}</span>
                      </div>
                      <div className="ms-url-line">
                        <span className="ms-url-tag">{t("模型")}</span>
                        <span className="mono">{preview.modelsUrl}</span>
                      </div>
                      {preview.warningKind && preview.fixUrl ? (
                        <div className="ms-url-warn">
                          <span>{protocolWarningText(preview.warningKind).text}</span>
                          <button type="button" className="ms-fix-btn" onClick={() => setBaseUrl(preview.fixUrl!)}>
                            {protocolWarningText(preview.warningKind).action}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </>
            )}

            <Disclosure
              className="ms-adv-disclosure"
              label={t("高级选项与管理")}
              count={provider.kind === "custom" && headers.length ? t("{n} 个请求头", { n: headers.length }) : provider.id}
              open={advOpen}
              onToggle={() => setAdvOpen(!advOpen)}
            >
              <div className="ms-adv-body">
                <div className="ms-adv-id">
                  <span className="lbl sub">{t("服务商标识")}</span>
                  <code className="mono">{provider.id}</code>
                </div>

                {provider.kind === "custom" ? (
                  <>
                    <div className="srow">
                      <div className="ms-adv-subhead">
                        <span className="lbl sub">{t("自定义 HTTP Headers（选填）")}</span>
                        <button
                          type="button"
                          className="more"
                          disabled={busy}
                          onClick={() => setHeaders([...headers, { k: "", v: "" }])}
                        >
                          {t("+ 添加请求头")}
                        </button>
                      </div>
                      {headers.length ? (
                        <div className="ms-headers-list">
                          {headers.map((row, idx) => (
                            <div className="ms-header-row" key={idx}>
                              <div className="field">
                                <input
                                  value={row.k}
                                  placeholder="X-Custom-Header"
                                  disabled={busy}
                                  onChange={(e) => setHeaders(headers.map((item, i) => (i === idx ? { ...item, k: e.target.value } : item)))}
                                />
                              </div>
                              <div className="field">
                                <input
                                  value={row.v}
                                  placeholder={t("值")}
                                  disabled={busy}
                                  onChange={(e) => setHeaders(headers.map((item, i) => (i === idx ? { ...item, v: e.target.value } : item)))}
                                />
                              </div>
                              <button
                                type="button"
                                className="rremove"
                                aria-label={t("删除")}
                                disabled={busy}
                                onClick={() => setHeaders(headers.filter((_, i) => i !== idx))}
                              >
                                <Icon name="close" size={13} />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="note">{t("如 OpenRouter 的 HTTP-Referer / X-Title 或 Cloudflare Access 鉴权头。")}</div>
                      )}
                    </div>

                    {api === "openai-completions" ? (
                      <div className="ms-grid-2">
                        <div className="srow">
                          <div className="lbl sub">{t("Max Tokens 字段名")}</div>
                          <Select
                            value={maxTokensField}
                            disabled={busy}
                            aria-label={t("Max Tokens 字段名")}
                            onChange={setMaxTokensField}
                            options={[
                              { value: "", label: t("自动（默认）") },
                              { value: "max_completion_tokens", label: "max_completion_tokens" },
                              { value: "max_tokens", label: "max_tokens" },
                            ]}
                          />
                        </div>
                        <div className="srow">
                          <div className="lbl sub">{t("推理字段格式")}</div>
                          <Select
                            value={thinkingFormat}
                            disabled={busy}
                            aria-label={t("推理字段格式")}
                            onChange={setThinkingFormat}
                            options={[
                              { value: "", label: t("自动（默认）") },
                              { value: "openai", label: "OpenAI (reasoning_effort)" },
                              { value: "deepseek", label: "DeepSeek" },
                              { value: "qwen", label: "Qwen" },
                              { value: "zai", label: "Z.AI / GLM" },
                              { value: "openrouter", label: "OpenRouter" },
                            ]}
                          />
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : null}

                <div className="ms-danger-zone">
                  {confirmDelete ? (
                    <div className="ms-danger-confirm">
                      <div className="note">
                        {t("删除「{name}」后，该服务商的模型将不可用。{affected}", {
                          name: displayName,
                          affected: affectedRoles.length
                            ? t("受影响的默认模型：{roles}。", { roles: affectedRoles.map((r) => (r === "conversation" ? t("对话") : t("任务执行"))).join(t("、")) })
                            : t("当前默认模型不受影响。"),
                        })}
                      </div>
                      <div className="ctl" style={{ gap: 8 }}>
                        <button type="button" className="hob-btn" disabled={busy} onClick={() => setConfirmDelete(false)}>{t("取消")}</button>
                        <button type="button" className="hob-btn hob-btn-danger" disabled={busy} onClick={() => void handleDelete()}>{t("确认删除")}</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" className="hob-btn ms-btn-ghost-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
                      <Icon name="trash" size={14} />
                      {t("删除此服务商")}
                    </button>
                  )}
                </div>
              </div>
            </Disclosure>

            {dirty ? (
              <div className="sfoot">
                <span className="note">{t("有未保存的连接修改")}</span>
                <span className="sp" />
                <button
                  type="button"
                  className="hob-btn"
                  disabled={busy}
                  onClick={() => {
                    setName(provider.kind === "custom" ? provider.name : builtinName);
                    setApi(provider.kind === "custom" ? provider.api : "openai-completions");
                    setBaseUrl(provider.kind === "custom" ? provider.baseUrl : (provider.baseUrl ?? ""));
                    setKey("");
                    setHeaders(provider.kind === "custom" ? headersFromExtra(provider.extra) : []);
                    const compat = provider.kind === "custom" ? (provider.extra?.compat as Record<string, unknown> | undefined) : undefined;
                    setMaxTokensField(typeof compat?.maxTokensField === "string" ? compat.maxTokensField : "");
                    setThinkingFormat(typeof compat?.thinkingFormat === "string" ? compat.thinkingFormat : "");
                  }}
                >
                  {t("还原")}
                </button>
                <button type="button" className="hob-btn hob-btn-primary" disabled={busy} onClick={() => void handleSave()}>
                  {busy ? t("保存中…") : t("保存修改")}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
