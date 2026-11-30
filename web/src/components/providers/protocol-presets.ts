// 4 种 API 协议的展示元数据、内置服务商推荐排序与自定义中转预设模板。
import { t } from "../../../../shared/i18n.ts";
import type { ProtocolEndpointPreview } from "../../../../shared/model-infer.ts";
import type { ProviderApi } from "../../../../shared/types.ts";

export interface ProtocolMeta {
  key: ProviderApi;
  shortLabel: string;
  label: string;
  desc: string;
  placeholderUrl: string;
  authHint: string;
}

export function protocolList(): ProtocolMeta[] {
  return [
    {
      key: "openai-completions",
      shortLabel: "OpenAI Chat",
      label: t("OpenAI 兼容"),
      desc: t("最通用：中转站、DeepSeek、Ollama 等"),
      placeholderUrl: "https://api.example.com/v1",
      authHint: "Bearer",
    },
    {
      key: "openai-responses",
      shortLabel: "OpenAI Responses",
      label: t("OpenAI Responses 兼容"),
      desc: t("GPT-5 / o 系列 / Codex 新版接口"),
      placeholderUrl: "https://api.openai.com/v1",
      authHint: "Bearer",
    },
    {
      key: "anthropic-messages",
      shortLabel: "Anthropic",
      label: t("Anthropic 兼容"),
      desc: t("Claude 原生协议（不含 /v1）"),
      placeholderUrl: "https://api.anthropic.com",
      authHint: "x-api-key",
    },
    {
      key: "google-generative-ai",
      shortLabel: "Gemini",
      label: t("Google 兼容"),
      desc: t("Gemini 原生协议（/v1beta）"),
      placeholderUrl: "https://generativelanguage.googleapis.com/v1beta",
      authHint: "x-goog-api-key",
    },
  ];
}

export function providerApiLabel(api: ProviderApi): string {
  switch (api) {
    case "openai-completions": return t("OpenAI 兼容");
    case "openai-responses": return t("OpenAI Responses 兼容");
    case "anthropic-messages": return t("Anthropic 兼容");
    case "google-generative-ai": return t("Google 兼容");
  }
}

export function providerApiShortLabel(api: ProviderApi): string {
  switch (api) {
    case "openai-completions": return "OpenAI Chat";
    case "openai-responses": return "Responses";
    case "anthropic-messages": return "Anthropic";
    case "google-generative-ai": return "Gemini";
  }
}

export function protocolWarningText(kind: NonNullable<ProtocolEndpointPreview["warningKind"]>): { text: string; action: string } {
  switch (kind) {
    case "anthropic-trailing-v1":
      return {
        text: t("Anthropic 协议会自动拼接 /v1/messages，末尾保留 /v1 可能导致路径重复。"),
        action: t("去掉 /v1"),
      };
    case "openai-missing-v1":
      return {
        text: t("多数 OpenAI 兼容接口地址以 /v1 结尾，请确认你的服务商是否需要。"),
        action: t("补全 /v1"),
      };
    case "google-missing-v1beta":
      return {
        text: t("Gemini 原生接口通常以 /v1beta 结尾。"),
        action: t("补全 /v1beta"),
      };
  }
}

export interface CustomPreset {
  id: string;
  label: string;
  name: string;
  api: ProviderApi;
  baseUrl: string;
  sampleModel?: string;
}

export function customPresets(): CustomPreset[] {
  return [
    {
      id: "oneapi",
      label: t("OneAPI / NewAPI 中转"),
      name: "",
      api: "openai-completions",
      baseUrl: "https://api.example.com/v1",
    },
    {
      id: "responses",
      label: t("OpenAI Responses 中转"),
      name: "",
      api: "openai-responses",
      baseUrl: "https://api.example.com/v1",
    },
    {
      id: "anthropic-relay",
      label: t("Claude 中转"),
      name: "",
      api: "anthropic-messages",
      baseUrl: "https://api.example.com",
    },
    {
      id: "gemini-relay",
      label: t("Gemini 中转"),
      name: "",
      api: "google-generative-ai",
      baseUrl: "https://api.example.com/v1beta",
    },
    {
      id: "ollama",
      label: t("Ollama 本机"),
      name: "Ollama",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:11434/v1",
    },
    {
      id: "siliconflow",
      label: t("硅基流动"),
      name: "SiliconFlow",
      api: "openai-completions",
      baseUrl: "https://api.siliconflow.cn/v1",
    },
    {
      id: "volcengine",
      label: t("火山方舟"),
      name: "Volcengine Ark",
      api: "openai-completions",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    },
  ];
}

/** 常用官方内置服务商排序，排在添加弹窗前面；其余按字母排在后面。 */
export const POPULAR_BUILTIN_ORDER = [
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "openrouter",
  "moonshotai-cn",
  "minimax-cn",
  "zai-coding-cn",
  "qwen-token-plan-cn",
  "xai",
  "groq",
  "mistral",
  "nvidia",
  "moonshotai",
  "minimax",
  "zai",
];

export const slugOf = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function hostOf(baseUrl: string | undefined): string {
  if (!baseUrl) return "";
  try {
    const u = new URL(baseUrl);
    return u.host;
  } catch {
    return baseUrl;
  }
}

export const CONTEXT_PRESETS = [
  { label: "64K", value: 64_000 },
  { label: "128K", value: 128_000 },
  { label: "200K", value: 200_000 },
  { label: "400K", value: 400_000 },
  { label: "1M", value: 1_000_000 },
] as const;

export const MAX_TOKENS_PRESETS = [
  { label: "8K", value: 8_192 },
  { label: "16K", value: 16_384 },
  { label: "32K", value: 32_768 },
  { label: "64K", value: 65_536 },
] as const;
