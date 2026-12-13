import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../../shared/i18n.ts";
import type { WorkCommand, WorkDetail, WorkItem, WorkTab } from "../../../shared/work.ts";
import { actOnWork, getWorkDetail, jumpToApproval, jumpToJob, openAssistantMain, openAssistantTopic,
  openFilePreview, openGroupHome, openRoutine, useAppSelect } from "../store.ts";
import { diffLines } from "../steps.ts";
import { Icon } from "../icons.tsx";
import { Avatar } from "../sprites.tsx";
import { fmtDuration, fmtList, fmtTokens, fmtWhen } from "../util.ts";
import { Markdown } from "./Markdown.tsx";
import { useWorkPage } from "./WorkInbox.tsx";
import { WorkTemplates, type TemplateSelection } from "./WorkTemplates.tsx";
import { isNarrow } from "../theme.ts";

function status(row: WorkItem): string {
  if (row.decision) return row.decision === "accepted" ? t("已验收") : t("已核对");
  switch (row.kind) {
    case "confirm": return t("等你确认");
    case "issue": return t("需跟进");
    case "verify": return t("待核对");
    case "review": return t("待验收");
  }
}

function explanation(row: WorkItem): string {
  if (row.decision === "accepted") return t("已保存验收时的报告文本。附件链接指向原文件。");
  if (row.decision) return t("已记录本次核对，原任务状态保持不变。");
  if (row.source === "routine") return t("上次交接未确认。请检查原对话和实际结果，核对后计划仍保持暂停。");
  if (row.source === "approval") return t("请在原对话中查看完整选项并作答。");
  if (row.kind === "review") return t("验收会保存本轮报告，不会对外发送。");
  return t("请先核对已完成的部分。标记已核对只会收起本次提醒。");
}

const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;

async function openOrigin(item: WorkItem) {
  if (item.groupId) await openGroupHome(item.groupId);
  else if (item.topicId) await openAssistantTopic(item.assistantId, item.topicId);
  else await openAssistantMain(item.assistantId);
}

function Report({ detail, close }: { detail: WorkDetail; close: () => void }) {
  const { previous, result } = detail;
  const [view, setView] = useState<"diff" | "previous" | "current">(previous && result && previous !== result ? "diff" : "current");
  if (!result && !previous) return null;
  const diff = view === "diff" && Boolean(result);
  const lines = diff && previous && result ? diffLines(previous, result) : [];
  return <>
    <div className="wi-line">
      <h3>{detail.item.kind === "review" ? t("成果报告") : t("详情")}</h3>
      {previous && <div className="wi-view">
        {result && <button aria-pressed={diff} onClick={() => setView("diff")}>{t("对比上轮")}</button>}
        <button aria-pressed={view === "previous"} onClick={() => setView("previous")}>{t("上轮原文")}</button>
        <button aria-pressed={view === "current"} onClick={() => setView("current")}>{t("读全文")}</button>
      </div>}
    </div>
    {diff ? <>
      {previous === result ? <p>{t("报告内容与上轮相同")}</p> : <div className="wi-diff">
        {lines.map((line, n) => <div key={n} className={line.sign === "+" ? "added" : line.sign === "-" ? "removed" : ""}>
          <b>{line.sign}</b><span>{line.text || " "}</span></div>)}
      </div>}
      <small>{t("仅预览报告文本的变化，长内容可能省略。")}</small>
    </> : <div onClick={event => {
      if ((event.target as Element).closest("a.file-link, a.knowledge-citation")) close();
    }}><Markdown className="jd-report wi-report" text={(view === "previous" ? previous : result) || t("本轮没有报告正文")} /></div>}
  </>;
}

