import { t } from "../../../shared/i18n.ts";
import type { JobStep, TurnProcess } from "../../../shared/types.ts";
import { fmtTokens } from "../util.ts";

type StepBarsProps = { steps: JobStep[]; onSelectStep?: (id: string) => void };

function compactDuration(ms?: number): string {
  if (ms === undefined) return t("进行中");
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

function category(name?: string): "shell" | "read" | "edit" | "search" | "other" {
  if (name === "bash" || name === "desktop_action") return "shell";
  if (name === "read" || name === "ls") return "read";
  if (name === "edit" || name === "write") return "edit";
  if (name === "grep" || name === "find" || name?.includes("search")) return "search";
  return "other";
}

export function StepBars({ steps, onSelectStep }: StepBarsProps) {
  const tools = steps.filter((step) => step.kind === "tool");
  if (!tools.length) return null;
  const maxSeconds = Math.max(30, ...tools.map((step) => Math.max(1, Math.ceil((step.durationMs ?? 0) / 1000))));
  return (
    <div className="run-step-bars" aria-label={t("步骤用时")}>
      {tools.map((step) => {
        const seconds = Math.max(1, Math.ceil((step.durationMs ?? 0) / 1000));
        const height = 18 + Math.round((seconds / maxSeconds) * 42);
        return (
          <button
            key={step.id}
            data-testid="run-step-bar"
            type="button"
            className={`run-step-bar ${category(step.name)}${step.running ? " running" : ""}`}
            style={{ height }}
            title={`${step.title ?? step.name ?? t("工具")} · ${compactDuration(step.durationMs)}`}
            aria-label={`${step.title ?? step.name ?? t("工具")} · ${compactDuration(step.durationMs)}`}
            onClick={() => onSelectStep?.(step.id)}
          />
        );
      })}
    </div>
  );
}

export function ContextBar({ context }: { context?: TurnProcess["context"] }) {
  if (!context || context.contextWindow <= 0) return null;
  const percent = Math.min(100, Math.max(0, (context.tokens / context.contextWindow) * 100));
  const state = percent > 90 ? "danger" : percent > 75 ? "warning" : "";
  return (
    <div className={`run-context ${state}`}>
      <div className="run-context-head"><span>{t("上下文")}</span><span>{Math.round(percent)}% · {fmtTokens(context.tokens)} / {fmtTokens(context.contextWindow)}</span></div>
      <div className="run-context-track"><span style={{ width: `${percent}%` }} /></div>
    </div>
  );
}

export { compactDuration };
