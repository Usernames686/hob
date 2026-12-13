import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import type { Browser } from "playwright-core";
import { launchTestBrowser } from "./browser.ts";

let server: ViteDevServer;
let browser: Browser;
let base: string;
let cacheDir: string;

beforeAll(async () => {
  cacheDir = mkdtempSync(join(tmpdir(), "hob-collab-vite-"));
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

it("白板冲突保留草稿，另存副本不会覆盖另一位编辑者的内容", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  try {
    await page.goto(base + "/?mock=1&scene=readme-group-now&lang=zh-CN");
    await page.locator(".sidebar-tabs").getByText("白板").click();
    await page.getByText("新建文档", { exact: true }).click();
    const panel = page.locator(".artifact-page").last();
    const button = (name: string) => panel.getByRole("button", { name, exact: true });
    await panel.getByPlaceholder("例如：方案.md").fill("提案.md");
    await panel.locator("textarea").fill("初稿");
    await button("保存").click();
    await button("编辑").click();
    await panel.locator("textarea").fill("我的草稿");

    // 同一个 mock 后端里模拟另一位编辑者在此时提交。
    await page.evaluate(`import("/src/store.ts").then(async store => {
      const id = store.getState().gsel;
      const doc = await store.getGroupArtifact(id, "提案.md");
      await store.saveGroupArtifact(id, doc.name, { content: "他人更新", expectedVersion: doc.version, expectedRevision: doc.revision });
    })`);
    await button("保存").click();
    await button("另存为副本").click();
    expect(await panel.locator("textarea").inputValue()).toBe("我的草稿");
    expect(await panel.getByPlaceholder("例如：方案.md").inputValue()).toBe("提案-副本.md");
    await button("另存为副本").click();
    await panel.locator(".artifact-body").getByText("我的草稿").waitFor();
    expect(await page.evaluate(`import("/src/store.ts").then(async store => {
      const id = store.getState().gsel;
      const doc = await store.getGroupArtifact(id, "提案.md");
      return [doc.version, doc.content];
    })`)).toEqual([2, "他人更新"]);
  } finally { await page.close(); }
}, 90_000);

it("未订阅通知的手机只在列表内引导，聊天审批、输入和发送都能直接点到", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "zh-CN", isMobile: true, hasTouch: true });
  try {
    await page.goto(base + "/?mock=1&scene=readme-mobile-list&lang=zh-CN");
    const prompt = page.locator(".mlist .push-prompt");
    await prompt.waitFor();
    expect(await prompt.evaluate((el) => getComputedStyle(el).position)).toBe("static");
    await page.goto(base + "/?mock=1&scene=readme-mobile-chat&lang=zh-CN");
    const chat = page.locator(".mpane.chat");
    await chat.getByRole("button", { name: "暂不发送" }).waitFor();
    await chat.locator("textarea.ta").fill("继续");
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
      await page.setViewportSize(viewport);
      for (const control of [chat.getByText("发送", { exact: true }), chat.getByText("暂不发送"), chat.locator("textarea.ta"), chat.locator(".sendbtn")]) {
        await control.click({ trial: true, timeout: 5_000 });
      }
    }
  } finally { await page.close(); }
}, 90_000);

it("定时已有早上九点时可添加另一时间，取消或重复提交不会更改原计划", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  try {
    await page.goto(base + "/?mock=1&scene=routine-once&lang=zh-CN");
    const times = page.locator(".sidebar-page-routine .when").last();
    await times.waitFor();
    await page.evaluate('import("/src/store.ts").then(store => store.openRoutine("r-daily"))');
    const schedules = () => page.evaluate('import("/src/store.ts").then(store => store.getState().routines.find(r => r.id === "r-daily").schedules)');
    const button = (name: string) => times.getByRole("button", { name, exact: true });
    await times.getByText(/每天.*09:00/).waitFor();
    await button("添加执行时间").click();
    await button("取消").click();
    expect(await schedules()).toEqual(["0 9 * * *"]);
    await button("添加执行时间").click();
    await button("完成").click();
    await page.getByText("这个执行时间已存在", { exact: true }).waitFor();
    expect(await schedules()).toEqual(["0 9 * * *"]);
    await times.locator('input[type="time"]').fill("10:30");
    await button("完成").click();
    await times.getByText(/每天.*10:30/).waitFor();
    expect(await schedules()).toEqual(["0 9 * * *", "30 10 * * *"]);
  } finally { await page.close(); }
}, 90_000);

