import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

const userWaits = new WeakMap<AbortSignal, () => () => void>();

/** 工具开始等人时暂停自己的计时；返回的函数在收到答复或取消等待时调用。 */
export function pauseToolTimeoutForUser(signal?: AbortSignal): () => void {
  return (signal && userWaits.get(signal)?.()) ?? (() => {});
}

/** 按时长到期叫一次 expire 的计时，等人时可以停表、回来再接着走（和 limitToolCalls 的计时一个道理）。ms 不大于 0 就不计时。 */
export function pausableTimer(ms: number, expire: () => void): { pause: () => void; resume: () => void; stop: () => void; readonly expired: boolean } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let remaining = ms;
  let started = 0;
  let pauses = 0;
  let done = false;
  let expired = false;
  const arm = () => {
    started = performance.now();
    timer = setTimeout(() => { done = expired = true; expire(); }, remaining);
    timer.unref?.();
  };
  if (ms > 0) arm();
  return {
    pause: () => {
      if (done || pauses++ > 0) return;
      clearTimeout(timer);
      remaining = Math.max(0, remaining - (performance.now() - started));
      if (remaining === 0) { done = expired = true; expire(); }
    },
    resume: () => {
      if (done || pauses === 0 || --pauses > 0) return;
      arm();
    },
    stop: () => { done = true; clearTimeout(timer); },
    get expired() { return expired; },
  };
}

export interface ToolLimitOptions {
  /** 主对话里 bash 的硬超时上限（毫秒）；超出或省略 timeout 均按此上限截断并引导转交 start_job。后台任务不传。 */
  bashMaxMs?: number;
}

function formatSeconds(ms: number): string {
  const sec = ms / 1000;
  return Number.isInteger(sec) ? `${sec} 秒` : `${Number(sec.toFixed(3))} 秒`;
}

/** 每次调用独立中止，保留工具最后一次输出供模型判断。 */
export function limitToolCalls(tools: ToolDefinition<any, any>[], milliseconds: () => number, options?: ToolLimitOptions): ToolDefinition<any, any>[] {
  const bashMaxMs = options?.bashMaxMs && options.bashMaxMs > 0 ? options.bashMaxMs : undefined;
  return tools.map(tool => ({
    ...tool,
    ...(tool.name === "bash" ? {
      parameters: {
        ...tool.parameters,
        properties: {
          ...tool.parameters.properties,
          timeout: {
            ...tool.parameters.properties.timeout,
            get description() {
              if (bashMaxMs) {
                const maxSec = Math.max(1, Math.round(Math.min(bashMaxMs, milliseconds()) / 1000));
                return `主对话命令最多跑 ${maxSec} 秒（不填默认 ${maxSec} 秒）。大文件清理、扫描、构建或需要等待进度的耗时操作，请改用 start_job 交给后台任务，不要在主对话里长跑、用 nohup 起后台或 sleep 轮询。`;
              }
              return `命令最多跑多少秒。不填是 ${milliseconds() / 60_000} 分钟。构建、下载这类久的命令，填够时间。`;
            },
          },
        },
      },
    } : {}),
    execute: async (id, args, signal, onUpdate, context) => {
      const ms = milliseconds();
      const cappedBashMs = tool.name === "bash" && bashMaxMs ? Math.min(bashMaxMs, ms) : undefined;
      let effectiveMs = ms;
      let execArgs = args;
      if (tool.name === "bash" && args && typeof args === "object" && "timeout" in args && typeof args.timeout === "number") {
        if (!cappedBashMs) return tool.execute(id, args, signal, onUpdate, context);
        const requestedMs = Number.isFinite(args.timeout) && args.timeout > 0 ? args.timeout * 1000 : cappedBashMs;
        effectiveMs = Math.min(requestedMs, cappedBashMs);
        // 去掉传给底层 bash 的 timeout，统一由外层中止以便保留已输出内容并返回转交 start_job 的引导。
        const { timeout: _ignored, ...rest } = args as Record<string, unknown>;
        execArgs = rest;
      } else if (cappedBashMs) {
        effectiveMs = cappedBashMs;
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
      let partial: Awaited<ReturnType<typeof tool.execute>> | undefined;
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let cancel: (() => void) | undefined;
      let remaining = effectiveMs;
      let started = 0;
      let pauses = 0;
      let finished = false;
      let expire!: () => void;
      const startTimer = () => {
        started = performance.now();
        timer = setTimeout(expire, remaining);
        timer.unref?.();
      };
      try {
        const execution = Promise.resolve().then(() => tool.execute(id, execArgs, controller.signal, update => {
          partial = update;
          if (!timedOut) onUpdate?.(update);
        }, context));
        const timeout = new Promise<"timeout">(resolve => {
          expire = () => { timedOut = true; controller.abort(); resolve("timeout"); };
        });
        userWaits.set(controller.signal, () => {
          if (finished || timedOut) return () => {};
          if (pauses++ === 0) {
            if (timer) clearTimeout(timer);
            remaining = Math.max(0, remaining - (performance.now() - started));
            if (remaining === 0) { expire(); return () => {}; }
          }
          let resumed = false;
          return () => {
            if (resumed) return;
            resumed = true;
            if (--pauses === 0 && !finished && !timedOut) startTimer();
          };
        });
        startTimer();
        const cancelled = new Promise<"cancelled">(resolve => {
          cancel = () => resolve("cancelled");
          if (signal?.aborted) cancel(); else signal?.addEventListener("abort", cancel, { once: true });
        });
        const outcome = await Promise.race([execution, timeout, cancelled]);
        if (outcome === "cancelled") {
          if (tool.name === "bash") await Promise.race([execution.catch(() => undefined), new Promise(resolve => setTimeout(resolve, 1000))]);
          throw new Error("aborted");
        }
        if (outcome !== "timeout") return outcome;
        // bash 结束时会补发最后一段输出；其他工具可能无视中止，不能让它挡住本轮。
        if (tool.name === "bash") await Promise.race([execution.catch(() => undefined), new Promise(resolve => setTimeout(resolve, 1000))]);
        const content = partial?.content ?? [];
        const hasOutput = content.some(block => block.type !== "text" || block.text.trim());
        const reason = cappedBashMs
          ? `「bash」在主对话中运行超过 ${formatSeconds(effectiveMs)}，Hob 已中止这次调用。${hasOutput ? "到停下时的输出在上面。" : ""}主对话只做短平快检查；大文件清理、扫描、构建或需要等待进度的耗时操作，请改用 start_job 交给后台任务执行，不要在主对话里用 nohup 或 sleep 轮询，并立即回复用户。`
          : `「${tool.name}」${ms / 60_000} 分钟没有结束，Hob 停掉了这次调用。${hasOutput ? "到停下时的输出在上面。" : ""}${tool.name === "bash" ? "要跑得更久，调用时把 timeout 设成需要的秒数；不用等结果的，放到后台跑，把输出写进文件，之后再读。" : ""}`;
        return { content: [...(hasOutput ? content : []), { type: "text" as const, text: reason }], details: undefined, isError: true };
      } finally {
        finished = true;
        userWaits.delete(controller.signal);
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (cancel) signal?.removeEventListener("abort", cancel);
      }
    },
  }));
}
