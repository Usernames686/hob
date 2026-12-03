import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, JobStep } from "../../shared/types.ts";
import { issueCookie } from "../src/auth.ts";
import { createApp } from "../src/http.ts";
import { JobManager } from "../src/jobs.ts";
import { call, makeHob, text, type TestHob } from "./helpers.ts";

const at = "2026-01-01T00:00:00.000Z";
function job(id: string, status: Job["status"], extra: Partial<Job> = {}): Job {
  return { id, title: id, instruction: `完成 ${id}`, assistantId: "hob", status, createdAt: at,
    stats: { reads: 0, commands: 0, edits: 0 }, activity: [], ...extra };
}

describe("排队任务的补充与恢复", () => {
  let hob: TestHob;
  beforeEach(() => {
    hob = makeHob({}, { memory: "off", settings: { work: { maxJobs: 1 } } });
    vi.spyOn(hob.runtime.scriptTools, "start").mockResolvedValue(undefined);
    vi.spyOn(hob.runtime.router, "event").mockResolvedValue(false);
  });
  afterEach(() => { hob.close(); vi.restoreAllMocks(); });

  it("HTTP 连续补充和开会话期间的补充都进第一次模型调用，过程逐条确认", async () => {
    const { store, jobs, bus, config, pi } = hob.runtime;
    const remember = vi.spyOn(hob.runtime.router, "remember").mockResolvedValue(undefined);
    const blocker = job("占名额", "running");
    store.saveJob(blocker);
    const created = await jobs.start("hob", { title: "做总结", instruction: "原任务", files: ["/tmp/input.txt"] });
    const events: JobStep[] = [];
    bus.subscribe((ev) => { if (ev.type === "job_step" && ev.jobId === created.id && ev.step.from === "user") events.push(ev.step); });
    const app = createApp(hob.runtime, { home: hob.home });
    const headers = { cookie: `hob=${issueCookie(config)}`, "content-type": "application/json" };
    const path = `/api/jobs/${created.id}`;
    const reply = (text: string) => app.request(path + "/reply", { method: "POST", headers, body: JSON.stringify({ text }) });
    expect(store.job(created.id)?.status).toBe("queued");
    expect((await reply("要求甲")).status).toBe(200);
    expect((await reply("要求甲")).status).toBe(200);
    const pending = jobs.transcript(created.id);
    expect(pending).toEqual(events);
    expect(new Set(pending.map((step) => step.id)).size).toBe(2);
    expect(pending.map((step) => [step.text, step.queued])).toEqual([["要求甲", true], ["要求甲", true]]);
    expect((await (await app.request(path + "/transcript", { headers })).json()).steps).toEqual(pending);

    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const open = pi.open.bind(pi);
    vi.spyOn(pi, "open").mockImplementationOnce(async (options) => {
      entered.resolve(); await release.promise;
      return open(options);
    });
    let firstInput = "";
    hob.faux.setResponses([(ctx) => { firstInput = JSON.stringify(ctx.messages); return call("report", { outcome: "done", result: "完成" }); }, text("好")]);
    store.saveJob({ ...blocker, status: "done" });
    jobs.pump();
    await entered.promise;
    try {
      expect(store.job(created.id)?.status).toBe("running");
      expect((await reply("开会话时补充")).status).toBe(200);
      await jobs.reply(created.id, "最后一条", "router");
      expect(remember).toHaveBeenCalledTimes(3);
      expect(jobs.transcript(created.id)).toEqual(events);
      expect(store.job(created.id)?.pendingReplies?.map((r) => r.text)).toEqual(["要求甲", "要求甲", "开会话时补充", "最后一条"]);
    } finally { release.resolve(); }
    await jobs.waitIdle();
    expect(store.job(created.id)?.status).toBe("done");
    expect(firstInput).toMatch(/原任务.*input\.txt.*要求甲.*要求甲.*开会话时补充.*最后一条/s);
    expect(firstInput.match(/要求甲/g)).toHaveLength(2);
    expect(store.job(created.id)?.pendingReplies).toBeUndefined();
    const read = jobs.transcript(created.id).filter((step) => step.from === "user");
    expect(read.map((step) => step.text)).toEqual(["要求甲", "要求甲", "开会话时补充", "最后一条"]);
    expect(read.some((step) => step.queued)).toBe(false);
    expect(events.filter((step) => !step.queued).map((step) => step.id)).toEqual(read.map((step) => step.id));
  });

  it("已结束任务续做与并发补充只开一轮，换管理器后原会话按顺序收到全部要求", async () => {
    const { jobs, store, router } = hob.runtime;
    hob.faux.setResponses([call("report", { outcome: "done", result: "第一轮结果" }), text("好")]);
    const original = await jobs.start("hob", { title: "原任务", instruction: "第一轮说明" });
    await jobs.waitIdle();
    expect(store.job(original.id)?.status).toBe("done");
    store.saveJob(job("占名额", "running"));
    await Promise.all([jobs.reply(original.id, "接着统计", "router"), jobs.reply(original.id, "按地区分"), jobs.reply(original.id, "保留小数")]);
    const pending = jobs.transcript(original.id).filter((step) => step.queued);
    expect(pending.map((step) => step.text)).toEqual([expect.stringMatching(/「Hob」接着说.*接着统计/), "按地区分", "保留小数"]);
    expect(store.job(original.id)).toMatchObject({ status: "queued", rounds: [{ followUp: "接着统计" }] });
    const recovered = new JobManager(hob.runtime);
    recovered.recover();
    expect(store.job(original.id)?.status).toBe("queued");
    expect(recovered.transcript(original.id).filter((step) => step.queued)).toEqual(pending);
    let firstInput = "";
    hob.faux.setResponses([(ctx) => { firstInput = JSON.stringify(ctx.messages); return call("report", { outcome: "done", result: "续做完成" }); }, text("好")]);
    // report 等工具从 runtime 取当前的管理器，和服务重启后一样。
    hob.runtime.jobs = recovered;
    recovered.pump();
    await recovered.waitIdle();
    expect(firstInput).toMatch(/第一轮说明.*第一轮结果.*接着统计.*按地区分.*保留小数/s);
    expect(store.job(original.id)).toMatchObject({ status: "done", summary: "续做完成" });
    expect(store.job(original.id)?.pendingReplies).toBeUndefined();
    expect(recovered.transcript(original.id).filter((step) => step.queued)).toEqual([]);
    expect(router.items("hob").items.filter((item) => item.kind === "job" && item.jobId === original.id)).toHaveLength(2);
  });

  it("不能受理的回复及续做写卡片失败都不写入助手上下文", async () => {
    const { jobs, store, router, config } = hob.runtime;
    const remember = vi.spyOn(router, "remember");
    const old = job("旧任务", "done", { summary: "旧结果" });
    store.saveJob(old);
    vi.spyOn(router, "addItem").mockRejectedValueOnce(new Error("写入失败"));
    await expect(jobs.reply(old.id, "续做")).rejects.toThrow("写入失败");
    expect(store.job(old.id)).toEqual(old);
    store.saveJob(job("没有会话", "waiting"));
    const app = createApp(hob.runtime, { home: hob.home });
    const res = await app.request("/api/jobs/" + encodeURIComponent("没有会话") + "/reply", {
      method: "POST", headers: { cookie: `hob=${issueCookie(config)}`, "content-type": "application/json" }, body: JSON.stringify({ text: "要求" }),
    });
    expect(res.status).toBe(409);
    expect(remember).not.toHaveBeenCalled();
  });

  it("开会话时停止再续做，上一轮的补充和迟到的错误都不影响新一轮", async () => {
    const { store, jobs, pi, router } = hob.runtime;
    const target = job("t-stop", "queued", { instruction: "原始任务说明" });
    store.saveJob(target);
    jobs.recover();
    const opening = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const open = vi.spyOn(pi, "open").mockImplementationOnce(async () => {
      opening.resolve();
      await cancelled.promise;
      throw new Error("旧会话打开失败");
    });
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    try {
      jobs.pump();
      await opening.promise;
      await jobs.reply(target.id, "上一轮的要求", "router");
      await jobs.stop(target.id);
      expect(store.job(target.id)?.pendingReplies).toBeUndefined();
      expect(jobs.transcript(target.id)).toEqual([]);
      let input = "";
      hob.faux.setResponses([async (ctx) => {
        input = JSON.stringify(ctx.messages);
        entered.resolve();
        await finish.promise;
        return call("report", { outcome: "done", result: "已续做" });
      }, text("好")]);
      await jobs.reply(target.id, "这次的要求", "router");
      await entered.promise;
      cancelled.resolve();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(store.job(target.id)?.status).toBe("running");
      expect(input).toMatch(/原始任务说明.*这次的要求/s);
      expect(input).not.toContain("上一轮的要求");
      const { session } = await open.mock.results.at(-1)!.value;
      const before = store.job(target.id)?.pendingReplies;
      vi.spyOn(session.agent, "steer").mockImplementationOnce(() => { throw new Error("引擎拒绝插话"); });
      const remember = vi.spyOn(router, "remember");
      await expect(jobs.reply(target.id, "未受理")).rejects.toThrow("引擎拒绝插话");
      expect(remember).not.toHaveBeenCalled();
      expect(jobs.transcript(target.id).some((step) => step.queued)).toBe(false);
      expect(store.job(target.id)?.pendingReplies).toEqual(before);
    } finally {
      cancelled.resolve();
      finish.resolve();
      await jobs.waitIdle();
    }
    expect(store.job(target.id)).toMatchObject({ status: "done", summary: "已续做" });
  });

  it("恢复时级联处理失败和缺失的前置，清掉回顾、过期任务审批，保留可执行队列", () => {
    const { jobs, store } = hob.runtime;
    const data = [
      job("A", "running", { sediment: { status: "running" } }), job("等待答复", "waiting"),
      job("受阻", "stuck"), job("失败", "failed"), job("停止", "stopped"), job("完成", "done", { sediment: { status: "running" } }),
      job("C", "queued", { after: ["B"], createdAt: "2025-01-01" }), job("B", "queued", { after: ["完成", "A"] }),
      ...["受阻", "失败", "停止", "不存在"].map((id) => job("等" + id, "queued", { after: [id] })),
      job("能跑", "queued", { after: ["完成"], sediment: { status: "running" } }), job("能等", "queued", { after: ["能跑"] }),
    ];
    for (const value of data) store.saveJob(value);
    for (const source of ["job", "router"] as const) store.saveApproval({ id: source, source, title: "问题", assistantId: "hob", options: [], status: "pending", createdAt: at });
    const pump = vi.spyOn(jobs, "pump");
    jobs.recover();
    expect(pump).not.toHaveBeenCalled();
    const endedAt = store.job("A")!.endedAt;
    expect(endedAt).toEqual(expect.any(String));
    for (const id of ["A", "等待答复"]) expect(store.job(id)).toMatchObject({ status: "failed", endedAt, statusReason: "Hob 重启，任务中断" });
    for (const [id, before] of [["B", "A"], ["C", "B"], ...["受阻", "失败", "停止", "不存在"].map((id) => ["等" + id, id])]) {
      expect(store.job(id)).toMatchObject({ status: "stuck", endedAt, statusReason: `前置任务「${before}」未完成` });
    }
    for (const id of ["A", "完成", "能跑"]) expect(store.job(id)?.sediment).toBeUndefined();
    for (const id of ["能跑", "能等"]) expect(store.job(id)?.status).toBe("queued");
    expect(store.approval("job")?.status).toBe("expired");
    expect(store.approval("router")?.status).toBe("pending");
    expect(hob.faux.state.callCount).toBe(0);
  });
});
