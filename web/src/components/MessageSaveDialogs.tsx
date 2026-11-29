// 从消息或系统分享一键沉淀到「长期记忆」或「知识库」的轻弹窗。
import { useEffect, useState } from "react";
import { t } from "../../../shared/i18n.ts";
import { Icon } from "../icons.tsx";
import {
  addLocalMemory,
  createKnowledgeCollection,
  loadSidebarCollections,
  saveToKnowledge,
  setNotice,
  useApp,
} from "../store.ts";
import { DialogShell } from "./DialogShell.tsx";

const MAX_MEMORY_CHARS = 20_000;

function suggestNoteFilename(markdownText: string, fallbackTitle: string): { title: string; name: string } {
  const fallback = fallbackTitle.trim() || "note";
  const lead = markdownText.split(/\r?\n/)
    .map((line) => line.replace(/^[\s#>*\-+\d.)\]]+/, "").trim())
    .find(Boolean) ?? fallback;
  const title = [...lead].slice(0, 32).join("").trim() || fallback;
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, "-").replace(/^-+|-+$/g, "");
  return { title, name: `${base || "note"}.md` };
}

export function SaveMemoryDialog({ initialText, onClose }: { initialText: string; onClose: () => void }) {
  const [text, setText] = useState(() => initialText.trim());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const overLimit = text.trim().length > MAX_MEMORY_CHARS;
  const title = t("记进长期记忆");

  const submit = async () => {
    const clean = text.trim();
    if (busy || !clean || overLimit) return;
    setBusy(true);
    setError(null);
    const result = await addLocalMemory({ target: "long_term", text: clean });
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }
    onClose();
    setNotice(t("已记进长期记忆"));
  };

  return (
    <DialogShell
      label={title}
      title={title}
      onClose={() => { if (!busy) onClose(); }}
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
      actions={
        <>
          <button type="button" className="hob-btn" disabled={busy} onClick={onClose}>{t("取消")}</button>
          <button type="submit" className="hob-btn hob-btn-primary" disabled={busy || !text.trim() || overLimit}>
            {busy ? t("正在保存…") : t("保存")}
          </button>
        </>
      }
    >
      <label className="gcreate-field">
        <span>{t("记忆内容")}</span>
        <textarea
          autoFocus
          rows={5}
          value={text}
          disabled={busy}
          placeholder={t("可以删掉多余的话，只留以后要记住的结论或约定")}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {overLimit ? <div className="gcreate-error" role="alert">{t("单条记忆不能超过 20000 字")}</div> : null}
      {error ? <div className="gcreate-error" role="alert">{error}</div> : null}
    </DialogShell>
  );
}

function ensureMarkdownFilename(raw: string): string {
  const cleaned = raw.trim().replace(/[/\\:*?"<>|]/g, "_").replace(/\s+/g, " ");
  if (!cleaned) return "note.md";
  return /\.[a-z0-9]{1,8}$/i.test(cleaned) ? cleaned : `${cleaned}.md`;
}

export function SaveKnowledgeDialog({
  initialText,
  fallbackName,
  files = [],
  onClose,
  onSaved,
}: {
  initialText?: string;
  fallbackName?: string;
  files?: File[];
  onClose: () => void;
  onSaved?: () => void;
}) {
  const s = useApp();
  const collections = s.knowledge.collections;
  const loaded = s.knowledge.collectionsLoaded;
  const hasText = Boolean(initialText?.trim());
  const suggestion = hasText ? suggestNoteFilename(initialText ?? "", fallbackName || t("笔记")) : null;
  const [filename, setFilename] = useState(() => suggestion?.name ?? "");
  const [content, setContent] = useState(() => (initialText ?? "").trim());
  const [collectionId, setCollectionId] = useState<string>(() => collections[0]?.id ?? "");
  const [creatingNew, setCreatingNew] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded) void loadSidebarCollections();
  }, [loaded]);

  useEffect(() => {
    if (!loaded) return;
    if (!collections.length) {
      setCreatingNew(true);
    } else if (!collectionId && !creatingNew) {
      setCollectionId(collections[0]!.id);
    }
  }, [loaded, collections, collectionId, creatingNew]);

  const title = t("存进知识库");
  const canSubmit = Boolean(
    !busy
    && (creatingNew ? newCollectionName.trim() : collectionId)
    && (files.length > 0 || (content.trim() && filename.trim())),
  );

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    let targetId = collectionId;
    let targetName = collections.find((c) => c.id === targetId)?.name ?? "";
    if (creatingNew) {
      const created = await createKnowledgeCollection(newCollectionName.trim(), false);
      if (!created) {
        setError(t("创建知识库失败，请重试"));
        setBusy(false);
        return;
      }
      targetId = created.id;
      targetName = created.name;
    }
    const uploadList: File[] = [...files];
    if (content.trim()) {
      const name = ensureMarkdownFilename(filename || suggestion?.name || "note.md");
      uploadList.push(new File([`${content.trim()}\n`], name, { type: "text/markdown;charset=utf-8" }));
    }
    const result = await saveToKnowledge(targetId, uploadList);
    if (!result.ok) {
      setError(t("保存失败：{error}", { error: result.error }));
      setBusy(false);
      return;
    }
    onClose();
    onSaved?.();
    setNotice(t("已存进知识库「{name}」", { name: targetName || t("知识库") }));
  };

  return (
    <DialogShell
      label={title}
      title={title}
      onClose={() => { if (!busy) onClose(); }}
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
      actions={
        <>
          <button type="button" className="hob-btn" disabled={busy} onClick={onClose}>{t("取消")}</button>
          <button type="submit" className="hob-btn hob-btn-primary" disabled={!canSubmit}>
            {busy ? t("正在保存…") : t("保存")}
          </button>
        </>
      }
    >
      {collections.length > 0 ? (
        <div className="gcreate-field">
          <div className="save-kb-head">
            <span>{t("目标知识库")}</span>
            <button
              type="button"
              className="save-kb-toggle"
              disabled={busy}
              onClick={() => setCreatingNew((v) => !v)}
            >
              {creatingNew ? t("选已有知识库") : t("新建知识库")}
            </button>
          </div>
          {creatingNew ? (
            <input
              autoFocus
              value={newCollectionName}
              disabled={busy}
              placeholder={t("输入新知识库名称")}
              onChange={(event) => setNewCollectionName(event.target.value)}
            />
          ) : (
            <select
              className="save-kb-select"
              value={collectionId}
              disabled={busy}
              onChange={(event) => setCollectionId(event.target.value)}
            >
              {collections.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
        </div>
      ) : (
        <label className="gcreate-field">
          <span>{t("新建知识库")}</span>
          <input
            autoFocus={!hasText}
            value={newCollectionName}
            disabled={busy}
            placeholder={t("还没有知识库，起个名字直接建一个")}
            onChange={(event) => setNewCollectionName(event.target.value)}
          />
        </label>
      )}
      {files.length > 0 ? (
        <div className="gcreate-note save-doc-hint">
          <Icon name="file" size={14} />
          <span>{t("将一并存入 {n} 个文件", { n: files.length })}</span>
        </div>
      ) : null}
      {hasText || !files.length ? (
        <>
          <label className="gcreate-field">
            <span>{t("文件名称")}</span>
            <input
              value={filename}
              disabled={busy}
              placeholder={t("例如：资料整理.md")}
              onChange={(event) => setFilename(event.target.value)}
            />
          </label>
          <label className="gcreate-field">
            <span>{t("内容")}</span>
            <textarea
              autoFocus={collections.length > 0}
              rows={5}
              value={content}
              disabled={busy}
              onChange={(event) => setContent(event.target.value)}
            />
          </label>
        </>
      ) : null}
      {error ? <div className="gcreate-error" role="alert">{error}</div> : null}
    </DialogShell>
  );
}
