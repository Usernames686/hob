import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { t } from "../../../shared/i18n.ts";
import type { WorkPage, WorkTab } from "../../../shared/work.ts";
import { getWork, subscribeConnection, subscribeEvents } from "../store.ts";
import { Icon } from "../icons.tsx";
import "./work.css";

const WorkCenter = lazy(() => import("./WorkCenter.tsx"));

/** 只订阅会改变事项集合的事件，合并同一批的失效通知。 */
export function useWorkPage(tab: WorkTab, page: number) {
  const [refreshId, bump] = useState(0);
  const refresh = useCallback(() => bump(n => n + 1), []);
  const [result, setResult] = useState<{ tab: WorkTab; page: number; value: WorkPage }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer ??= setTimeout(() => { timer = undefined; refresh(); }, 120);
    };
    const off = subscribeEvents(ev => {
      if (ev.type === "work" && ev.templates) return;
      if (["work", "job", "approval", "routine", "routine_removed", "delegation", "assistant_removed"].includes(ev.type)) schedule();
    });
    const disconnect = subscribeConnection(status => { if (status !== "down") schedule(); });
    return () => { off(); disconnect(); clearTimeout(timer); };
  }, [refresh]);
  useEffect(() => {
    let live = true;
    setError("");
    void getWork(tab, page).then(value => {
      if (live) setResult({ tab, page, value });
    }, e => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [tab, page, refreshId]);
  const invalidate = () => { setResult(undefined); refresh(); };
  return { data: result?.tab === tab && result.page === page ? result.value : undefined, error, refresh, invalidate };
}

export function WorkInbox({ onCount }: { onCount?: (n: number) => void }) {
  const { data, error, refresh } = useWorkPage("pending", 1);
  const [open, setOpen] = useState(false);
  const count = data?.counts.pending;
  const first = data?.items[0];
  useEffect(() => { if (count !== undefined) onCount?.(count); }, [count, onCount]);
  return <>
    <button type="button" className="wi-entry" onClick={() => { if (error) refresh(); setOpen(true); }} aria-haspopup="dialog">
      <Icon name="tasks" size={20} />
      <b>{t("我的事项")}</b>
      {count ? <span className="wi-count">{count}</span> : null}
      <span className="wi-hint">{error ? t("点击重试") : first ? first.title : data ? t("查看成果和处理记录") : t("加载中…")}</span>
      <Icon name="chev" size={15} />
    </button>
    {open ? <Suspense fallback={<span role="status">{t("加载中…")}</span>}>
      <WorkCenter onClose={() => { setOpen(false); refresh(); }} />
    </Suspense> : null}
  </>;
}
