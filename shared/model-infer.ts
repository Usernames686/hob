// 协议路径预览、模型家族分组与能力自动推断（前后端共用，纯函数，无副作用）。
import type { ProviderApi } from "./types.ts";

export interface ModelFamily {
  key: string;
  label: string;
  order: number;
}

export interface InferredModelMeta {
  input: ("text" | "image")[];
  reasoning: boolean;
  contextWindow: number;
  maxTokens: number;
}

export interface ProtocolEndpointPreview {
  chatUrl: string;
  modelsUrl: string;
  warningKind?: "anthropic-trailing-v1" | "openai-missing-v1" | "google-missing-v1beta";
  fixUrl?: string;
}

const FAMILIES: { key: string; label: string; order: number; match: RegExp }[] = [
  { key: "anthropic", label: "Claude", order: 1, match: /(?:^|[/._-])claude/i },
  { key: "openai", label: "OpenAI / GPT", order: 2, match: /(?:^|[/._-])(gpt|o1|o3|o4|chatgpt|codex)/i },
  { key: "google", label: "Gemini", order: 3, match: /(?:^|[/._-])(gemini|gemma)/i },
  { key: "deepseek", label: "DeepSeek", order: 4, match: /deepseek/i },
  { key: "qwen", label: "Qwen / 通义", order: 5, match: /(?:^|[/._-])(qwen|qwq|qvq)/i },
  { key: "zhipu", label: "GLM / 智谱", order: 6, match: /(?:^|[/._-])(glm|chatglm)/i },
  { key: "moonshot", label: "Kimi / Moonshot", order: 7, match: /(?:^|[/._-])(kimi|moonshot)/i },
  { key: "minimax", label: "MiniMax", order: 8, match: /minimax|abab/i },
  { key: "xai", label: "Grok / xAI", order: 9, match: /(?:^|[/._-])grok/i },
  { key: "meta", label: "Llama / Meta", order: 10, match: /(?:^|[/._-])llama/i },
  { key: "mistral", label: "Mistral", order: 11, match: /mistral|mixtral|codestral|pixtral/i },
  { key: "bytedance", label: "Doubao / 豆包", order: 12, match: /doubao|seed/i },
];

/** 根据模型 ID / 名称归类到模型家族，用于模型列表和同步弹窗分组。 */
export function inferModelFamily(id: string, name?: string): ModelFamily {
  const hay = `${id} ${name ?? ""}`;
  for (const item of FAMILIES) {
    if (item.match.test(hay)) return { key: item.key, label: item.label, order: item.order };
  }
  return { key: "other", label: "其他", order: 99 };
}

