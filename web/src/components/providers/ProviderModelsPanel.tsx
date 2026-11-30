// 右栏下半：模型管理区（搜索、过滤胶囊、按家族折叠分组、一键同步弹窗、快捷手动添加、单行紧凑条目 + 齿轮弹窗 + 启用开关）。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { t } from "../../../../shared/i18n.ts";
import { inferModelFamily, inferModelMeta } from "../../../../shared/model-infer.ts";
import { contextText, guessModelScores } from "../../../../shared/model-note.ts";
import type {
  ModelInfo,
  ModelThinkingView,
  ProviderModelSetting,
  ProviderView,
  ProvidersView,
  RosterEntry,
  SettingsFile,
} from "../../../../shared/types.ts";
import { BrandIcon, modelBrand } from "../../brand-icons.tsx";
import { Icon } from "../../icons.tsx";
import { saveProvider, saveSettings, useApp } from "../../store.ts";
import { Empty } from "../Empty.tsx";
import { ModelConfigDialog } from "./ModelConfigDialog.tsx";
import { SyncModelsDialog } from "./SyncModelsDialog.tsx";
import { providerApiShortLabel } from "./protocol-presets.ts";

type FilterKind = "all" | "enabled" | "reasoning" | "image";

export function ProviderModelsPanel({
  view,
  provider,
  availableModels,
  onView,
  onThinkingSaved,
  renderUseEditor,
}: {
  view: ProvidersView;
  provider: ProviderView;
  availableModels: ModelInfo[];
  onView: (next: ProvidersView) => void;
  onThinkingSaved: (providerId: string, thinking: ModelThinkingView, settings: SettingsFile) => void;
  renderUseEditor?: (entry: RosterEntry, info?: ModelInfo) => ReactNode;
}) {
  const app = useApp();
  const modelSettings = app.settings.settings.models;
  const builtinName = view.builtin.find((b) => b.id === provider.id)?.name ?? provider.id;
  const providerName = provider.kind === "builtin" ? builtinName : provider.name;

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [showSync, setShowSync] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [manualText, setManualText] = useState("");
  const [configModelId, setConfigModelId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setQuery("");
    setFilter("all");
    setCollapsed(new Set());
    setShowSync(false);
    setShowManual(false);
    setManualText("");
    setConfigModelId(null);
    setNotice(null);
  }, [provider.id]);

  useEffect(() => {
    if (!notice?.ok) return;
    const timer = setTimeout(() => setNotice(null), 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  const rosterSet = useMemo(() => new Set(modelSettings.roster.map((e) => e.ref)), [modelSettings.roster]);
  const rosterByRef = useMemo(() => new Map(modelSettings.roster.map((e) => [e.ref, e])), [modelSettings.roster]);
  const infoByRef = useMemo(() => new Map(availableModels.map((m) => [m.ref, m])), [availableModels]);
  const thinkingList = view.models[provider.id] ?? [];
  const thinkingById = useMemo(() => new Map(thinkingList.map((m) => [m.id, m])), [thinkingList]);

  const rawModels: (ProviderModelSetting | ModelThinkingView)[] = provider.kind === "custom"
    ? provider.models
    : thinkingList;

  const rolesOf = (ref: string): string[] =>
    [
      modelSettings.conversation.ref === ref ? t("对话") : null,
      modelSettings.work.ref === ref ? t("任务执行") : null,
      modelSettings.suggest?.ref === ref ? t("推荐提问") : null,
    ].filter((r): r is string => r !== null);

  const enabledCount = useMemo(
    () => rawModels.filter((m) => rosterSet.has(`${provider.id}/${m.id}`)).length,
    [rawModels, rosterSet, provider.id],
  );

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rawModels.filter((m) => {
      const ref = `${provider.id}/${m.id}`;
      if (filter === "enabled" && !rosterSet.has(ref)) return false;
      if (filter === "reasoning" && !m.reasoning) return false;
      if (filter === "image" && !m.input?.includes("image")) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || (m.name?.toLowerCase().includes(q) ?? false);
    });
  }, [rawModels, provider.id, filter, rosterSet, query]);

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; order: number; items: (ProviderModelSetting | ModelThinkingView)[] }>();
    for (const m of filteredModels) {
      const fam = inferModelFamily(m.id, m.name);
      let g = map.get(fam.key);
      if (!g) {
        g = { ...fam, items: [] };
        map.set(fam.key, g);
      }
      g.items.push(m);
    }
    return [...map.values()].sort((a, b) => a.order - b.order);
  }, [filteredModels]);

  const useGrouping = groups.length > 1 && rawModels.length > 6;

  const persistCustomModels = async (nextModels: ProviderModelSetting[]): Promise<boolean> => {
    if (provider.kind !== "custom") return false;
    setBusy(true);
    setNotice(null);
    const { id, keyConfigured: _, ...body } = provider;
    const res = await saveProvider(id, { ...body, models: nextModels });
    setBusy(false);
    if (!res.ok) {
      setNotice({ ok: false, text: res.error });
      return false;
    }
    onView(res.view);
    setNotice({ ok: true, text: t("已保存") });
    return true;
  };

  const toggleRoster = async (model: ProviderModelSetting | ModelThinkingView) => {
    const ref = `${provider.id}/${model.id}`;
    if (rolesOf(ref).length > 0) return;
    const selected = rosterSet.has(ref);
    const nextRoster = selected
      ? modelSettings.roster.filter((entry) => entry.ref !== ref)
      : [
          ...modelSettings.roster,
          {
            ref,
            note: "",
            scores: guessModelScores({ id: model.id, name: model.name ?? model.id, reasoning: Boolean(model.reasoning) }),
            scoresConfirmed: false,
          },
        ];
    setBusy(true);
    setNotice(null);
    const ok = await saveSettings({ models: { roster: nextRoster } });
    setBusy(false);
    setNotice(ok ? { ok: true, text: selected ? t("已从可用模型移除") : t("已启用该模型") } : { ok: false, text: t("保存失败，请重试。") });
  };

  const handleBatchAdd = async (added: ProviderModelSetting[], autoEnable: boolean) => {
    if (provider.kind !== "custom" || !added.length) return;
    const existingIds = new Set(provider.models.map((m) => m.id));
    const unique = added.filter((m) => !existingIds.has(m.id));
    if (!unique.length) return;
    const ok = await persistCustomModels([...provider.models, ...unique]);
    if (!ok) throw new Error(t("保存模型列表失败"));
    if (autoEnable) {
      const additions: RosterEntry[] = unique
        .filter((m) => !rosterSet.has(`${provider.id}/${m.id}`))
        .map((m) => ({
          ref: `${provider.id}/${m.id}`,
          note: "",
          scores: guessModelScores({ id: m.id, name: m.name ?? m.id, reasoning: Boolean(m.reasoning) }),
          scoresConfirmed: false,
        }));
      if (additions.length) {
        await saveSettings({ models: { roster: [...modelSettings.roster, ...additions] } });
      }
    }
    setNotice({ ok: true, text: t("已添加 {n} 个模型", { n: unique.length }) });
  };

  const handleManualSubmit = async () => {
    if (provider.kind !== "custom" || busy) return;
    const ids = manualText
      .split(/[\n,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!ids.length) return;
    const existingIds = new Set(provider.models.map((m) => m.id));
    const added: ProviderModelSetting[] = [];
    for (const id of ids) {
      if (existingIds.has(id) || added.some((a) => a.id === id)) continue;
      const meta = inferModelMeta(id);
      added.push({
        id,
        input: meta.input,
        reasoning: meta.reasoning,
        contextWindow: meta.contextWindow,
        maxTokens: meta.maxTokens,
      });
    }
    if (!added.length) {
      setNotice({ ok: false, text: t("输入的模型已存在。") });
      return;
    }
    try {
      await handleBatchAdd(added, true);
      setManualText("");
      setShowManual(false);
    } catch {
      // notice already set
    }
  };

  const configModel = configModelId ? rawModels.find((m) => m.id === configModelId) ?? null : null;
  const customHeaders = provider.kind === "custom" && provider.extra?.headers && typeof provider.extra.headers === "object"
    ? (provider.extra.headers as Record<string, string>)
    : undefined;

  const renderRow = (model: ProviderModelSetting | ModelThinkingView) => {
    const ref = `${provider.id}/${model.id}`;
    const enabled = rosterSet.has(ref);
    const roles = rolesOf(ref);
    const isDefault = roles.length > 0;
    const customApi = provider.kind === "custom" ? (model as ProviderModelSetting).api : undefined;
    const ctx = model.contextWindow ? contextText(model.contextWindow) : "";

    return (
      <div className={`ms-mrow${enabled ? " enabled" : ""}`} key={model.id}>
        <BrandIcon size={26} brand={modelBrand(model.id, model.name, provider.id, providerName)} />
        <div className="ms-mrow-main">
          <div className="ms-mrow-top">
            <span className="ms-mrow-name">{model.name || model.id}</span>
            {customApi ? (
              <span className="ms-proto-pill" title={t("单独指定协议")}>{providerApiShortLabel(customApi)}</span>
            ) : null}
            {roles.map((role) => (
              <span className="mrole" key={role}>{role}</span>
            ))}
          </div>
          {model.name && model.name !== model.id ? (
            <div className="ms-mrow-id mono">{model.id}</div>
          ) : null}
        </div>
        <span className="ms-caps-mini">
          {model.input?.includes("image") ? (
            <span title={t("支持图片输入")} aria-label={t("支持图片输入")}><Icon name="image" size={13} /></span>
          ) : null}
          {model.reasoning ? (
            <span title={t("支持推理")} aria-label={t("支持推理")}><Icon name="bulb" size={13} /></span>
          ) : null}
          {ctx ? <span className="ctx" title={t("上下文 {context}", { context: ctx })}>{ctx}</span> : null}
        </span>
        <button
          type="button"
          className="hob-icon-btn ms-mcfg-btn"
          title={t("配置模型参数与思考档")}
          aria-label={t("配置模型")}
          onClick={() => setConfigModelId(model.id)}
        >
          <Icon name="gear" size={15} />
        </button>
        {isDefault ? (
          <span className="ms-default-tag" title={t("这是默认模型。要移除，请先在「默认模型与分派」中更换。")}>{t("默认")}</span>
        ) : (
          <button
            type="button"
            className={`tog${enabled ? "" : " off"}`}
            title={enabled ? t("停用此模型") : t("加入可用模型")}
            aria-label={t("加入可用模型")}
            aria-pressed={enabled}
            disabled={busy || !thinkingById.has(model.id)}
            onClick={() => void toggleRoster(model)}
          />
        )}
      </div>
    );
  };

  return (
    <div className="ms-models-panel">
      <div className="ms-models-head">
        <div className="ms-models-title">
          <span className="lbl">{t("模型管理")}</span>
          <span className="ms-count-badge">{t("已启用 {enabled} / 共 {total}", { enabled: enabledCount, total: rawModels.length })}</span>
        </div>
        {provider.kind === "custom" ? (
          <div className="ctl" style={{ gap: 6 }}>
            <button
              type="button"
              className="hob-btn"
              disabled={busy || !provider.baseUrl.trim()}
              onClick={() => setShowSync(true)}
            >
              <Icon name="retry" size={14} />
              {t("同步模型")}
            </button>
            <button
              type="button"
              className="hob-btn"
              disabled={busy}
              onClick={() => setShowManual(!showManual)}
            >
              <Icon name="plus" size={14} />
              {t("手动添加")}
            </button>
          </div>
        ) : null}
      </div>

      {showManual && provider.kind === "custom" ? (
        <div className="ms-manual-bar">
          <div className="field" style={{ flex: 1 }}>
            <input
              value={manualText}
              placeholder={t("输入模型 ID（多个用逗号隔开），如 gpt-5, claude-sonnet-4-5")}
              disabled={busy}
              onChange={(e) => setManualText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleManualSubmit();
                }
              }}
            />
          </div>
          <button type="button" className="hob-btn hob-btn-primary" disabled={busy || !manualText.trim()} onClick={() => void handleManualSubmit()}>
            {t("添加并启用")}
          </button>
        </div>
      ) : null}

      <div className="ms-models-toolbar">
        <div className="ms-search">
          <Icon name="search" size={14} className="ms-search-ic" />
          <input
            value={query}
            placeholder={t("搜索模型名称或 ID…")}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query ? (
            <button type="button" className="ms-search-clear" onClick={() => setQuery("")} aria-label={t("清除搜索")}>
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </div>
        <div className="ms-filter-pills">
          <button type="button" className={`ms-pill${filter === "all" ? " on" : ""}`} onClick={() => setFilter("all")}>
            {t("全部")}
          </button>
          <button type="button" className={`ms-pill${filter === "enabled" ? " on" : ""}`} onClick={() => setFilter("enabled")}>
            {t("已启用 ({n})", { n: enabledCount })}
          </button>
          <button type="button" className={`ms-pill${filter === "reasoning" ? " on" : ""}`} onClick={() => setFilter("reasoning")}>
            {t("推理")}
          </button>
          <button type="button" className={`ms-pill${filter === "image" ? " on" : ""}`} onClick={() => setFilter("image")}>
            {t("看图")}
          </button>
        </div>
      </div>

      {notice ? (
        <div className={notice.ok ? "okline" : "badline"} role="status" style={{ marginBottom: 8 }}>
          {notice.text}
        </div>
      ) : null}

      {!rawModels.length ? (
        <div className="group-card">
          <Empty>
            {provider.kind === "custom"
              ? t("尚未添加模型。点击右上角「同步模型」从接口拉取，或「手动添加」模型 ID。")
              : t("该内置服务商暂无模型目录，请先填写并保存 API Key。")}
          </Empty>
        </div>
      ) : !filteredModels.length ? (
        <div className="group-card">
          <Empty>{t("没有符合当前筛选条件的模型。")}</Empty>
        </div>
      ) : useGrouping ? (
        <div className="ms-families">
          {groups.map((group) => {
            const isCollapsed = !query.trim() && collapsed.has(group.key);
            const groupEnabled = group.items.filter((m) => rosterSet.has(`${provider.id}/${m.id}`)).length;
            return (
              <div className="ms-family" key={group.key}>
                <div className="ms-family-head">
                  <button
                    type="button"
                    className="ms-family-toggle"
                    onClick={() => setCollapsed((cur) => {
                      const next = new Set(cur);
                      if (next.has(group.key)) next.delete(group.key);
                      else next.add(group.key);
                      return next;
                    })}
                  >
                    <Icon name={isCollapsed ? "chev" : "down"} size={13} />
                    <span className="ms-family-name">{group.label}</span>
                    <span className="ms-family-count">
                      {groupEnabled ? `${groupEnabled} / ${group.items.length}` : group.items.length}
                    </span>
                  </button>
                </div>
                {!isCollapsed ? (
                  <div className="ms-family-list">{group.items.map(renderRow)}</div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="group-card ms-flat-list">{filteredModels.map(renderRow)}</div>
      )}

      <div className="note" style={{ marginTop: 8 }}>
        {t("打开右侧开关即可在对话框与助手中选用；点击齿轮图标可微调能力、单模型协议覆盖与思考档。")}
      </div>

      {showSync && provider.kind === "custom" ? (
        <SyncModelsDialog
          providerId={provider.id}
          providerName={providerName}
          api={provider.api}
          baseUrl={provider.baseUrl}
          headers={customHeaders}
          existingIds={new Set(provider.models.map((m) => m.id))}
          onClose={() => setShowSync(false)}
          onCommit={handleBatchAdd}
        />
      ) : null}

      {configModel ? (
        <ModelConfigDialog
          providerId={provider.id}
          providerName={providerName}
          providerKind={provider.kind}
          providerApi={provider.kind === "custom" ? provider.api : undefined}
          model={configModel}
          thinkingInfo={thinkingById.get(configModel.id)}
          rosterEntry={rosterByRef.get(`${provider.id}/${configModel.id}`)}
          modelInfo={infoByRef.get(`${provider.id}/${configModel.id}`)}
          defaultRoles={rolesOf(`${provider.id}/${configModel.id}`)}
          onClose={() => setConfigModelId(null)}
          onSaveModel={provider.kind === "custom"
            ? async (patch) => persistCustomModels(provider.models.map((m) => (m.id === configModel.id ? { ...m, ...patch } : m)))
            : undefined}
          onRemoveModel={provider.kind === "custom"
            ? async () => persistCustomModels(provider.models.filter((m) => m.id !== configModel.id))
            : undefined}
          onThinkingSaved={(thinking, settings) => onThinkingSaved(provider.id, thinking, settings)}
          renderUseEditor={renderUseEditor}
        />
      ) : null}
    </div>
  );
}