function Detail({ detail, close, finish, changed, refresh, openTemplate, pin }: {
  detail: WorkDetail; close: () => void; finish: (text: string) => void; changed: boolean; refresh: () => void;
  openTemplate: () => void;
  pin: () => void;
}) {
  const { item, inputs, files, related } = detail;
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const assistants = useAppSelect(s => s.assistants);
  const groups = useAppSelect(s => s.groups);
  const topics = useAppSelect(s => s.assistantTopics);
  const owner = (id: string) => assistants.find(a => a.id === id)?.name ?? id;
  const where = item.groupId ? groups.find(g => g.id === item.groupId)?.name : topics.find(tp => tp.id === item.topicId)?.name;
  const review = item.kind === "review";
  const revision = detail.revision!;
  const action = async (command: WorkCommand, done: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await actOnWork(item.key, command); finish(done); }
    catch (e) { setError(message(e)); refresh(); }
    finally { setBusy(false); }
  };
  const showFile = (path: string) => { close(); openFilePreview(path); };
  const openOriginal = () => {
    close();
    if (item.source === "approval") void jumpToApproval(item.id);
    else if (item.source === "job") void jumpToJob(item.assistantId, item.id);
    else void openOrigin(item);
  };
  const submit = () => action({ action: review ? "revise" : "continue", revision, note: note.trim() }, t("已交给原任务继续处理"));
  return <div className="wi-detail">
    <div className="wi-body">
      <div className="wi-content">
        <div className="wi-line">
          <span>{[owner(item.assistantId), where, fmtWhen(item.at)].filter(Boolean).join(" · ")}</span>
          <strong className={item.decision ? "handled" : item.kind}>{status(item)}</strong>
        </div>
        <h2>{item.title}</h2>
        <p className="wi-description">{explanation(item)}</p>
        {item.round !== undefined && <div className="wi-round">{t("第 {n} 轮", { n: item.round + 1 })}
          {detail.durationMs !== undefined && <> · {t("用时 {duration}", { duration: fmtDuration(detail.durationMs) })}</>}
        </div>}
        {detail.statusReason && <p className="wi-description">{detail.statusReason}</p>}
        <Report detail={detail} close={close} />
        {files?.length ? <><h3>{t("产出文件")}</h3>{files.map((p, i) =>
          <button className="wi-link" key={i} title={p} onClick={() => showFile(p)}><Icon name="file" />{nameOf(p)}</button>)}</> : null}
        {item.decidedAt && <p className="wi-description">{status(item)} · {fmtWhen(item.decidedAt)}</p>}
      </div>
      <aside className="wi-context">
        <h3>{t("原始要求")}</h3>
        <p>{detail.request}</p>
        {detail.feedback && <><h3>{t("本轮补充")}</h3><p>{detail.feedback}</p></>}
        {detail.usage && <>
          <h3>{t("本轮用量")}</h3>
          {detail.model && <p>{detail.model}</p>}
          <p>{t("输入 {input} · 输出 {output}", { input: fmtTokens(detail.usage.input), output: fmtTokens(detail.usage.output) })}</p>
          <p>{detail.usage.cost > 0 ? t("模型估算 {amount}", { amount: "$" + detail.usage.cost.toFixed(6).replace(/0+$/, "").replace(/\.$/, "") }) : t("费用暂无估算")}</p>
        </>}
        {detail.delegatedBy && detail.delegatedTo && <>
          <h3>{t("助手转交")}</h3><p>{owner(detail.delegatedBy)} → {owner(detail.delegatedTo)}</p></>}
        {inputs?.length ? <><h3>{t("输入资料")}</h3>{inputs.map((p, i) =>
          <button key={i} className="wi-link" title={p} onClick={() => showFile(p)}><Icon name="doc" />{nameOf(p)}</button>)}</> : null}
        {related?.length ? <><h3>{t("关联任务")}</h3>{related.map(j =>
          <button key={j.id} className="wi-link" onClick={() => { close(); void jumpToJob(j.assistantId, j.id); }}><Icon name="tasks" />{j.title}</button>)}</> : null}
        <button className="wi-link origin" onClick={openOriginal}><Icon name="reply" />
          {item.source === "job" ? t("打开任务详情") : t("回到原对话")}</button>
        {item.source === "routine" && <button className="wi-link" onClick={() => {
          close(); void openOrigin(item).then(() => openRoutine(item.id));
        }}><Icon name="cal" />{t("查看定时计划")}</button>}
      </aside>
    </div>
    {item.decision === "accepted" && <footer className="wi-actions">
      <div className="wi-buttons">
        <button onClick={openTemplate}><Icon name="doc" />{t("保存为模板")}</button>
      </div>
    </footer>}
    {!item.decision && <footer className="wi-actions">
      {(changed || error) && <p role="alert">{error || t("该事项已更新，请返回列表查看最新状态。")}</p>}
      {editing && <textarea autoFocus maxLength={8000} value={note} rows={3}
        aria-label={t("补充说明")} placeholder={review ? t("例如，只改结论，保留其他段落和来源") : t("说明已核对的结果，以及从哪一步继续")}
        onChange={e => setNote(e.target.value)} />}
      <div className="wi-buttons">
        {editing ? <>
          <button disabled={busy} onClick={() => setEditing(false)}>{t("取消")}</button>
          <button className="primary" disabled={busy || changed || !note.trim()} onClick={() => void submit()}>{review ? t("提交修改意见") : t("确认续做")}</button>
        </> : item.source === "approval" ? <button className="primary" onClick={openOriginal} disabled={changed}>{t("去回答")}</button> : <>
          {item.source === "job" && <button disabled={busy || changed} onClick={() => { pin(); setEditing(true); }}>
            <Icon name={review ? "edit" : "retry"} />{review ? t("退回修改") : t("指定续做步骤")}</button>}
          <button className="primary" disabled={busy || changed} onClick={() => void action(
            { action: review ? "accept" : "acknowledge", revision }, review ? t("已验收本轮成果") : t("本次提醒已核对"))}>
            <Icon name="check" />{review ? t("验收本轮") : t("标记已核对")}</button>
        </>}
      </div>
    </footer>}
  </div>;
}

