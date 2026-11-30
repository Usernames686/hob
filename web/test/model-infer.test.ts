import { describe, expect, it } from "vitest";
import { inferModelFamily, inferModelMeta, protocolPreview } from "../../shared/model-infer.ts";

describe("model-infer 协议路径与能力推断", () => {
  it("按模型 ID 归类家族", () => {
    expect(inferModelFamily("claude-sonnet-4-5").label).toBe("Claude");
    expect(inferModelFamily("gpt-5.2").label).toBe("OpenAI / GPT");
    expect(inferModelFamily("o3-mini").label).toBe("OpenAI / GPT");
    expect(inferModelFamily("gemini-2.5-pro").label).toBe("Gemini");
    expect(inferModelFamily("deepseek-r1").label).toBe("DeepSeek");
    expect(inferModelFamily("qwen3-coder").label).toBe("Qwen / 通义");
    expect(inferModelFamily("glm-4.5").label).toBe("GLM / 智谱");
    expect(inferModelFamily("custom-tiny-llm").label).toBe("其他");
  });

  it("自动推断常见模型的看图、推理与上下文窗口", () => {
    expect(inferModelMeta("claude-sonnet-4-5")).toMatchObject({
      input: ["text", "image"],
      reasoning: true,
      contextWindow: 200_000,
    });
    expect(inferModelMeta("gpt-5")).toMatchObject({
      input: ["text", "image"],
      reasoning: true,
      contextWindow: 400_000,
    });
    expect(inferModelMeta("gemini-2.5-flash")).toMatchObject({
      input: ["text", "image"],
      reasoning: true,
      contextWindow: 1_000_000,
    });
    expect(inferModelMeta("deepseek-r1")).toMatchObject({
      input: ["text"],
      reasoning: true,
      contextWindow: 128_000,
    });
    expect(inferModelMeta("plain-chat-model")).toMatchObject({
      input: ["text"],
      reasoning: false,
      contextWindow: 128_000,
    });
  });

  it("生成 4 种协议的实时请求路径预览并识别常见 /v1 踩坑", () => {
    const anthropicWarn = protocolPreview("anthropic-messages", "https://proxy.example.com/v1");
    expect(anthropicWarn).toMatchObject({
      chatUrl: "https://proxy.example.com/v1/v1/messages",
      modelsUrl: "https://proxy.example.com/v1/v1/models",
      warningKind: "anthropic-trailing-v1",
      fixUrl: "https://proxy.example.com",
    });

    const anthropicOk = protocolPreview("anthropic-messages", "https://proxy.example.com");
    expect(anthropicOk?.warningKind).toBeUndefined();
    expect(anthropicOk?.chatUrl).toBe("https://proxy.example.com/v1/messages");

    const openaiWarn = protocolPreview("openai-completions", "https://proxy.example.com");
    expect(openaiWarn).toMatchObject({
      warningKind: "openai-missing-v1",
      fixUrl: "https://proxy.example.com/v1",
    });

    const responses = protocolPreview("openai-responses", "https://api.openai.com/v1");
    expect(responses?.warningKind).toBeUndefined();
    expect(responses?.chatUrl).toBe("https://api.openai.com/v1/responses");

    const geminiWarn = protocolPreview("google-generative-ai", "https://generativelanguage.googleapis.com");
    expect(geminiWarn).toMatchObject({
      warningKind: "google-missing-v1beta",
      fixUrl: "https://generativelanguage.googleapis.com/v1beta",
    });
  });
});