/** 按公开模型命名规则自动推断初始能力（看图 / 推理 / 上下文 / 最大输出），仅作默认值，用户可随时修改。 */
export function inferModelMeta(id: string, name?: string): InferredModelMeta {
  const hay = `${id} ${name ?? ""}`.toLowerCase();

  // Claude 系列
  if (/claude/.test(hay)) {
    const isModern = /(?:claude[-_\s]?(?:3[.-]?[57]|4)|(?:opus|sonnet|haiku)[-_\s]?[4-9])/.test(hay);
    const isReasoning = /(?:claude[-_\s]?(?:3[.-]?7|4)|(?:opus|sonnet)[-_\s]?[4-9]|thinking)/.test(hay);
    const is1m = /\b1m\b|1000k/.test(hay);
    return {
      input: ["text", "image"],
      reasoning: isReasoning,
      contextWindow: is1m ? 1_000_000 : 200_000,
      maxTokens: isModern ? 16_384 : 8_192,
    };
  }

  // OpenAI GPT-5 / GPT-6 / o-series
  if (/(?:^|[/._-])gpt[-_.]?[56]/.test(hay)) {
    return {
      input: ["text", "image"],
      reasoning: true,
      contextWindow: 400_000,
      maxTokens: 32_768,
    };
  }
  if (/(?:^|[/._-])o[134](?:$|[-_.])/.test(hay)) {
    const isO1Mini = /o1[-_.]mini/.test(hay);
    return {
      input: isO1Mini ? ["text"] : ["text", "image"],
      reasoning: true,
      contextWindow: 200_000,
      maxTokens: 32_768,
    };
  }
  if (/(?:^|[/._-])gpt[-_.]?4\.1/.test(hay)) {
    return {
      input: ["text", "image"],
      reasoning: false,
      contextWindow: 1_000_000,
      maxTokens: 32_768,
    };
  }
  if (/(?:^|[/._-])gpt[-_.]?4o/.test(hay)) {
    return {
      input: ["text", "image"],
      reasoning: false,
      contextWindow: 128_000,
      maxTokens: 16_384,
    };
  }

  // Google Gemini 系列
  if (/gemini/.test(hay)) {
    const isReasoning = /gemini[-_.]?(?:2\.5|3|4)|thinking/.test(hay);
    return {
      input: ["text", "image"],
      reasoning: isReasoning,
      contextWindow: 1_000_000,
      maxTokens: isReasoning ? 65_536 : 8_192,
    };
  }

  // DeepSeek 系列
  if (/deepseek/.test(hay)) {
    const isReasoning = /r1|reasoner|v3\.2|v4|thinking/.test(hay);
    return {
      input: /vl|vision/.test(hay) ? ["text", "image"] : ["text"],
      reasoning: isReasoning,
      contextWindow: 128_000,
      maxTokens: isReasoning ? 16_384 : 8_192,
    };
  }

  // Qwen / QwQ / QVQ
  if (/(?:^|[/._-])(qwen|qwq|qvq)/.test(hay)) {
    const hasImage = /vl|omni|qvq|vision/.test(hay);
    const isReasoning = /qwq|qvq|qwen3|thinking|reason/.test(hay);
    return {
      input: hasImage ? ["text", "image"] : ["text"],
      reasoning: isReasoning,
      contextWindow: 128_000,
      maxTokens: 8_192,
    };
  }

  // GLM / 智谱
  if (/(?:^|[/._-])glm/.test(hay)) {
    const hasImage = /4v|4\.5v|vision/.test(hay);
    const isReasoning = /glm[-_.]?(?:4\.[5-9]|5)|z1|thinking/.test(hay);
    return {
      input: hasImage ? ["text", "image"] : ["text"],
      reasoning: isReasoning,
      contextWindow: 128_000,
      maxTokens: 8_192,
    };
  }

  // Kimi / Moonshot
  if (/kimi|moonshot/.test(hay)) {
    const isK2 = /k2|k2\.5/.test(hay);
    const isReasoning = /thinking|k2\.5|k1\.5/.test(hay);
    const hasImage = /k2\.5|vision|vl/.test(hay);
    return {
      input: hasImage ? ["text", "image"] : ["text"],
      reasoning: isReasoning,
      contextWindow: isK2 ? 256_000 : 128_000,
      maxTokens: 16_384,
    };
  }

  // MiniMax
  if (/minimax/.test(hay)) {
    return {
      input: /vl|vision/.test(hay) ? ["text", "image"] : ["text"],
      reasoning: /m1|m2|thinking/.test(hay),
      contextWindow: 200_000,
      maxTokens: 16_384,
    };
  }

  // Grok / xAI
  if (/grok/.test(hay)) {
    const isReasoning = /grok[-_.]?[34]|mini|reason|think/.test(hay);
    return {
      input: /vision|grok[-_.]?[34]/.test(hay) ? ["text", "image"] : ["text"],
      reasoning: isReasoning,
      contextWindow: 256_000,
      maxTokens: 16_384,
    };
  }

  // 通用兜底规则
  const hasImage = /(?:vision|vl\b|-vl-|omni|pixtral|multimodal)/i.test(hay);
  const isReasoning = /(?:reason|think|r1\b|qwq)/i.test(hay);
  return {
    input: hasImage ? ["text", "image"] : ["text"],
    reasoning: isReasoning,
    contextWindow: 128_000,
    maxTokens: 8_192,
  };
}

/** 根据所选协议与 Base URL 生成实时请求路径预览，并检测常见 /v1 或 /v1beta 踩坑。 */
export function protocolPreview(api: ProviderApi, rawBaseUrl: string): ProtocolEndpointPreview | null {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const pathname = parsed.pathname.replace(/\/+$/, "");

  if (api === "anthropic-messages") {
    const hasTrailingV1 = /\/v1$/i.test(pathname);
    return {
      chatUrl: `${trimmed}/v1/messages`,
      modelsUrl: `${trimmed}/v1/models`,
      ...(hasTrailingV1
        ? {
            warningKind: "anthropic-trailing-v1" as const,
            fixUrl: trimmed.replace(/\/v1$/i, ""),
          }
        : {}),
    };
  }

  if (api === "google-generative-ai") {
    const hasVersion = /\/v1(?:beta|alpha)?$/i.test(pathname);
    return {
      chatUrl: `${trimmed}/models/{model}:streamGenerateContent`,
      modelsUrl: `${trimmed}/models`,
      ...(!hasVersion
        ? {
            warningKind: "google-missing-v1beta" as const,
            fixUrl: `${trimmed}/v1beta`,
          }
        : {}),
    };
  }

  // openai-completions / openai-responses
  const chatPath = api === "openai-responses" ? "/responses" : "/chat/completions";
  const missingPath = pathname === "";
  return {
    chatUrl: `${trimmed}${chatPath}`,
    modelsUrl: `${trimmed}/models`,
    ...(missingPath
      ? {
          warningKind: "openai-missing-v1" as const,
          fixUrl: `${trimmed}/v1`,
        }
      : {}),
  };
}