export default function WorkCenter({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<WorkTab>("pending");
  const [page, setPage] = useState(1);
  const { data, error, refresh, invalidate } = useWorkPage(tab, page);
  const [library, setLibrary] = useState<TemplateSelection>();
  const [selected, setSelected] = useState<WorkItem>();
  const [detail, setDetail] = useState<WorkDetail>();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, retry] = useState(0);
  const assistants = useAppSelect(s => s.assistants);
  const list = useRef<HTMLDivElement>(null);
  const rows = data?.items ?? [];
  const active = library ? undefined : selected ?? (isNarrow() ? undefined : rows[0]);
  const current = detail && detail.item.key === active?.key ? detail : undefined;
  const [changed, setChanged] = useState(false);
  const key = active?.key;
  const explicit = Boolean(library ? library.key : selected);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let live = true;
    setFailure("");
    if (key) void getWorkDetail(key).then(d => {
      if (!live) return;
      setDetail(d);
      if (explicit && !d.item.readAt && !d.item.decision) void actOnWork(key, { action: "read" }).catch(e => { if (live) setFailure(message(e)); });
    }, e => { if (live) setFailure(message(e)); });
    return () => { live = false; };
  }, [key, explicit, reload]);
  // 列表新增一条可能把选中的事项挤到下一页。离开当前页时再按编号确认是否真的已变更。
  useEffect(() => {
    setChanged(false);
    if (!data || !selected || !current || library || data.items.some(r => r.key === selected.key)) return;
    let live = true;
    void getWorkDetail(selected.key).then(d => {
      if (live) setChanged(d.item.decision !== current.item.decision || d.revision !== current.revision);
    }, () => { if (live) setChanged(true); });
    return () => { live = false; };
  }, [data, selected, current, library]);
  function move(next: WorkTab, index: number) {
    setLibrary(undefined);
    setTab(next); setPage(index); setSelected(undefined); setNotice("");
    if (list.current) list.current.scrollTop = 0;
  }
  function finish(text: string) {
    setNotice(text); setSelected(undefined); setDetail(undefined);
    invalidate();
  }
  const tabs: [WorkTab, string][] = [["pending", t("待我处理")], ["results", t("未验收")], ["handled", t("已处理")]];
  const retryAll = () => { refresh(); retry(n => n + 1); };
  const back = () => {
    if (library?.from) setLibrary(undefined);
    else if (library) setLibrary({});
    else setSelected(undefined);
  };
  return createPortal(<dialog className={"wi-dialog" + (explicit ? " selected" : "")} ref={dialog}
    aria-modal="true" aria-label={t("我的事项")} onCancel={e => { e.preventDefault(); onClose(); }}
    onKeyDown={e => { if (e.key === "Escape") e.stopPropagation(); }}>
    <header className="wi-head">
      <button className="wi-back" aria-label={t("返回事项列表")} onClick={back}><Icon name="left" size={19} /></button>
      <h2>{t("我的事项")}</h2>
      <div className="wi-view">{tabs.map(([id, label]) => <button key={id} aria-pressed={!library && tab === id}
        onClick={() => move(id, 1)}>{label}{data && <> {data.counts[id]}</>}</button>)}
        <button aria-pressed={Boolean(library)} onClick={() => { setNotice(""); setLibrary({}); }}>{t("模板")}</button>
      </div>
      <button className="wi-refresh" aria-label={t("刷新")} onClick={retryAll}><Icon name="retry" size={17} /></button>
      <button aria-label={t("关闭")} onClick={onClose}><Icon name="close" size={18} /></button>
    </header>
    {library ? <WorkTemplates selection={library} select={setLibrary} close={onClose} cancel={back} reload={reload} /> : <>
    {notice && <p className="wi-notice" role="status">{notice}</p>}
    {error && <button className="wi-error" onClick={retryAll}>{error} · {t("点击重试")}</button>}
    <div className="wi-main">
      <aside className="wi-queue">
        <div ref={list} className="wi-list">
          {rows.map(row => {
            const owner = assistants.find(a => a.id === row.assistantId);
            return <button key={row.key} aria-current={key === row.key} onClick={() => { setSelected(row); setNotice(""); }}>
              {owner ? <Avatar size={36} sprite={owner.sprite} /> : <Icon name="tasks" size={24} />}
              <span><b>{row.title}</b>
                <small><strong className={row.decision ? "handled" : row.kind}>{status(row)}</strong>
                  {" · "}{owner?.name ?? row.assistantId}{row.readAt && !row.decision ? " · " + t("已读") : ""}</small></span>
              <time>{fmtList(row.decidedAt ?? row.at)}</time>
            </button>;
          })}
          {!rows.length && !error && <p className="wi-empty">{!data ? t("加载中…") : tab === "pending" ? t("目前没有待处理事项") :
            tab === "handled" ? t("验收和核对记录会显示在这里") : t("目前没有待验收的成果")}</p>}
        </div>
        {data && data.pages > 1 && <div className="wi-pages">
          <button aria-label={t("上一页")} disabled={data.page <= 1} onClick={() => move(tab, data.page - 1)}><Icon name="left" /></button>
          <span>{data.page} / {data.pages}</span>
          <button aria-label={t("下一页")} disabled={data.page >= data.pages} onClick={() => move(tab, data.page + 1)}><Icon name="chev" /></button>
        </div>}
      </aside>
      {failure ? <button className="wi-error" onClick={retryAll}>{failure} · {t("点击重试")}</button> :
        current ? <Detail key={key} detail={current} changed={changed} close={onClose} refresh={refresh} finish={finish} pin={() => setSelected(current.item)}
          openTemplate={() => setLibrary({ key: current.item.key, from: current })} /> :
          <div className="wi-empty">{key ? t("加载中…") : t("选择事项查看详情")}</div>}
    </div>
    </>}
  </dialog>, document.body);
}
