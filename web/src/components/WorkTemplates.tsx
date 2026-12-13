import { useEffect, useRef, useState } from "react";
import { t } from "../../../shared/i18n.ts";
import type { WorkDetail } from "../../../shared/work.ts";
import { initialTemplate, templateDraft, templateFields, templateText, type WorkTemplate, type TemplateCommand, type TemplateText } from "../../../shared/work-templates.ts";
import { changeWorkTemplate, draftFromTemplate, getWorkTemplates, openAssistantMain, subscribeConnection, subscribeEvents, useAppSelect } from "../store.ts";
import { Icon } from "../icons.tsx";
import { fmtList } from "../util.ts";
import { isNarrow } from "../theme.ts";

export interface TemplateSelection {
  key?: string;
  from?: WorkDetail;
}

const message = (e: unknown) => e instanceof Error ? e.message : String(e);

function TemplateForm({ source, saved, close, cancel, update }: {
  source?: WorkDetail;
  saved?: WorkTemplate;
  close: () => void;
  cancel: () => void;
  update: (cmd: TemplateCommand) => Promise<void>;
}) {
  const [edit, setEdit] = useState<{ text: TemplateText; revision?: string } | null>(() =>
    !saved && source ? { text: initialTemplate(source) } : null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const assistants = useAppSelect(s => s.assistants);
  const [target, choose] = useState(saved?.assistantId ?? source?.item.assistantId ?? "");
  const exists = assistants.some(a => a.id === target);
  const hasDraft = useAppSelect(s => s.composerDrafts.has(target));
  const [extra, setExtra] = useState("");
  const [values, setValues] = useState(new Map<string, string>());
  const save = async (cmd: TemplateCommand) => {
    setBusy(true);
    setError("");
    try {
      await update(cmd);
      setEdit(null);
      setConfirm(false);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  if (edit) {
    const { text, revision } = edit;
    const change = (patch: Partial<TemplateText>) => setEdit({ revision, text: { ...text, ...patch } });
    const key = saved?.key ?? source!.item.key;
    const stale = revision !== saved?.revision;
    return <div className="wi-detail">
      <div className="wi-content wi-form">
        <h2>{revision ? t("编辑模板") : t("保存为模板")}</h2>
        <p className="wi-description">{t("请删去旧日期、私密信息和一次性授权。只保存下列文字，每次使用时另选附件。")}</p>
        <label>{t("模板名称")}<input value={text.name} maxLength={100} onChange={e => change({ name: e.target.value })} /></label>
        <label>{t("任务要求")}<textarea rows={5} maxLength={12000} value={text.instruction} onChange={e => change({ instruction: e.target.value })} /></label>
        <small>{t("用 {{周期}} 标注每次要填写的内容，最多 12 个参数。")}</small>
        <label>{t("验收标准")}<textarea rows={3} maxLength={4000} value={text.criteria}
          placeholder={t("例如，列出每项结论的来源，标明待确认的信息")} onChange={e => change({ criteria: e.target.value })} /></label>
      </div>
      <footer className="wi-actions">
        {(error || stale) && <p role="alert">{error || t("模板已在别处更新，请取消编辑后查看。")}</p>}
        <div className="wi-buttons">
          <button disabled={busy} onClick={() => { setEdit(null); setError(""); if (!saved) cancel(); }}>{t("取消")}</button>
          <button className="primary" disabled={busy || stale || !templateText(text)}
            onClick={() => void save({ action: "save", key, text, revision })}>{t("保存模板")}</button>
        </div>
      </footer>
    </div>;
  }
  if (!saved) return null;
  const fields = templateFields(saved);
  const draft = templateDraft(saved, values, extra);
  const ready = exists && !hasDraft && fields.every(name => values.get(name)?.trim());
  return <div className="wi-detail">
    <div className="wi-content wi-form">
      <div className="wi-line">
        <h2>{saved.name}</h2>
        <button onClick={() => { setConfirm(false); setError(""); setEdit({ text: templateText(saved)!, revision: saved.revision }); }}>
          <Icon name="edit" />{t("编辑模板")}</button>
      </div>
      <label>{t("填入助手主对话")}<select value={exists ? target : ""} onChange={e => choose(e.target.value)}>
        {!exists && <option value="">{t("选择助手")}</option>}
        {assistants.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      {fields.map(name => <label key={name}>{name}
        <input required maxLength={500} value={values.get(name) ?? ""} onChange={e => setValues(new Map(values).set(name, e.target.value))} />
      </label>)}
      <label>{t("本次补充")}<textarea rows={2} maxLength={4000} value={extra} onChange={e => setExtra(e.target.value)}
        placeholder={t("可选，填写本次范围或资料说明")} /></label>
      <h3>{t("草稿预览")}</h3>
      <p className="wi-preview">{draft}</p>
    </div>
    <footer className="wi-actions">
      {error && <p role="alert">{error}</p>}
      {confirm ? <>
        <p>{t("删除模板会保留原验收记录。")}</p>
        <div className="wi-buttons">
          <button disabled={busy} onClick={() => setConfirm(false)}>{t("取消")}</button>
          <button disabled={busy} className="issue" onClick={() => void save({ action: "delete", key: saved.key, revision: saved.revision })}>{t("确认删除")}</button>
        </div>
      </> : <>
        {hasDraft && <p>{t("这个对话已有草稿。请先处理原草稿，或选择其他助手。")}</p>}
        <div className="wi-buttons">
          <button onClick={() => setConfirm(true)}>{t("删除模板")}</button>
          {hasDraft ? <button onClick={() => { close(); void openAssistantMain(target); }}>{t("查看原草稿")}</button> :
            <button className="primary" disabled={!ready} onClick={() => { if (draftFromTemplate(target, draft)) close(); }}>{t("填入草稿")}</button>}
        </div>
      </>}
    </footer>
  </div>;
}

export function WorkTemplates({ selection, select, close, cancel, reload }: {
  selection: TemplateSelection; select: (next: TemplateSelection) => void; close: () => void; cancel: () => void; reload: number;
}) {
  const [rows, setRows] = useState<WorkTemplate[]>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const assistants = useAppSelect(s => s.assistants);
  useEffect(() => {
    const load = () => {
      const seq = ++generation.current;
      void getWorkTemplates().then(next => {
        if (generation.current === seq) { setRows(next); setError(""); }
      }, e => { if (generation.current === seq) setError(message(e)); });
    };
    load();
    const off = subscribeEvents(ev => { if (ev.type === "work" && ev.templates) load(); });
    const disconnect = subscribeConnection(status => { if (status !== "down") load(); });
    return () => { generation.current++; off(); disconnect(); };
  }, [reload]);
  const chosen = selection.key ? rows?.find(row => row.key === selection.key) : isNarrow() ? undefined : rows?.[0];
  const update = async (cmd: TemplateCommand) => {
    const next = await changeWorkTemplate(cmd);
    generation.current++;
    setRows(next);
    setNotice(cmd.action === "save" ? t("模板已保存") : t("模板已删除"));
    select(cmd.action === "save" ? { key: cmd.key } : {});
  };
  return <>
    {notice && <p className="wi-notice" role="status">{notice}</p>}
    {error && <p className="wi-error" role="alert">{error}</p>}
    <div className="wi-main">
      <aside className="wi-queue"><div className="wi-list">
        {rows?.map(row => <button key={row.key} aria-current={row.key === chosen?.key}
          onClick={() => { setNotice(""); select({ key: row.key }); }}>
          <Icon name="doc" size={23} />
          <span><b>{row.name}</b><small>{assistants.find(a => a.id === row.assistantId)?.name ?? row.assistantId}</small></span>
          <time>{fmtList(row.updatedAt)}</time>
        </button>)}
        {!rows?.length && <p className="wi-empty">{rows ? t("打开已处理的验收记录，就能把要求存为模板。") : t("加载中…")}</p>}
      </div></aside>
      {rows && (chosen || selection.from)
        ? <TemplateForm key={selection.key ?? chosen?.key} source={selection.from} saved={chosen} close={close} cancel={cancel} update={update} />
        : <div className="wi-empty">{!rows ? t("加载中…") : selection.key ? t("该模板已删除") : t("选择模板预览草稿")}</div>}
    </div>
  </>;
}
