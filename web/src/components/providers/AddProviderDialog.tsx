// 添加服务商统一弹窗：Tab 1 官方内置（精选置顶 + 搜索 + 可选自定义地址）；Tab 2 自定义/中转（预设模板 + 4 协议 + 实时 URL 预览 + 直接同步/填写模型）。
import { useMemo, useState, type FormEvent } from "react";
import { t } from "../../../../shared/i18n.ts";
import { inferModelMeta, protocolPreview } from "../../../../shared/model-infer.ts";
import { guessModelScores } from "../../../../shared/model-note.ts";
import type {
  ProviderApi,
  ProviderModelSetting,
  ProvidersView,
  RosterEntry,
} from "../../../../shared/types.ts";
import { BrandIcon, providerBrand } from "../../brand-icons.tsx";
import { Icon } from "../../icons.tsx";
import { discoverModels, saveProvider, saveSettings, testProviderConnection, useApp } from "../../store.ts";
import { DialogShell } from "../DialogShell.tsx";
import { Empty } from "../Empty.tsx";
import { Seg } from "../SettingsParts.tsx";
import {
  POPULAR_BUILTIN_ORDER,
  customPresets,
  protocolList,
  protocolWarningText,
  slugOf,
} from "./protocol-presets.ts";

export function AddProviderDialog({
  view,
  onClose,
  onAdded,
}: {
  view: ProvidersView;
  onClose: () => void;
  onAdded: (next: ProvidersView, newId: string, verified?: boolean) => void;
}) {
  const app = useApp();
  const [tab, setTab] = useState<"custom" | "builtin">("custom");

  // Builtin state
  const [builtinQuery, setBuiltinQuery] = useState("");
  const [showAllBuiltin, setShowAllBuiltin] = useState(false);
  const [pickedBuiltin, setPickedBuiltin] = useState<{ id: string; name: string } | null>(null);
  const [builtinKey, setBuiltinKey] = useState("");
  const [builtinBaseUrl, setBuiltinBaseUrl] = useState("");
  const [showBuiltinKey, setShowBuiltinKey] = useState(false);

  // Custom state
  const [name, setName] = useState("");
  const [customId, setCustomId] = useState("");
  const [showSlug, setShowSlug] = useState(false);
  const [api, setApi] = useState<ProviderApi>("openai-completions");
  const [baseUrl, setBaseUrl] = useState("");
  const [customKey, setCustomKey] = useState("");
  const [showCustomKey, setShowCustomKey] = useState(false);
  const [manualModelsText, setManualModelsText] = useState("");
  const [discovered, setDiscovered] = useState<{ id: string; name?: string }[]>([]);
  const [pickedModels, setPickedModels] = useState<Set<string>>(new Set());
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [autoEnable, setAutoEnable] = useState(true);

  const [busy, setBusy] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testOk, setTestOk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const configuredIds = useMemo(() => new Set(view.providers.map((p) => p.id)), [view.providers]);

  const sortedBuiltin = useMemo(() => {
    const q = builtinQuery.trim().toLowerCase();
    const orderMap = new Map(POPULAR_BUILTIN_ORDER.map((id, idx) => [id, idx]));
    const list = view.builtin
      .filter((item) => !configuredIds.has(item.id))
      .filter((item) => !q || item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q))
      .sort((a, b) => {
        const oa = orderMap.get(a.id) ?? 999;
        const ob = orderMap.get(b.id) ?? 999;
        return oa !== ob ? oa - ob : a.name.localeCompare(b.name);
      });
    return list;
  }, [view.builtin, configuredIds, builtinQuery]);

  const visibleBuiltin = builtinQuery.trim() || showAllBuiltin ? sortedBuiltin : sortedBuiltin.slice(0, 12);

  const preview = useMemo(() => protocolPreview(api, baseUrl), [api, baseUrl]);
  const protocols = protocolList();
  const presets = customPresets();

  const applyPreset = (preset: ReturnType<typeof customPresets>[number]) => {
    setApi(preset.api);
    setBaseUrl(preset.baseUrl);
    if (preset.name && !name.trim()) setName(preset.name);
    setError(null);
    setTestOk(null);
  };

  const runDiscover = async () => {
    if (discovering || !baseUrl.trim()) return;
    setDiscovering(true);
    setError(null);
    setTestOk(null);
    const res = await discoverModels({ api, baseUrl: baseUrl.trim(), ...(customKey.trim() ? { apiKey: customKey.trim() } : {}) });
    setDiscovering(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDiscovered(res.models);
    // 默认预选前 6 个常用模型（不超过 6 个免得一次全塞）
    setPickedModels(new Set(res.models.slice(0, Math.min(6, res.models.length)).map((m) => m.id)));
    setTestOk(t("已获取 {n} 个模型", { n: res.models.length }));
  };

  const runTest = async () => {
    if (testing) return;
    setTesting(true);
    setError(null);
    setTestOk(null);
    const started = performance.now();
    const err = tab === "builtin" && pickedBuiltin
      ? await testProviderConnection({
          kind: "builtin",
          id: pickedBuiltin.id,
          ...(builtinBaseUrl.trim() ? { baseUrl: builtinBaseUrl.trim() } : {}),
          ...(builtinKey.trim() ? { apiKey: builtinKey.trim() } : {}),
        })
      : await testProviderConnection({
          kind: "custom",
          api,
          baseUrl: baseUrl.trim(),
          ...(customKey.trim() ? { apiKey: customKey.trim() } : {}),
        });
    setTesting(false);
    if (err) {
      setError(err);
      return;
    }
    const ms = Math.max(1, Math.round(performance.now() - started));
    setTestOk(t("连接成功 · {ms}ms", { ms }));
  };

  const buildCustomModels = (): ProviderModelSetting[] => {
    const out: ProviderModelSetting[] = [];
    const seen = new Set<string>();
    for (const item of discovered) {
      if (!pickedModels.has(item.id) || seen.has(item.id)) continue;
      seen.add(item.id);
      const meta = inferModelMeta(item.id, item.name);
      out.push({
        id: item.id,
        ...(item.name && item.name !== item.id ? { name: item.name } : {}),
        input: meta.input,
        reasoning: meta.reasoning,
        contextWindow: meta.contextWindow,
        maxTokens: meta.maxTokens,
      });
    }
    const manualIds = manualModelsText
      .split(/[\n,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const id of manualIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const meta = inferModelMeta(id);
      out.push({
        id,
        input: meta.input,
        reasoning: meta.reasoning,
        contextWindow: meta.contextWindow,
        maxTokens: meta.maxTokens,
      });
    }
    return out;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);

    if (tab === "builtin") {
      if (!pickedBuiltin) {
        setError(t("请先选择一个官方内置服务商。"));
        return;
      }
      setBusy(true);
      const res = await saveProvider(pickedBuiltin.id, {
        kind: "builtin",
        ...(builtinKey.trim() ? { key: builtinKey.trim() } : {}),
        ...(builtinBaseUrl.trim() ? { baseUrl: builtinBaseUrl.trim() } : {}),
      });
      setBusy(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onAdded(res.view, pickedBuiltin.id, Boolean(testOk));
      onClose();
      return;
    }

    const cleanName = name.trim();
    const id = customId.trim() || slugOf(cleanName);
    if (!cleanName) {
      setError(t("请填写服务商名称，如「我的中转」。"));
      return;
    }
    if (!id) {
      setError(t("请展开「自定义标识」填写英文标识（小写字母、数字、短横线），例如 my-proxy。"));
      setShowSlug(true);
      return;
    }
    if (configuredIds.has(id)) {
      setError(t("该服务商标识已存在，请更换标识。"));
      setShowSlug(true);
      return;
    }
    if (!baseUrl.trim()) {
      setError(t("请填写服务地址。"));
      return;
    }
    const models = buildCustomModels();
    if (!models.length) {
      setError(t("请先点击「拉取模型」勾选模型，或在下方填写至少一个模型 ID。"));
      return;
    }

    setBusy(true);
    const res = await saveProvider(id, {
      kind: "custom",
      name: cleanName,
      api,
      baseUrl: baseUrl.trim(),
      models,
      ...(customKey.trim() ? { key: customKey.trim() } : {}),
    });
    if (!res.ok) {
      setBusy(false);
      setError(res.error);
      return;
    }

    if (autoEnable && models.length) {
      const currentRoster = app.settings.settings.models.roster;
      const existingRefs = new Set(currentRoster.map((e) => e.ref));
      const additions: RosterEntry[] = models
        .filter((m) => !existingRefs.has(`${id}/${m.id}`))
        .map((m) => ({
          ref: `${id}/${m.id}`,
          note: "",
          scores: guessModelScores({ id: m.id, name: m.name ?? m.id, reasoning: Boolean(m.reasoning) }),
          scoresConfirmed: false,
        }));
      if (additions.length) {
        await saveSettings({ models: { roster: [...currentRoster, ...additions] } });
      }
    }

    setBusy(false);
    onAdded(res.view, id, Boolean(testOk));
    onClose();
  };

  const filteredDiscovered = useMemo(() => {
    const q = discoverQuery.trim().toLowerCase();
    return q
      ? discovered.filter((m) => m.id.toLowerCase().includes(q) || (m.name?.toLowerCase().includes(q) ?? false))
      : discovered;
  }, [discovered, discoverQuery]);

  const customModelsCount = buildCustomModels().length;

  return (
    <DialogShell
      label={t("添加服务商")}
      title={t("添加模型服务商")}
      className="ms-dialog ms-dialog-wide"
      dismissible={!busy}
      onClose={onClose}
      onSubmit={(e) => void handleSubmit(e)}
      actions={
        <>
          {tab === "custom" ? (
            <label className="ms-check-inline">
              <input type="checkbox" checked={autoEnable} disabled={busy} onChange={(e) => setAutoEnable(e.target.checked)} />
              <span>{t("添加后立即启用所选模型")}</span>
            </label>
          ) : null}
          <span className="sp" />
          <button type="button" className="hob-btn" disabled={busy} onClick={onClose}>{t("取消")}</button>
          <button
            type="submit"
            className="hob-btn hob-btn-primary"
            disabled={busy || (tab === "builtin" && !pickedBuiltin)}
          >
            {busy ? t("正在保存…") : tab === "custom" && customModelsCount ? t("保存（含 {n} 个模型）", { n: customModelsCount }) : t("添加服务商")}
          </button>
        </>
      }
    >
      <div className="ms-add-seg">
        <Seg
          value={tab}
          disabled={busy}
          onChange={(next) => { setTab(next); setError(null); setTestOk(null); }}
          items={[
            { key: "custom", label: t("自定义 / 中转接口") },
            { key: "builtin", label: t("官方内置服务商") },
          ]}
        />
      </div>

      <div className="ms-add-body">
        {tab === "builtin" ? (
          pickedBuiltin ? (
            <div className="ms-add-form">
              <button type="button" className="subback" style={{ marginBottom: 8 }} onClick={() => { setPickedBuiltin(null); setError(null); setTestOk(null); }}>
                <Icon name="left" size={14} />
                {t("重新选择内置服务商")}
              </button>
              <div className="ms-picked-banner">
                <BrandIcon size={34} brand={providerBrand(pickedBuiltin.id, pickedBuiltin.name)} />
                <div>
                  <div className="rname">{pickedBuiltin.name}</div>
                  <div className="rprov">{t("官方内置目录 · 自动带完整模型参数与定价")}</div>
                </div>
              </div>
              <div className="srow">
                <div className="lbl sub">API Key</div>
                <div className="field ms-secret-field">
                  <input
                    type={showBuiltinKey ? "text" : "password"}
                    value={builtinKey}
                    placeholder="sk-…"
                    disabled={busy}
                    onChange={(e) => setBuiltinKey(e.target.value)}
                  />
                  <button type="button" className="ms-eye-btn" onClick={() => setShowBuiltinKey(!showBuiltinKey)} aria-label={showBuiltinKey ? t("隐藏") : t("显示")}>
                    <Icon name={showBuiltinKey ? "eyeoff" : "eye"} size={15} />
                  </button>
                </div>
              </div>
              <div className="srow">
                <div className="lbl sub">{t("自定义代理 / 中转地址（选填）")}</div>
                <div className="field">
                  <input
                    value={builtinBaseUrl}
                    placeholder={t("留空则直连官方默认地址")}
                    disabled={busy}
                    onChange={(e) => setBuiltinBaseUrl(e.target.value)}
                  />
                </div>
                <div className="note">{t("使用中转站但想复用官方模型目录时，可直接填写中转地址。")}</div>
              </div>
              <div className="ctl" style={{ gap: 8 }}>
                <button type="button" className="hob-btn" disabled={busy || testing || !builtinKey.trim()} onClick={() => void runTest()}>
                  {testing ? t("检测中…") : t("测试连接")}
                </button>
                {testOk ? <span className="okline">{testOk}</span> : null}
              </div>
            </div>
          ) : (
            <div className="ms-builtin-picker">
              <div className="ms-search">
                <Icon name="search" size={14} className="ms-search-ic" />
                <input
                  value={builtinQuery}
                  placeholder={t("搜索内置服务商，如 OpenAI、DeepSeek、Anthropic…")}
                  onChange={(e) => setBuiltinQuery(e.target.value)}
                />
                {builtinQuery ? (
                  <button type="button" className="ms-search-clear" onClick={() => setBuiltinQuery("")}>
                    <Icon name="close" size={12} />
                  </button>
                ) : null}
              </div>
              {visibleBuiltin.length ? (
                <>
                  <div className="ms-builtin-grid">
                    {visibleBuiltin.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        className="ms-builtin-card"
                        onClick={() => setPickedBuiltin(item)}
                      >
                        <BrandIcon size={30} brand={providerBrand(item.id, item.name)} />
                        <div className="ms-builtin-card-info">
                          <span className="ms-builtin-card-name">{item.name}</span>
                          <span className="ms-builtin-card-id mono">{item.id}</span>
                        </div>
                        <Icon name="chev" size={14} className="rgo" />
                      </button>
                    ))}
                  </div>
                  {!builtinQuery.trim() && sortedBuiltin.length > 12 ? (
                    <button type="button" className="more" style={{ alignSelf: "center", marginTop: 8 }} onClick={() => setShowAllBuiltin(!showAllBuiltin)}>
                      {showAllBuiltin ? t("收起其余服务商") : t("查看全部 {n} 个内置服务商", { n: sortedBuiltin.length })}
                    </button>
                  ) : null}
                </>
              ) : (
                <Empty>{t("没有匹配的内置服务商。")}</Empty>
              )}
            </div>
          )
        ) : (
          <div className="ms-add-form">
            <div className="ms-presets-bar">
              <span className="ms-presets-lbl">{t("快捷预设：")}</span>
              <div className="ms-quick-chips">
                {presets.map((p) => (
                  <button type="button" key={p.id} className="ms-chip" disabled={busy} onClick={() => applyPreset(p)}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="srow">
              <div className="lbl sub">{t("接口协议")}</div>
              <div className="ms-proto-grid">
                {protocols.map((p) => (
                  <button
                    type="button"
                    key={p.key}
                    className={`ms-proto-card${api === p.key ? " sel" : ""}`}
                    disabled={busy}
                    onClick={() => { setApi(p.key); setTestOk(null); }}
                  >
                    <span className="ms-proto-title">{p.shortLabel}</span>
                    <span className="ms-proto-desc">{p.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="ms-grid-2">
              <div className="srow">
                <div className="lbl sub">
                  {t("名称")}
                  <button type="button" className="ms-inline-link" onClick={() => setShowSlug(!showSlug)}>
                    {showSlug ? t("隐藏标识") : t("自定义标识")}
                  </button>
                </div>
                <div className="field">
                  <input value={name} placeholder={t("如「我的中转」")} disabled={busy} onChange={(e) => setName(e.target.value)} />
                </div>
              </div>
              <div className="srow">
                <div className="lbl sub">API Key</div>
                <div className="field ms-secret-field">
                  <input
                    type={showCustomKey ? "text" : "password"}
                    value={customKey}
                    placeholder="sk-…"
                    disabled={busy}
                    onChange={(e) => setCustomKey(e.target.value)}
                  />
                  <button type="button" className="ms-eye-btn" onClick={() => setShowCustomKey(!showCustomKey)} aria-label={showCustomKey ? t("隐藏") : t("显示")}>
                    <Icon name={showCustomKey ? "eyeoff" : "eye"} size={15} />
                  </button>
                </div>
              </div>
            </div>

            {showSlug ? (
              <div className="srow">
                <div className="lbl sub">{t("服务商标识（模型引用前缀，如 my-proxy/gpt-5）")}</div>
                <div className="field">
                  <input value={customId} placeholder={slugOf(name) || "my-proxy"} disabled={busy} onChange={(e) => setCustomId(e.target.value)} />
                </div>
              </div>
            ) : null}

            <div className="srow">
              <div className="lbl sub">{t("服务地址 (Base URL)")}</div>
              <div className="field">
                <input
                  value={baseUrl}
                  placeholder={protocols.find((p) => p.key === api)?.placeholderUrl ?? "https://api.example.com/v1"}
                  disabled={busy}
                  onChange={(e) => { setBaseUrl(e.target.value); setTestOk(null); }}
                />
              </div>
              {preview ? (
                <div className="ms-url-preview">
                  <div className="ms-url-line">
                    <span className="ms-url-tag">{t("请求")}</span>
                    <span className="mono">{preview.chatUrl}</span>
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

            <div className="srow">
              <div className="ms-add-models-head">
                <div className="lbl sub">{t("初始模型（拉取或手动输入）")}</div>
                <div className="ctl" style={{ gap: 6 }}>
                  <button type="button" className="hob-btn" disabled={busy || testing || !baseUrl.trim()} onClick={() => void runTest()}>
                    {testing ? t("检测中…") : t("测试连接")}
                  </button>
                  <button type="button" className="hob-btn" disabled={busy || discovering || !baseUrl.trim()} onClick={() => void runDiscover()}>
                    {discovering ? t("拉取中…") : t("拉取模型列表")}
                  </button>
                </div>
              </div>
              {testOk ? <div className="okline">{testOk}</div> : null}

              {discovered.length ? (
                <div className="ms-add-discover-box">
                  <div className="ms-search compact">
                    <Icon name="search" size={13} className="ms-search-ic" />
                    <input value={discoverQuery} placeholder={t("筛选已拉取的 {n} 个模型…", { n: discovered.length })} onChange={(e) => setDiscoverQuery(e.target.value)} />
                    <span className="ms-family-count">{t("已选 {n}", { n: pickedModels.size })}</span>
                  </div>
                  <div className="ms-add-discover-list">
                    {filteredDiscovered.slice(0, 60).map((item) => {
                      const on = pickedModels.has(item.id);
                      return (
                        <label key={item.id} className={`ms-sync-row compact${on ? " picked" : ""}`}>
                          <input
                            type="checkbox"
                            className="rcheck"
                            checked={on}
                            onChange={() => setPickedModels((cur) => {
                              const next = new Set(cur);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            })}
                          />
                          <span className="ms-sync-name">{item.name || item.id}</span>
                          {item.name && item.name !== item.id ? <span className="ms-sync-id mono">{item.id}</span> : null}
                        </label>
                      );
                    })}
                    {filteredDiscovered.length > 60 ? (
                      <div className="note" style={{ padding: "6px 10px" }}>{t("仅展示前 60 条，可输入关键词精确筛选，保存后也能随时继续同步。")}</div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="field">
                <input
                  value={manualModelsText}
                  placeholder={t("或手动填写模型 ID，多个用逗号隔开，如 claude-sonnet-4-5, gpt-5")}
                  disabled={busy}
                  onChange={(e) => setManualModelsText(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}
        {error ? <div className="badline" role="status" style={{ marginTop: 8 }}>{error}</div> : null}
      </div>
    </DialogShell>
  );
}
