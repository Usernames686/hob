import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Model, ToolResultMessage } from "@earendil-works/pi-ai";
import { compact as sdkCompact, type CompactionResult, type ExtensionFactory, type SessionManager, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { CompactionMode, ModelPick, ThinkingLevel } from "../../shared/types.ts";

const MIN_RESERVE = 16_384;
const MAX_RESERVE = 32_768;
const MIN_KEEP = 16_000;
const MAX_KEEP = 40_000;
const PRUNE_TRIGGER = 0.7;
const PRUNE_LIMIT = 1_200;

export function compactionSettingsForWindow(contextWindow: number): { enabled: true; reserveTokens: number; keepRecentTokens: number } {
  const window = Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : 128_000;
  return {
    enabled: true,
    reserveTokens: Math.min(MAX_RESERVE, Math.max(MIN_RESERVE, Math.round(window * 0.15))),
    keepRecentTokens: Math.min(MAX_KEEP, Math.max(MIN_KEEP, Math.round(window * 0.2))),
  };
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => part && typeof part === "object" && (part as { type?: string }).type === "text" ? String((part as { text?: unknown }).text ?? "") : "").join("");
}

function estimatedMessageTokens(message: AgentMessage): number {
  return Math.ceil(JSON.stringify(message).length / 4);
}

export function estimateMessagesTokens(messages: readonly AgentMessage[]): number {
  return messages.reduce((total, message) => total + estimatedMessageTokens(message), 0);
}

function pruneToolResult(message: ToolResultMessage): ToolResultMessage {
  const full = contentText(message.content);
  const preview = full.slice(0, 240).replace(/\s+/g, " ");
  const name = message.toolName || "工具";
  const placeholder = `[已精简工具输出：${name}，原长 ${full.length} 字；前段预览：${preview}${full.length > preview.length ? "…" : ""} 如需原文请调用 read_tool_output(toolCallId="${message.toolCallId}")]`;
  return { ...message, content: [{ type: "text", text: placeholder }] };
}

/** Transform only the request context. SessionManager entries remain untouched. */
export function pruneSmartContext(messages: AgentMessage[], contextWindow: number): AgentMessage[] {
  const settings = compactionSettingsForWindow(contextWindow);
  if (estimateMessagesTokens(messages) <= (contextWindow - settings.reserveTokens) * PRUNE_TRIGGER) return messages;
  const turns = messages.flatMap((message, index) => message.role === "user" || message.role === "assistant" ? [index] : []);
  if (turns.length < 4) return messages;
  const protectedStart = turns.at(-4)!;
  return messages.map((message, index) => {
    if (index >= protectedStart || message.role !== "toolResult") return message;
    return contentText(message.content).length > PRUNE_LIMIT ? pruneToolResult(message) : message;
  });
}

export function createReadToolOutputTool(manager: Pick<SessionManager, "getEntries">): ToolDefinition {
  return {
    name: "read_tool_output",
    label: "读取已精简工具输出",
    description: "读取上下文整理前保存的完整工具输出。用 toolCallId 指定原始调用，可用 offset 和 limit 分段读取。",
    parameters: Type.Object({
      toolCallId: Type.String(),
      offset: Type.Optional(Type.Integer({ minimum: 0 })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 32_000 })),
    }),
    annotations: { readOnlyHint: true },
    execute: async (_id, params: { toolCallId: string; offset?: number; limit?: number }) => {
      const entry = manager.getEntries().find((candidate) => candidate.type === "message" && candidate.message.role === "toolResult" && candidate.message.toolCallId === params.toolCallId);
      if (!entry || entry.type !== "message" || entry.message.role !== "toolResult") {
        return { content: [{ type: "text" as const, text: `找不到 toolCallId「${params.toolCallId}」对应的原始工具输出。` }], details: undefined, isError: true };
      }
      const text = contentText(entry.message.content);
      const offset = Math.max(0, Math.floor(params.offset ?? 0));
      const limit = Math.min(32_000, Math.max(1, Math.floor(params.limit ?? 8_000)));
      const end = Math.min(text.length, offset + limit);
      return { content: [{ type: "text" as const, text: `原文总长 ${text.length} 字，返回 ${offset}–${end}：\n${text.slice(offset, end)}` }], details: { total: text.length, offset, end } };
    },
  };
}

export interface CompactionExtensionOptions {
  mode: CompactionMode;
  upkeepModel?: ModelPick;
}

/** Pi 1.5.2 extension for request-only pruning and optional upkeep summarization. */
export function createCompactionExtension(options: CompactionExtensionOptions) {
  return (pi: Parameters<ExtensionFactory>[0]) => {
    if (options.mode === "smart") {
      pi.registerTool({
        ...createReadToolOutputTool({ getEntries: () => [] }),
        execute: async (id, params, signal, onUpdate, context) => createReadToolOutputTool(context.sessionManager).execute(id, params, signal, onUpdate, context),
      });
      pi.on("context", (event, context) => {
        const window = context.model?.contextWindow;
        return window ? { messages: pruneSmartContext(event.messages, window) } : undefined;
      });
    }
    if (options.upkeepModel) {
      pi.on("session_before_compact", async (event, context) => {
        const current = context.model;
        const [provider, ...modelParts] = options.upkeepModel!.ref.split("/");
        const target = context.modelRegistry.find(provider, modelParts.join("/"));
        if (!current || !target || `${current.provider}/${current.id}` === options.upkeepModel!.ref) return;
        const auth = await context.modelRegistry.getApiKeyAndHeaders(target);
        if (!auth.ok) return;
        const requestModel = auth.baseUrl ? { ...target, baseUrl: auth.baseUrl } : target;
        return {
          compaction: await sdkCompact(
            event.preparation,
            requestModel,
            auth.apiKey,
            auth.headers as Record<string, string> | undefined,
            event.customInstructions,
            event.signal,
            options.upkeepModel!.thinking as ThinkingLevel,
            context.modelRegistry.streamSimple.bind(context.modelRegistry),
            auth.env,
          ) as CompactionResult,
        };
      });
    }
  };
}
