// 同步远程模型弹窗：拉取 /models，按模型家族分组，支持搜索、批量勾选、自动推断能力并可选一键启用。
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { t } from "../../../../shared/i18n.ts";
import { inferModelFamily, inferModelMeta } from "../../../../shared/model-infer.ts";
import { contextText } from "../../../../shared/model-note.ts";
import type { ProviderApi, ProviderModelSetting } from "../../../../shared/types.ts";
import { BrandIcon, modelBrand } from "../../brand-icons.tsx";
import { Icon } from "../../icons.tsx";
import { discoverModels } from "../../store.ts";
import { DialogShell } from "../DialogShell.tsx";
import { Empty } from "../Empty.tsx";

export function SyncModelsDialog({
  providerId,
  providerName,
  api,
  baseUrl,
  apiKey,
  headers,
  existingIds,
  onClose,
  onCommit,
}: {
  providerId: string;
  providerName: string;
  api: ProviderApi;
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  existingIds: Set<string>;
  onClose: () => void;
  onCommit: (models: ProviderModelSetting[], autoEnable: boolean) => Promise<void>;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<{ id: string; name?: string }[]>([]);
  const [query, setQuery] = useState("");
  const [onlyNew, setOnlyNew] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [autoEnable, setAutoEnable] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const fetchList = async () => {
    setLoading(true);
    setError(null);
    const result = await discoverModels({
      api,
      baseUrl: baseUrl.trim(),
      ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(providerId ? { id: providerId } : {}),
      ...(headers && Object.keys(headers).length ? { headers } : {}),
    });
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      setFound([]);
      return;
    }
    setFound(result.models);
  };

  useEffect(() => {
    void fetchList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return found.filter((item) => {
      if (onlyNew && existingIds.has(item.id)) return false;
      if (!q) return true;
      return item.id.toLowerCase().includes(q) || (item.name?.toLowerCase().includes(q) ?? false);
    });
  }, [found, existingIds, onlyNew, query]);

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; order: number; items: { id: string; name?: string }[] }>();
    for (const item of filtered) {
      const fam = inferModelFamily(item.id, item.name);
      let g = map.get(fam.key);
      if (!g) {
        g = { ...fam, items: [] };
        map.set(fam.key, g);
      }
      g.items.push(item);
    }
    return [...map.values()].sort((a, b) => a.order - b.order);
  }, [filtered]);

  const toggleOne = (id: string) => {
    if (existingIds.has(id)) return;
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroup = (items: { id: string }[]) => {
    const addable = items.map((i) => i.id).filter((id) => !existingIds.has(id));
    if (!addable.length) return;
    const allPicked = addable.every((id) => selected.has(id));
    setSelected((cur) => {
      const next = new Set(cur);
      for (const id of addable) {
        if (allPicked) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const toggleCollapse = (key: string) => {
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !selected.size) return;
    setSaving(true);
    setError(null);
    const models: ProviderModelSetting[] = found
      .filter((item) => selected.has(item.id) && !existingIds.has(item.id))
      .map((item) => {
        const inferred = inferModelMeta(item.id, item.name);
        return {
          id: item.id,
          ...(item.name && item.name !== item.id ? { name: item.name } : {}),
          input: inferred.input,
          reasoning: inferred.reasoning,
          contextWindow: inferred.contextWindow,
          maxTokens: inferred.maxTokens,
        };
      });
    try {
      await onCommit(models, autoEnable);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const newCount = found.filter((m) => !existingIds.has(m.id)).length;

  return (
    <DialogShell
      label={t("同步模型列表")}
      title={t("从 {name} 同步模型", { name: providerName })}
      className="ms-dialog ms-dialog-wide"
      dismissible={!saving}
      onClose={onClose}
      onSubmit={(e) => void handleSubmit(e)}
      actions={
        <>
          <label className="ms-check-inline">
            <input type="checkbox" checked={autoEnable} disabled={saving} onChange={(e) => setAutoEnable(e.target.checked)} />
            <span>{t("添加后立即启用（加入对话可用模型）")}</span>
          </label>
          <span className="sp" />
          <button type="button" className="hob-btn" disabled={saving} onClick={onClose}>{t("取消")}</button>
          <button type="submit" className="hob-btn hob-btn-primary" disabled={saving || loading || !selected.size}>
            {saving ? t("正在添加…") : selected.size ? t("添加所选 ({n})", { n: selected.size }) : t("添加所选")}
          </button>
        </>
      }
    >
      <div className="ms-sync-toolbar">
        <div className="ms-search">
          <Icon name="search" size={14} className="ms-search-ic" />
          <input
            value={query}
            placeholder={t("搜索模型 ID 或名称…")}
            onChange={(e) => setQuery(e.target.value)}
            disabled={loading}
          />
          {query ? (
            <button type="button" className="ms-search-clear" onClick={() => setQuery("")} aria-label={t("清除搜索")}>
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </div>
        <div className="ms-filter-pills">
          <button type="button" className={`ms-pill${onlyNew ? " on" : ""}`} onClick={() => setOnlyNew(true)}>
            {t("仅看新增 ({n})", { n: newCount })}
          </button>
          <button type="button" className={`ms-pill${!onlyNew ? " on" : ""}`} onClick={() => setOnlyNew(false)}>
            {t("全部 ({n})", { n: found.length })}
          </button>
        </div>
        <button type="button" className="hob-btn" disabled={loading || saving} onClick={() => void fetchList()}>
          <Icon name="retry" size={14} />
          {t("刷新")}
        </button>
      </div>

      {error ? (
        <div className="ms-sync-error">
          <span className="badline">{error}</span>
          <button type="button" className="hob-btn" onClick={() => void fetchList()}>{t("重试")}</button>
        </div>
      ) : null}

      <div className="ms-sync-body">
        {loading ? (
          <Empty>{t("正在从接口拉取模型列表…")}</Empty>
        ) : !groups.length ? (
          <Empty>
            {found.length === 0
              ? t("接口未返回任何模型，可关闭后手动填写模型 ID。")
              : onlyNew && newCount === 0
                ? t("接口上的全部模型均已添加。")
                : t("没有匹配的模型。")}
          </Empty>
        ) : (
          groups.map((group) => {
            const isCollapsed = !query.trim() && collapsed.has(group.key);
            const addable = group.items.filter((i) => !existingIds.has(i.id));
            const pickedInGroup = addable.filter((i) => selected.has(i.id)).length;
            return (
              <div className="ms-family" key={group.key}>
                <div className="ms-family-head">
                  <button type="button" className="ms-family-toggle" onClick={() => toggleCollapse(group.key)}>
                    <Icon name={isCollapsed ? "chev" : "down"} size={13} />
                    <span className="ms-family-name">{group.label}</span>
                    <span className="ms-family-count">
                      {pickedInGroup ? t("已选 {picked} / {total}", { picked: pickedInGroup, total: group.items.length }) : group.items.length}
                    </span>
                  </button>
                  {addable.length ? (
                    <button type="button" className="more" onClick={() => toggleGroup(group.items)}>
                      {pickedInGroup === addable.length ? t("取消本组") : t("全选本组")}
                    </button>
                  ) : null}
                </div>
                {!isCollapsed ? (
                  <div className="ms-family-list">
                    {group.items.map((item) => {
                      const exists = existingIds.has(item.id);
                      const checked = exists || selected.has(item.id);
                      const meta = inferModelMeta(item.id, item.name);
                      return (
                        <label key={item.id} className={`ms-sync-row${exists ? " exists" : checked ? " picked" : ""}`}>
                          <input
                            type="checkbox"
                            className="rcheck"
                            checked={checked}
                            disabled={exists || saving}
                            onChange={() => toggleOne(item.id)}
                          />
                          <BrandIcon size={24} brand={modelBrand(item.id, item.name, providerId, providerName)} />
                          <div className="ms-sync-main">
                            <span className="ms-sync-name">{item.name || item.id}</span>
                            {item.name && item.name !== item.id ? <span className="ms-sync-id mono">{item.id}</span> : null}
                          </div>
                          <span className="ms-caps-mini">
                            {meta.input.includes("image") ? <span title={t("自动识别：支持看图")}><Icon name="image" size={13} /></span> : null}
                            {meta.reasoning ? <span title={t("自动识别：支持推理")}><Icon name="bulb" size={13} /></span> : null}
                            <span className="ctx">{contextText(meta.contextWindow)}</span>
                          </span>
                          {exists ? <span className="ms-badge muted">{t("已添加")}</span> : null}
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
      <div className="note">{t("新添加的模型会根据名称自动预填看图、推理与上下文参数，添加后仍可在每个模型的配置中随时调整。")}</div>
    </DialogShell>
  );
}
