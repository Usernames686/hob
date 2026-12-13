import { describe, expect, it, vi } from "vitest";
import { makeHob, call, text, type TestHob } from "./helpers.ts";
import { createApp } from "../src/http.ts";
import { Store } from "../src/store.ts";
import { nowBlock } from "../src/now.ts";
import type { Job } from "../../shared/types.ts";
import { currentRoundUsage, type WorkDetail, type WorkPage } from "../../shared/work.ts";
import { initialTemplate, templateDraft, templateFields, templateText } from "../../shared/work-templates.ts";

const at = "2025-01-05T00:00:00.000Z";
const job = (id: string, patch: Partial<Job> = {}): Job => ({
  id, assistantId: "hob", title: "周报 " + id, instruction: "写周报", createdAt: at, status: "done", endedAt: at,
  summary: "设计组试点", stats: { reads: 0, commands: 0, edits: 0 }, activity: [], ...patch,
});

async function client(hob: TestHob) {
  const app = createApp(hob.runtime, { home: hob.home });
  const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "test" }) });
  const headers = { "content-type": "application/json", cookie: login.headers.get("set-cookie")!.split(";")[0]! };
  const list = async (tab = "pending", page = 1): Promise<WorkPage> =>
    (await app.request("/api/work?tab=" + tab + "&page=" + page, { headers })).json();
  const detail = async (key: string): Promise<WorkDetail> =>
    (await app.request("/api/work/detail?key=" + encodeURIComponent(key), { headers })).json();
  const send = (key: string, action: string, revision?: string, note?: string) =>
    app.request("/api/work", { method: "POST", headers, body: JSON.stringify({ action, key, revision, note }) });
  const templates = (body?: object) => app.request("/api/work/templates", body
    ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
  return { app, list, detail, send, templates };
}

