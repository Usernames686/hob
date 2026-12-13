import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import type { Browser, Page } from "playwright-core";
import { SETTINGS_SECTIONS } from "../src/route.ts";
import { launchTestBrowser } from "./browser.ts";

let server: ViteDevServer;
let browser: Browser;
let base: string;
let cacheDir: string;

beforeAll(async () => {
  cacheDir = mkdtempSync(join(tmpdir(), "hob-settings-vite-"));
  server = await createServer({ cacheDir, server: { port: 0, host: "127.0.0.1" } });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === "string") throw new Error("测试服务器没有端口");
  base = "http://127.0.0.1:" + address.port;
  browser = await launchTestBrowser();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cacheDir) rmSync(cacheDir, { recursive: true, force: true });
});

async function openSettings(width: number, lang = "zh-CN") {
  const page = await browser.newPage({
    viewport: { width, height: 800 }, locale: lang, reducedMotion: "reduce",
    isMobile: width < 768, hasTouch: width < 768,
  });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base + "/?mock=1&scene=home-attention&lang=" + lang + (lang === "en" ? "&dark=1" : "") + "#/settings");
  await page.getByRole("searchbox").waitFor();
  return { page, errors };
}

async function fits(page: Page) {
  const tooWide = await page.locator(".settings-page, .setmain, .setnav-scroll, .settings-links, .ms-top-right, .mline, .pref-block").evaluateAll(items =>
    items.filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map(el => [el.className, el.clientWidth, el.scrollWidth]));
  expect(tooWide, page.url()).toEqual([]);
}

it("桌面搜索直达折叠项和默认模型，重复搜索、清除、无结果均可用", async () => {
  const { page, errors } = await openSettings(1360);
  try {
    const search = page.getByRole("searchbox");
    const go = async (term: string) => { await search.fill(term); await search.press("Enter"); };
    const proxy = page.getByLabel("代理地址", { exact: true });
    expect(await proxy.isVisible()).toBe(false);
    await go("代理");
    await proxy.waitFor();
    expect(await search.inputValue()).toBe("");
    await page.locator('[data-setting="proxy"] summary').click();
    await go("proxy");
    await proxy.waitFor();
    await go("称呼");
    const name = page.getByLabel("称呼", { exact: true });
    await name.fill("示例作者");
    await name.blur();
    await page.locator('[data-setting="profile"] summary').getByText(/示例作者/).waitFor();
    await search.fill("示例作者");
    await page.getByText("没有匹配的设置项").waitFor();
    await search.press("Escape");
    expect(await search.inputValue()).toBe("");
    await go("密码");
    await page.getByLabel("旧密码", { exact: true }).waitFor();
    await go("默认模型");
    await page.locator(".ms-defaults-wrap .mline").first().waitFor();
    expect(page.url()).toMatch(/#\/settings\/models$/);
    expect(await page.locator('nav [aria-current="page"]').innerText()).toBe("模型服务");
    await go("API key");
    await page.locator(".ms-sidebar").waitFor();
    expect(page.url()).toMatch(/#\/settings\/providers$/);
    await go("个人信息");
    expect(await name.inputValue()).toBe("示例作者");
    await fits(page);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
}, 60_000);

it("手机保留搜索和展开状态，主题、配色、时区及任务表单可操作", async () => {
  const { page, errors } = await openSettings(390);
  try {
    const back = () => page.getByRole("button", { name: "返回", exact: true }).click();
    const nav = page.getByRole("navigation");
    const search = page.getByRole("searchbox");
    expect(await nav.locator(".settings-link:not(.settings-more)").count()).toBe(9);
    expect(await nav.locator(".update-dot").isVisible()).toBe(true);
    await search.fill("向量");
    await nav.getByText("知识库", { exact: true }).click();
    await page.getByText("向量模型", { exact: true }).waitFor();
    await back();
    expect(await search.inputValue()).toBe("向量");
    await page.getByRole("button", { name: "清除搜索" }).click();
    expect(await nav.locator(".settings-extra .settings-link").count()).toBe(4);
    await nav.getByText("通用设置").click();
    await page.getByRole("radio", { name: "深色" }).check();
    await page.getByRole("radio", { name: "海盐" }).check();
    await expect.poll(() => page.locator("html").getAttribute("data-palette")).toBe("ocean");
    expect(await page.locator("html.dark").count()).toBe(1);
    const zone = page.getByRole("combobox", { name: "时区" });
    await zone.fill("Berlin");
    await zone.press("ArrowDown");
    await zone.press("Enter");
    expect(await zone.inputValue()).toBe("Europe/Berlin");
    await zone.fill("Invalid/Zone");
    await zone.blur();
    await page.getByText("时区无效，请从列表中选择。").waitFor();
    expect(await zone.inputValue()).toBe("Europe/Berlin");
    await zone.fill("Shanghai");
    await page.getByRole("option", { name: "Asia/Shanghai" }).tap();
    await expect.poll(() => zone.inputValue()).toBe("Asia/Shanghai");
    await fits(page);
    await back();
    await search.fill("并发");
    await search.press("Enter");
    const parallel = page.getByLabel("最大并行任务数");
    await parallel.click();
    await page.getByRole("option", { name: "4", exact: true }).click();
    const timeout = page.getByLabel("助手回复", { exact: true });
    await timeout.fill("0");
    await timeout.blur();
    await page.getByText("请输入 1 至 1440 之间的整数。").waitFor();
    await expect.poll(() => timeout.inputValue()).toBe("6");
    await timeout.fill("8");
    await timeout.blur();
    await back();
    await search.press("Escape");
    await nav.getByText("最多并行 4 个").waitFor();
    await nav.getByText("通用设置").click();
    expect(await zone.inputValue()).toBe("Asia/Shanghai");
    expect(errors).toEqual([]);
  } finally { await page.close(); }
}, 60_000);

it("320 像素英文深色界面可逐页访问设置，模型控件不遮挡标签", async () => {
  const { page, errors } = await openSettings(320, "en");
  try {
    const nav = page.locator("nav");
    await nav.getByRole("button", { name: /More features/ }).click();
    const links = nav.locator(".settings-link:not(.settings-more)");
    const visited = new Set<string>();
    const count = await links.count();
    await fits(page);
    for (let i = 0; i < count; i++) {
      await links.nth(i).tap();
      await page.locator("main .setintro").waitFor({ state: "attached" });
      await fits(page);
      const section = page.url().split("/").at(-1)!;
      visited.add(section);
      if (section === "providers") {
        await page.getByRole("radio", { name: /Defaults/ }).tap();
        await page.locator(".ms-defaults-wrap .mline").first().waitFor();
        visited.add(page.url().split("/").at(-1)!);
        await fits(page);
        expect(await page.locator(".ms-defaults-wrap .mline").evaluateAll(rows => rows.every(row =>
          row.querySelector(".k")!.getBoundingClientRect().bottom <= row.querySelector(".vals")!.getBoundingClientRect().top
        ))).toBe(true);
      }
      await page.locator(".sethead button").tap();
      await nav.waitFor();
    }
    expect([...visited].sort()).toEqual([...SETTINGS_SECTIONS].sort());
    expect(errors).toEqual([]);
  } finally { await page.close(); }
}, 90_000);