it("桌面和手机从首页处理成果，切换差异和原文，验收后按轮查看记录，失败可以指定续做", async () => {
  for (const [width, height] of [[1360, 850], [390, 844], [320, 640]]) {
    const mobile = width < 768;
    const page = await browser.newPage({ viewport: { width, height }, locale: "zh-CN", isMobile: mobile, hasTouch: mobile });
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(6500);
    try {
      await page.goto(base + "/?mock=1&scene=home-attention&lang=zh-CN");
      const inbox = page.locator(".wi-entry:visible").first();
      await inbox.click();
      const panel = page.locator(".wi-dialog");
      const button = (name: string) => panel.getByRole("button", { name, exact: true });
      const choose = async (title: string) => panel.locator(".wi-list").getByText(title, { exact: true }).click();
      await choose("产品试点周报");
      await panel.locator(".wi-diff .added").first().waitFor();
      expect(await panel.locator(".wi-diff").innerText()).toContain("目前仅设计组");
      await button("上轮原文").click();
      expect(await panel.locator(".wi-report").innerText()).toContain("全公司开放");
      await button("读全文").click();
      expect(await panel.locator(".wi-report").innerText()).not.toContain("全公司开放");
      await button("退回修改").click();
      expect(await button("提交修改意见").isDisabled()).toBe(true);
      await panel.locator("textarea").fill("只改结论");
      await button("取消").click();
      await button("验收本轮").click();
      await panel.getByText("已验收本轮成果", { exact: true }).waitFor();
      await panel.getByRole("button", { name: /已处理 1/ }).click();
      await choose("产品试点周报");
      await panel.getByText(/已保存验收时的报告文本/).waitFor();
      expect(await button("验收本轮").count()).toBe(0);
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (mobile) await button("返回事项列表").click();
      await panel.getByRole("button", { name: /待我处理/ }).click();
      await choose("导出访谈纪要");
      await button("指定续做步骤").click();
      await panel.locator("textarea").fill("保留草稿，只重试导出");
      await button("确认续做").click();
      await panel.getByText("已交给原任务继续处理", { exact: true }).waitFor();
      await button("关闭").click();
      await panel.waitFor({ state: "detached" });
      expect(await page.evaluate('import("/src/store.ts").then(s => s.getState().jobs["demo-export"].rounds.at(-1).followUp)')).toBe("保留草稿，只重试导出");
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }
}, 90_000);

it("模板从已验收的成果创建，只把填好的预览放入草稿", async () => {
  for (const [width, height] of [[1360, 850], [320, 640]]) {
    const mobile = width < 768;
    const page = await browser.newPage({ viewport: { width, height }, locale: "zh-CN", isMobile: mobile, hasTouch: mobile, colorScheme: mobile ? "dark" : "light" });
    page.setDefaultTimeout(6500);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    try {
      await page.goto(base + "/?mock=1&scene=home-attention&lang=zh-CN");
      await page.locator(".wi-entry:visible").first().click();
      const panel = page.locator(".wi-dialog");
      const button = (name: string) => panel.getByRole("button", { name, exact: true });
      const choose = async (title: string) => panel.locator(".wi-list").getByText(title, { exact: true }).click();
      await choose("产品试点周报");
      await button("验收本轮").click();
      await panel.getByRole("button", { name: /已处理 1/ }).click();
      await choose("产品试点周报");
      await button("保存为模板").click();
      expect(await panel.getByLabel("任务要求").inputValue()).toContain("整理本周试点情况");
      await panel.getByLabel("模板名称").fill("每周试点简报");
      await panel.getByLabel("任务要求").fill("整理 {{周期}} 试点情况。");
      await panel.getByLabel("验收标准").fill("核实 {{周期}} 的数据来源。");
      await button("保存模板").click();
      await panel.getByText("模板已保存").waitFor();
      if (mobile) await button("返回事项列表").click();
      await button("模板").click();
      await choose("每周试点简报");
      expect(await button("填入草稿").isDisabled()).toBe(true);
      await panel.getByLabel("周期", { exact: true }).fill("下周");
      await panel.getByLabel("本次补充").fill("附上统计口径");
      const preview = await panel.locator(".wi-preview").textContent();
      expect(preview).toContain("核实 下周 的数据来源。");
      expect(preview).not.toContain("目前仅设计组");
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await button("填入草稿").click();
      await panel.waitFor({ state: "detached" });
      expect(await page.locator("textarea.ta:visible").first().inputValue()).toBe(preview);
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }
}, 90_000);

it("手机离开摘要优先展示异常，能先展开或只确认当前显示的五条", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, locale: "zh-CN", isMobile: true, hasTouch: true });
  page.setDefaultTimeout(7500);
  try {
    await page.goto(base + "/?mock=1&scene=home-attention&lang=zh-CN");
    await page.locator(".wi-entry:visible").first().waitFor();
    const seed = (round: number) => page.evaluate(`import("/src/store.ts").then(store => {
      const n = ${round};
      const s = store.getState();
      const owner = { ...s.assistants[0], id: "digest", primary: false, unread: 7, readAt: undefined };
      Object.assign(s, { jobs: {}, delegations: {}, groups: [], assistantTopics: [], assistants: [owner] });
      for (let i = 0; i < 7; i++) {
        const at = new Date(Date.now() - 1000 * (i + 1)).toISOString();
        store.applyEvent({ type: "job", job: { id: "digest-" + n + "-" + i, assistantId: owner.id, title: "报告 " + i,
          status: i === 6 ? "failed" : "done", summary: "完成", statusReason: i === 6 ? "导出失败" : undefined,
          createdAt: at, endedAt: at, instruction: "整理", activity: [], stats: { reads: 0, commands: 0, edits: 0 } } });
      }
    })`);
    await seed(1);
    const section = page.locator(".away-digest:visible");
    const rows = section.locator(".away-row");
    await section.getByText(/共 7 条 · 1 条需跟进/).waitFor();
    expect(await rows.count()).toBe(5);
    expect(await rows.first().innerText()).toContain("导出失败");
    await section.getByText("再显示 2 条").click();
    expect(await rows.count()).toBe(7);
    await section.getByText("知道了").click();
    expect(await rows.count()).toBe(0);
    await seed(2);
    await section.getByText("知道了").click();
    expect(await rows.count()).toBe(2);
    expect(await rows.first().innerText()).toContain("报告 4");
  } finally { await page.close(); }
}, 90_000);