describe("我的事项", () => {
  it("只计入本轮用量，上一轮缺数据或累计数倒退时不猜测，验收保留当时的用量", async () => {
    const hob = makeHob({}, { memory: "off" });
    try {
      const api = await client(hob);
      const { store } = hob.runtime;
      const j = job("usage", { reviewRequested: true, usage: { input: 190, output: 60, cost: 0.104123 },
        durationMs: 53_000, model: "test/local", rounds: [{ status: "done", usage: { input: 160, output: 40, cost: 0.1 } }] });
      expect(currentRoundUsage({ ...j, rounds: [{ status: "done" }] })).toBeUndefined();
      expect(currentRoundUsage({ ...j, usage: { input: 3, output: 1, cost: 0 } })).toBeUndefined();
      store.saveJob(j);
      const { key } = (await api.list()).items[0];
      const detail = await api.detail(key);
      expect(detail).toMatchObject({ usage: { input: 30, output: 20, cost: 0.004123 }, durationMs: 53_000, model: "test/local" });
      expect((await api.send(key, "accept", detail.revision)).status).toBe(200);
      store.saveJob({ ...j, usage: { input: 230, output: 80, cost: 0.13 } });
      expect((await api.detail(key)).usage).toEqual(detail.usage);
    } finally { hob.close(); }
  });

  it("只允许从已验收的报告建模板，保存和删除带版本，不继承文件、审批和执行状态", async () => {
    const hob = makeHob({}, { memory: "off" });
    try {
      const { store } = hob.runtime;
      const api = await client(hob);
      const second = await client(hob);
      expect((await api.app.request("/api/work/templates")).status).toBe(401);
      store.saveJob(job("weekly", { reviewRequested: true, instruction: "根据 /a/in.txt 整理 /a/out.txt",
        inputs: ["/a/in.txt"], files: ["/a/out.txt"] }));
      const { key } = (await api.list()).items[0];
      const detail = await api.detail(key);
      const text = { ...initialTemplate(detail), name: " 周报 ", criteria: "给出 {{周期}} 的数据，附上 {{本次资料}}",
        approval: true, files: ["another"], result: "旧报告", assistantId: "other" };
      const cmd = { action: "save", key, text };
      expect((await api.templates(cmd)).status).toBe(409);
      expect((await api.send(key, "accept", detail.revision)).status).toBe(200);
      expect((await api.templates({ ...cmd, text: { ...text, name: " " } })).status).toBe(400);
      expect((await api.templates({ ...cmd, text: { ...text, instruction: "a".repeat(12001) } })).status).toBe(400);
      expect((await api.templates({ ...cmd, text: { ...text, criteria: Array.from({length: 13}, (_, i) => "{{x" + i + "}}").join("") } })).status).toBe(400);
      const [saved] = await (await api.templates(cmd)).json();
      expect(saved).toEqual({ key, revision: expect.any(String), updatedAt: expect.any(String), assistantId: "hob",
        name: "周报", instruction: "根据 {{本次资料}} 整理 {{本次资料}}", criteria: text.criteria });
      expect(templateFields(saved)).toEqual(["本次资料", "周期"]);
      expect(templateText(saved)?.name).toBe("周报");
      const draft = templateDraft(saved, new Map([["本次资料","{{周期}}$&"], ["周期","下周"]]), "要核对");
      expect(draft).toContain("根据 {{周期}}$& 整理 {{周期}}$&");
      expect(draft).toContain("给出 下周 的数据");
      expect(draft).toContain("要核对");
      expect(draft).toContain("另行向我确认");
      expect(await (await second.templates()).json()).toEqual([saved]);
      expect(new Store(hob.home).workTemplates()).toEqual([saved]);
      expect((await second.templates(cmd)).status).toBe(409);
      const edit = { ...cmd, revision: saved.revision, text: { ...text, name: "月报" } };
      const [updated] = await (await api.templates(edit)).json();
      expect(updated.name).toBe("月报");
      expect((await second.templates(edit)).status).toBe(409);
      expect((await second.templates({ action: "delete", key, revision: saved.revision })).status).toBe(409);
      expect(await (await second.templates({ action: "delete", key, revision: updated.revision })).json()).toEqual([]);
      expect(store.workSnapshot(key)?.item.decision).toBe("accepted");
      expect(hob.faux.state.callCount).toBe(0);
    } finally { hob.close(); }
  });

  it("旧失败超出 24 小时仍可处理，旧成果可验收，转交不重复，待审批只进原问题，待核对不重跑", async () => {
    const hob = makeHob({}, { memory: "off" });
    try {
      const { store } = hob.runtime;
      const { app, list, send, detail } = await client(hob);
      expect((await app.request("/api/work")).status).toBe(401);
      for (let i = 0; i < 61; i++) store.saveJob(job("job" + i, { status: i === 60 ? "failed" : "done" }));
      store.saveDelegation({ id: "d1", from: "hob", to: "hob", status: "interrupted", text: "转交", createdAt: at, jobIds: ["job60"] });
      store.saveRoutine({ id: "r1", name: "定时跟进", assistantId: "hob", schedules: [], active: false, stopReason: "unconfirmed", stoppedAt: at, runs: [], createdAt: at, instruction: "提醒" });
      store.saveApproval({ id: "a1", assistantId: "hob", source: "router", title: "数量", options: [], createdAt: at, status: "pending" });
      const rows = await list();
      expect(rows.counts).toEqual({ pending: 3, results: 60, handled: 0 });
      expect(rows.items.map(i => i.kind)).toEqual(["confirm", "verify", "issue"]);
      expect((await list("results", 3)).items).toHaveLength(10);
      const [a, r, j] = rows.items;
      expect((await send(a.key, "acknowledge", (await detail(a.key)).revision)).status).toBe(400);
      expect((await send(r.key, "continue", (await detail(r.key)).revision, "重跑")).status).toBe(400);
      expect((await send(r.key, "acknowledge", (await detail(r.key)).revision)).status).toBe(200);
      expect(store.routine(r.id)).toMatchObject({ active: false, stopReason: "unconfirmed", runs: [] });
      expect((await send(j.key, "read")).status).toBe(200);
      expect((await list()).items[1].readAt).toBeTruthy();
      expect((await send(j.key, "acknowledge", (await detail(j.key)).revision)).status).toBe(200);
      expect((await list()).items.map(i => i.id)).toEqual(["a1"]);
      expect(store.job(j.id)?.status).toBe("failed");
      store.saveJob(job(j.id, { status: "failed", rounds: [{ status: "failed", endedAt: at }] }));
      expect((await list()).items[1].key).not.toBe(j.key);
    } finally { hob.close(); }
  });

  it("已读与验收分离，快照跨实例保留，另一端重复提交不产生第二次决定，新轮次独立", async () => {
    const hob = makeHob({}, { memory: "off" });
    try {
      const api = await client(hob);
      const second = await client(hob);
      const { store, bus } = hob.runtime;
      const events: string[] = [];
      bus.subscribe(ev => events.push(ev.type));
      const before = job("report", { reviewRequested: true, rounds: [{ status: "done", summary: "全公司", endedAt: at, followUp: "修正范围" }] });
      store.saveJob(before);
      const { key } = (await api.list()).items[0];
      const detail = await api.detail(key);
      expect(detail).toMatchObject({ result: "设计组试点", previous: "全公司", feedback: "修正范围", item: { round: 1 } });
      await second.send(key, "read");
      expect((await api.list()).counts.pending).toBe(1);
      expect((await api.send(key, "accept", "stale")).status).toBe(409);
      expect((await api.send(key, "accept", detail.revision)).status).toBe(200);
      expect((await second.send(key, "accept", detail.revision)).status).toBe(200);
      expect((await second.send(key, "revise", detail.revision, "重做")).status).toBe(409);
      expect(events.filter(e => e === "work")).toHaveLength(2);
      expect((await second.list()).counts).toEqual({ pending: 0, handled: 1, results: 0 });
      const restarted = new Store(hob.home);
      expect(restarted.workReceipts()).toHaveLength(1);
      expect(restarted.workSnapshot(key)).toMatchObject({ item: { decision: "accepted" }, result: "设计组试点" });
      expect(restarted.job(before.id)).toEqual(before);
      store.saveJob({ ...before, rounds: [...before.rounds!, { status: "done", summary: before.summary }], summary: "新版" });
      expect((await api.detail(key)).result).toBe(before.summary);
      expect((await api.list()).items[0].round).toBe(2);
    } finally { hob.close(); }
  });

  it("同轮内容变化后拒绝旧决定，退回仅启动一轮，原报告和修改意见可对照", async () => {
    const hob = makeHob({}, { memory: "off" });
    try {
      const api = await client(hob);
      const { store, jobs, router } = hob.runtime;
      hob.faux.setResponses([call("report", { outcome: "done", result: "旧结论" }), text("报告已写好")]);
      hob.faux.appendResponses([text("已汇报。")]);
      const task = await jobs.start("hob", { title: "周报", instruction: "整理试点情况" });
      await jobs.waitIdle();
      await router.waitIdle("hob");
      const { key } = (await api.list()).items[0];
      const old = await api.detail(key);
      store.saveJob({ ...store.job(task.id)!, summary: "新结论" });
      expect((await api.send(key, "accept", old.revision)).status).toBe(409);
      const { revision } = await api.detail(key);
      expect((await api.send(key, "revise", revision, " ")).status).toBe(400);
      hob.faux.setResponses([call("report", { outcome: "done", result: "仅设计组参与" }), text("已修改")]);
      hob.faux.appendResponses([text("已汇报。")]);
      const requests = await Promise.all([1, 2].map(() => api.send(key, "revise", revision, "只改结论")));
      expect(requests.map(r => r.status).sort()).toEqual([202, 409]);
      await jobs.waitIdle();
      await router.waitIdle("hob");
      expect(store.job(task.id)?.rounds).toHaveLength(1);
      const next = (await api.list()).items[0];
      expect(next.key).not.toBe(key);
      expect(next.workId).toBe(old.item.workId);
      const result = await api.detail(next.key);
      expect(result).toMatchObject({ previous: "新结论", result: "仅设计组参与" });
      expect(result.feedback).toContain("只改结论");
      expect((await api.send(key, "accept", revision)).status).toBe(409);
    } finally { hob.close(); }
  });

  it("预热后首页加载、事项列表及模型近况都不扫描历史任务正文", async () => {
    const hob = makeHob({}, { memory: "off" });
    try {
      const { store, router } = hob.runtime;
      const api = await client(hob);
      store.saveJob(job("old"));
      store.saveJob(job("queued", { status: "queued", endedAt: undefined }));
      store.saveJob(job("fresh", { createdAt: new Date().toISOString(), endedAt: new Date().toISOString() }));
      store.jobs();
      store.pendingApprovals();
      const approvals = vi.spyOn(store, "approvals");
      const scan = vi.spyOn(store, "jobs");
      const read = vi.spyOn(store, "job");
      expect(await api.list("results")).toMatchObject({ counts: { results: 2 } });
      expect(nowBlock(hob.runtime, "hob")).toContain("周报 queued");
      expect(read).not.toHaveBeenCalled();
      expect(router.bootstrap().jobs.map(j => j.id)).toEqual(["queued", "fresh"]);
      expect(read.mock.calls.flat()).not.toContain("old");
      expect(scan).not.toHaveBeenCalled();
      expect(approvals).not.toHaveBeenCalled();
    } finally { hob.close(); }
  });
});
