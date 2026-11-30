import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { chromium, type Browser, type Page } from "playwright-core";

let server: ViteDevServer;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  server = await createServer({ server: { port: 31861, strictPort: true, host: "127.0.0.1" } });
  await server.listen();
  browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  page.setDefaultTimeout(30_000);
});
afterAll(async () => { await browser?.close(); await server?.close(); });

describe("模型服务工作台", () => {
  it("无 Claude 订阅卡片，支持双栏切换服务商、管理模型参数/思考档及保护默认模型", async () => {
    await page.goto("http://127.0.0.1:31861/?mock=1&lang=zh-CN#/settings/providers");
    // 不再显示 Claude 订阅卡片
    expect(await page.getByText("Claude 订阅").count()).toBe(0);

    await page.locator(".ms-prov-item").filter({ hasText: "我的代理" }).click();
    const gpt = page.locator(".ms-mrow").filter({ hasText: "GPT X" });
    expect(await gpt.count()).toBe(1);
    const roster = gpt.getByRole("button", { name: "加入可用模型" });
    expect(await roster.getAttribute("aria-pressed")).toBe("false");
    await roster.click();
    await expect.poll(() => roster.getAttribute("aria-pressed")).toBe("true");

    await gpt.getByRole("button", { name: "配置模型" }).click();
    const dialog = page.getByRole("dialog", { name: "配置模型" });
    const image = dialog.getByRole("button", { name: "能看图", exact: true });
    expect(await image.getAttribute("aria-pressed")).toBe("true");
    await image.click();
    await expect.poll(() => image.getAttribute("aria-pressed")).toBe("false");
    await dialog.locator(".think-levels > .disclosure-row").click();
    const level = dialog.locator('input[title="留空则按服务商协议的默认值发送"]').first();
    await level.fill("off-value");
    await level.blur();
    await expect.poll(() => dialog.getByText("已保存思考档").isVisible()).toBe(true);
    await dialog.getByRole("button", { name: "保存", exact: true }).click();

    await page.evaluate(async () => {
      const load = new Function("return import('/src/store.ts')") as () => Promise<{ saveSettings: (patch: unknown) => Promise<boolean> }>;
      const store = await load();
      await store.saveSettings({ models: { conversation: { ref: "my-proxy/gpt-x", thinking: "off" } } });
    });
    await expect.poll(() => gpt.getByText("默认", { exact: true }).count()).toBe(1);
    expect(await gpt.getByRole("button", { name: "加入可用模型" }).count()).toBe(0);
  }, 90_000);
});
