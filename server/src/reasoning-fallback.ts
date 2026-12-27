import { createAssistantMessageEventStream, type Api, type AssistantMessage, type AssistantMessageEvent, type Model, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { StreamFn } from "@earendil-works/pi-agent-core";

const rejectedModels = new Set<string>();
const zeroUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

function keyOf(model: Model<Api>): string { return `${model.provider}/${model.id}`; }
function errorText(message: AssistantMessage | undefined): string { return `${message?.errorMessage ?? ""} ${JSON.stringify(message?.content ?? "")}`.toLowerCase(); }
function errorResult(model: Model<Api>, error: unknown): AssistantMessage {
  return { role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, stopReason: "error", errorMessage: error instanceof Error ? error.message : String(error), usage: zeroUsage, timestamp: Date.now() };
}
function parameterError(text: string): boolean {
  return /(?:400|invalid|unsupported|unknown|not supported|bad request)/i.test(text) && /reasoning(?:[_ -]?effort)?|thinking|effort/i.test(text);
}

export function isReasoningParameterError(message: AssistantMessage | undefined): boolean { return parameterError(errorText(message)); }

function withoutReasoning(options: SimpleStreamOptions | undefined): SimpleStreamOptions | undefined {
  if (!options) return options;
  const { reasoning: _reasoning, thinking: _thinking, thinkingLevel: _thinkingLevel, thinkingBudgets: _thinkingBudgets, effort: _effort, reasoning_effort: _reasoningEffort, ...rest } = options as SimpleStreamOptions & Record<string, unknown>;
  return rest as SimpleStreamOptions;
}

async function collect(stream: StreamFn, model: Model<Api>, context: Parameters<StreamFn>[1], options: SimpleStreamOptions | undefined, output: ReturnType<typeof createAssistantMessageEventStream>): Promise<{ buffered: AssistantMessageEvent[]; released: boolean; result: AssistantMessage }> {
  const response = await stream(model, context, options);
  const buffered: AssistantMessageEvent[] = [];
  let released = false;
  for await (const event of response) {
    if (!released && event.type !== "start" && event.type !== "error" && event.type !== "done") {
      released = true;
      buffered.forEach((item) => output.push(item));
      buffered.length = 0;
    }
    if (released) output.push(event); else buffered.push(event);
  }
  return { buffered, released, result: await response.result() };
}

/** Retry one rejected reasoning request without the reasoning/thinking option. */
export function reasoningFallback(stream: StreamFn): StreamFn {
  return (model, context, options) => {
    const output = createAssistantMessageEventStream();
    const key = keyOf(model);
    void (async () => {
      const request = options as (SimpleStreamOptions & Record<string, unknown>) | undefined;
      const hasReasoning = ["reasoning", "thinking", "thinkingLevel", "effort", "reasoning_effort"].some((name) => request?.[name] !== undefined);
      const cached = rejectedModels.has(key) || !hasReasoning;
      try {
        const first = await collect(stream, model, context, cached ? withoutReasoning(options) : options, output);
        if (cached || !isReasoningParameterError(first.result)) {
          first.buffered.forEach((event) => output.push(event));
          output.end(first.result);
          return;
        }
        if (first.released) {
          output.end(first.result);
          return;
        }
        rejectedModels.add(key);
      } catch (error) {
        if (cached || !parameterError(error instanceof Error ? error.message : String(error))) {
          output.end(errorResult(model, error));
          return;
        }
        rejectedModels.add(key);
      }
      try {
        const retry = await collect(stream, model, context, withoutReasoning(options), output);
        retry.buffered.forEach((event) => output.push(event));
        output.end(retry.result);
      } catch (error) {
        output.end(errorResult(model, error));
      }
    })();
    return output;
  };
}

export function clearReasoningFallbackCache(): void { rejectedModels.clear(); }
