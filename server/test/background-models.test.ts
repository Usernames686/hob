import { describe, expect, it } from "vitest";
import type { ModelInfo, ModelSettings } from "../../shared/types.ts";
import { resolveBackgroundModel, type ModelCatalog } from "../src/models.ts";
import { createApp } from "../src/http.ts";
import { makeHob } from "./helpers.ts";

const fast: ModelInfo = { ref: "hob-faux/fast", provider: "hob-faux", id: "fast", name: "Fast", reasoning: false, thinkingLevels: ["off"], input: ["text"], contextWindow: 64_000, maxTokens: 4096, cost: { input: 0, output: 0 } };
const smart: ModelInfo = { ...fast, ref: "hob-faux/smart", id: "smart", name: "Smart", reasoning: true, thinkingLevels: ["off", "low", "high"] };
const catalog = { find: (ref: string) => [fast, smart].find((model) => model.ref === ref) } as unknown as ModelCatalog;
const base: ModelSettings = { roster: [{ ref: fast.ref, note: "" }, { ref: smart.ref, note: "" }], conversation: { ref: fast.ref, thinking: "off" }, work: { ref: fast.ref, thinking: "off" } };

describe("background model resolution", () => {
  it("uses explicit background picks and fits thinking to the catalog", () => {
    expect(resolveBackgroundModel("upkeep", { ...base, background: { upkeep: { ref: smart.ref, thinking: "max" } } }, catalog, base.conversation)).toEqual({ ref: smart.ref, thinking: "high" });
  });

  it("keeps legacy suggest fallback for assist and falls back when unavailable", () => {
    expect(resolveBackgroundModel("assist", { ...base, suggest: { ref: smart.ref, thinking: "low" } }, catalog, base.conversation)).toEqual({ ref: smart.ref, thinking: "low" });
    expect(resolveBackgroundModel("assist", { ...base, background: { assist: { ref: "gone/model", thinking: "high" } } }, catalog, base.conversation)).toEqual(base.conversation);
  });

  it("round-trips background picks, clears a category, and preserves suggest null", async () => {
    const hob = makeHob({}, { models: [{ id: "fast" }] });
    try {
      const app = createApp(hob.runtime, { home: hob.home });
      const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "test" }) });
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      const put = (patch: unknown) => app.request("/api/settings", { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ revision: hob.runtime.settings.get().revision, patch }) });
      expect((await put({ models: { background: { assist: { ref: "hob-faux/fast", thinking: "off" }, upkeep: { ref: "hob-faux/fast", thinking: "off" } } } })).status).toBe(200);
      expect(hob.runtime.settings.settings.models.background).toEqual({ assist: { ref: "hob-faux/fast", thinking: "off" }, upkeep: { ref: "hob-faux/fast", thinking: "off" } });
      expect((await put({ models: { background: { assist: null }, compactionMode: "basic" } })).status).toBe(200);
      expect(hob.runtime.settings.settings.models.background).toEqual({ upkeep: { ref: "hob-faux/fast", thinking: "off" } });
      expect(hob.runtime.settings.settings.models.compactionMode).toBe("basic");
      expect(hob.runtime.settings.settings.models.suggest).toBeNull();
    } finally { hob.close(); }
  });
});
