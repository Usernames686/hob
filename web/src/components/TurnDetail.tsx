import { useEffect, useRef, useState } from "react";
import { t } from "../../../shared/i18n.ts";
import type { JobStep, TurnProcess } from "../../../shared/types.ts";
import { loadTurnProcess, useApp, type PanelPage } from "../store.ts";
import { fmtDuration, fmtWhen } from "../util.ts";
import { Disclosure } from "./Disclosure.tsx";
import { PanelHead } from "./PanelHead.tsx";
import { ContextBar, StepBars, compactDuration } from "./RunMetrics.tsx";

function elapsed(process: TurnProcess, now: number): number | undefined {
  if (process.durationMs !== undefined && !process.running) return process.durationMs;
  return process.startedAt ? Math.max(0, now - Date.parse(process.startedAt)) : process.durationMs;
}

function StepRow({ step }: { step: JobStep }) {
  const [open, setOpen] = useState(false);
  const body = step.output || step.text;
  return (
    <div className={`turn-step-row${step.running ? " running" : ""}`} data-step-id={step.id}>
      <Disclosure label={<span>{step.title ?? step.name ?? (step.kind === "thinking" ? t("思考") : t("步骤"))}</span>} count={step.durationMs !== undefined ? compactDuration(step.durationMs) : undefined} open={open} onToggle={() => setOpen((value) => !value)}>
        {body ? <pre className="turn-step-output">{body}</pre> : null}
        {step.isError ? <div className="turn-step-error">{t("出错")}</div> : null}
      </Disclosure>
    </div>
  );
}

export function TurnDetail({ page }: { page: Extract<PanelPage, { kind: "turn" }> }) {
  const s = useApp();
  const [process, setProcess] = useState<TurnProcess | null>(null);
  const [now, setNow] = useState(Date.now);
  const body = useRef<HTMLDivElement>(null);
  const load = () => loadTurnProcess({ assistantId: page.assistantId, groupId: page.groupId, topicId: page.topicId, messageId: page.messageId }).then(setProcess).catch(() => {});
  useEffect(() => { void load(); }, [page.assistantId, page.groupId, page.topicId, page.messageId]);
  useEffect(() => {
    if (!process?.running) return;
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => void load(), 1500);
    return () => { window.clearInterval(clock); window.clearInterval(poll); };
  }, [process?.running, page.assistantId, page.groupId, page.topicId, page.messageId]);
  const selectStep = (id: string) => body.current?.querySelector<HTMLElement>(`[data-step-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  const duration = process ? elapsed(process, now) : undefined;
  const owner = s.assistants.find((assistant) => assistant.id === page.assistantId);
  return (
    <div className="turn-detail">
      <PanelHead title={<span className="t">{page.title ?? t("回合过程")}</span>} close />
      <div className="turn-detail-body" ref={body}>
        <div className="turn-detail-meta">
          <span className={`turn-state${process?.running ? " live" : ""}`}>{process?.running ? t("进行中") : t("已完成")}</span>
          {duration !== undefined ? <span>{fmtDuration(duration)}</span> : null}
          {process?.startedAt ? <span>{fmtWhen(process.startedAt)}</span> : null}
          {process?.model ? <span className="turn-model">{process.model}</span> : null}
          {owner ? <span>{owner.name}</span> : null}
        </div>
        {process ? <StepBars steps={process.steps} onSelectStep={selectStep} /> : <div className="turn-loading">{t("正在读取…")}</div>}
        {process ? <ContextBar context={process.context} /> : null}
        <div className="turn-detail-steps">
          {process?.steps.length ? process.steps.map((step) => <StepRow key={step.id} step={step} />) : <div className="turn-empty">{t("还没有执行步骤。")}</div>}
        </div>
      </div>
    </div>
  );
}
