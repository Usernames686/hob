import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { JOB_REPLY_TYPE } from "../src/transcript.ts";
import type { Job } from "../../shared/types.ts";
import { issueCookie } from "../src/auth.ts";
import { createApp } from "../src/http.ts";
import { JobManager } from "../src/jobs.ts";
import { call, makeHob, text, type TestHob } from "./helpers.ts";

describe("interrupted job recovery and resume", () => {
  let hob: TestHob;
  beforeEach(() => {
    hob = makeHob({}, { memory: "off", settings: { work: { maxJobs: 1 } } });
    vi.spyOn(hob.runtime.router, "event").mockResolvedValue(false);
    vi.spyOn(hob.runtime.scriptTools, "start").mockResolvedValue(undefined);
  });
  afterEach(() => hob.close());

  function seed(id: string, status: Job["status"], extra: Partial<Job> = {}) {
    const { store } = hob.runtime;
    const job: Job = { id, assistantId: "hob", title: id, instruction: "继续整理这些文件", status, cwd: store.workDir(id),
      createdAt: new Date().toISOString(), activity: [], stats: { reads: 0, commands: 0, edits: 0 }, ...extra };
    store.saveJob(job);
    return job;
  }
  function post(id: string, body?: string) {
    return createApp(hob.runtime, { home: hob.home }).request("/api/jobs/" + id + "/resume", {
      method: "POST", headers: { cookie: "hob=" + issueCookie(hob.runtime.config), "content-type": "application/json" }, body,
    });
  }

  it("marks only running and waiting jobs as interrupted, preserving queued work across restarts", async () => {
    const pending = { id: "q", at: new Date().toISOString(), text: "排队时交代的事" };
    seed("running", "running");
    seed("waiting", "waiting");
    const queued = seed("queued", "queued", { pendingReplies: [pending] });
    const failed = seed("failed", "failed");
    for (let i = 0; i < 2; i++) await new JobManager(hob.runtime).recover();
    for (const id of ["running", "waiting"]) expect(hob.runtime.store.job(id)).toMatchObject({
      status: "failed", interruptedByRestart: true, statusReason: "Hob 重启，任务中断", endedAt: expect.any(String),
    });
    expect(hob.runtime.store.job("queued")).toEqual(queued);
    expect(hob.runtime.store.job("failed")).toEqual(failed);
  });

  it("POST with an empty body continues the persisted worker session in a new round", async () => {
    const { runtime } = hob;
    const job = seed("t-resume", "running");
    const { session } = await runtime.pi.open({ file: runtime.store.workerFile(job.id), cwd: job.cwd!, model: "hob-faux/faux-1",
      thinking: "off", systemPrompt: () => "测试", tools: [], customTools: [] });
    try {
      hob.faux.setResponses([text("已整理第一份文件")]);
      await session.prompt(job.instruction);
    } finally { session.dispose(); }
    runtime.jobs = new JobManager(runtime);
    await runtime.jobs.recover();
    const interrupted = runtime.store.job(job.id)!;
    expect(interrupted.interruptedByRestart).toBe(true);
    let input = "";
    hob.faux.setResponses([(ctx) => {
      input = JSON.stringify(ctx.messages);
      return call("report", { outcome: "done", result: "剩余文件已整理好" });
    }, text("好")]);
    const response = await post(job.id);
    expect(response.status).toBe(202);
    const resumed = (await response.json()).job;
    expect(resumed).toMatchObject({ id: job.id, cwd: job.cwd, rounds: [{
      status: "failed", statusReason: interrupted.statusReason, followUp: expect.stringMatching(/服务重启.*已有的改动.*report/),
    }] });
    expect(resumed.interruptedByRestart).toBeUndefined();
    await runtime.jobs.waitIdle();
    expect(input).toMatch(/已整理第一份文件.*服务重启.*report/s);
    expect(runtime.store.job(job.id)).toMatchObject({ status: "done", summary: "剩余文件已整理好" });
    expect(runtime.store.job(job.id)?.interruptedByRestart).toBeUndefined();
    expect(runtime.router.items("hob").items).toContainEqual(expect.objectContaining({ kind: "job", jobId: job.id, round: 1 }));
  });

  it.each(["before open", "partial delivery", "after delivery"] as const)("delivers each pending reply ID once across restarts (%s)", async crash => {
    const { runtime } = hob;
    const at = new Date().toISOString();
    const pending = ["one", "two"].map(id => ({ at, id, text: "相同补充" }));
    const job = seed("interrupted", "running", { pendingReplies: pending });
    const file = runtime.store.workerFile(job.id);
    const written = crash === "before open" ? 0 : crash === "partial delivery" ? 1 : 2;
    if (written) {
      const { session } = await runtime.pi.open({ file, cwd: job.cwd!, model: "hob-faux/faux-1",
        thinking: "off", systemPrompt: () => "测试", tools: [], customTools: [] });
      try {
        hob.faux.setResponses([text("记下了")]);
        for (const reply of pending.slice(0, written)) {
          await session.sendCustomMessage({ customType: JOB_REPLY_TYPE, display: false, content: reply.text, details: reply.id }, { deliverAs: "nextTurn" });
        }
        await session.prompt(job.instruction);
      } finally { session.dispose(); }
    }
    for (let i = 0; i < 2; i++) {
      runtime.jobs = new JobManager(runtime);
      await runtime.jobs.recover();
      expect(runtime.store.job(job.id)?.pendingReplies ?? []).toEqual(pending.slice(written));
    }
    let input = "";
    hob.faux.setResponses([(ctx) => { input = JSON.stringify(ctx.messages); return call("report", { outcome: "done", result: "完成" }); }, text("好")]);
    await runtime.jobs.resume(job.id, "本轮续做");
    await runtime.jobs.waitIdle();
    expect(input.match(/相同补充/g)).toHaveLength(2);
    expect(input.match(/本轮续做/g)).toHaveLength(1);
    const ids = parseSessionEntries(readFileSync(file, "utf8")).flatMap(entry =>
      entry.type === "custom_message" && entry.customType === JOB_REPLY_TYPE ? [entry.details] : []);
    expect(ids.slice(0, 2)).toEqual(["one", "two"]);
    expect(new Set(ids).size).toBe(3);
    expect(runtime.store.job(job.id)?.pendingReplies).toBeUndefined();
  });

  it("keeps the outbox durable at agent_start until its messages reach the worker log", async () => {
    const { runtime } = hob;
    const pending = { id: "unread", at: "2026-01-01", text: "before startup" };
    const job = seed("starting", "queued", { pendingReplies: [pending] });
    const open = runtime.pi.open.bind(runtime.pi);
    const snapshots: string[][] = [];
    vi.spyOn(runtime.pi, "open").mockImplementation(async options => {
      const opened = await open(options);
      if (options.file === runtime.store.workerFile(job.id)) opened.session.subscribe(event => {
        if (event.type === "message_start" && event.message.role === "user") {
          snapshots.push(runtime.store.job(job.id)?.pendingReplies?.map(reply => reply.id) ?? []);
        }
      });
      return opened;
    });
    expect(runtime.jobs.transcript(job.id)[0].id).toBe("unread");
    await runtime.jobs.recover();
    hob.faux.setResponses([call("report", { outcome: "done", result: "read" }), text("ok")]);
    runtime.jobs.pump();
    await runtime.jobs.waitIdle();
    expect(snapshots).toEqual([["unread"]]);
    expect(runtime.store.job(job.id)?.pendingReplies).toBeUndefined();
    expect(runtime.jobs.transcript(job.id).filter(step => step.id === "unread")).toHaveLength(1);
  });

  it("recovers a reply accepted while the worker was streaming", async () => {
    const { runtime } = hob;
    const job = seed("live", "queued");
    const file = runtime.store.workerFile(job.id);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    hob.faux.setResponses([async () => {
      entered.resolve();
      await release.promise;
      return call("report", { outcome: "done", result: "first" });
    }, text("ok")]);
    await runtime.jobs.recover();
    runtime.jobs.pump();
    await entered.promise;
    let snapshot: Job, log: string;
    try {
      await runtime.jobs.reply(job.id, "reply in flight", "router");
      snapshot = runtime.store.job(job.id)!;
      log = readFileSync(file, "utf8");
      expect(snapshot.pendingReplies).toMatchObject([{ text: "reply in flight" }]);
      expect(log).not.toContain("reply in flight");
    } finally {
      release.resolve();
      await runtime.jobs.waitIdle();
    }
    // Restore exactly the two files that existed at the interruption.
    runtime.store.saveJob(snapshot);
    writeFileSync(file, log);
    runtime.jobs = new JobManager(runtime);
    await runtime.jobs.recover();
    let messages = "";
    hob.faux.setResponses([ctx => {
      messages = JSON.stringify(ctx.messages);
      return call("report", { outcome: "done", result: "resumed" });
    }, text("ok")]);
    await runtime.jobs.resume(job.id);
    await runtime.jobs.waitIdle();
    expect(messages.match(/reply in flight/g)).toHaveLength(1);
    expect(runtime.jobs.transcript(job.id).filter(step => step.id === snapshot.pendingReplies![0].id)).toHaveLength(1);
    expect(runtime.store.job(job.id)?.pendingReplies).toBeUndefined();
  });

  it("rejects failed and missing dependencies with their IDs before mutating the downstream round", async () => {
    for (const status of ["failed", "stuck", "stopped"] as const) seed("up-" + status, status);
    const after = ["up-failed", "up-stuck", "up-stopped", "missing"];
    const job = seed("down", "stuck", { after });
    const res = await post(job.id);
    expect(res.status).toBe(400);
    const { error } = await res.json();
    for (const id of after) expect(error).toContain(id);
    expect(hob.runtime.store.job(job.id)).toEqual(job);
    for (const id of after) seed(id, "done");
    seed("occupied", "running");
    expect((await post(job.id)).status).toBe(202);
    expect(hob.runtime.store.job(job.id)?.status).toBe("queued");
  });

  it.each(["failed", "stuck", "stopped"] as const)("accepts one concurrent resume of a %s job with a custom note", async status => {
    seed("busy", "running");
    seed("target", status);
    const replies = await Promise.all([post("target", '{"text":"  继续核对清单  "}'), post("target", '{"text":"重复提交"}')]);
    expect(replies.map(r => r.status).sort()).toEqual([202, 400]);
    const current = hob.runtime.store.job("target");
    expect(current).toMatchObject({ status: "queued", rounds: [{ status, followUp: "继续核对清单" }], pendingReplies: [{ followUp: true }] });
    expect(current?.pendingReplies).toHaveLength(1);
  });

  it("does not enqueue a resume if an upstream job fails while a review is winding down", async () => {
    const { runtime } = hob;
    seed("upstream", "running");
    seed("downstream", "stuck", { after: ["upstream"] });
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const open = runtime.pi.open.bind(runtime.pi);
    vi.spyOn(runtime.pi, "open").mockImplementationOnce(async options => {
      entered.resolve();
      await release.promise;
      return open(options);
    });
    runtime.jobs.startSediment("downstream");
    try {
      await entered.promise;
      const resuming = runtime.jobs.resume("downstream");
      await Promise.resolve();
      seed("upstream", "failed");
      release.resolve();
      await expect(resuming).rejects.toThrow("upstream");
      expect(runtime.store.job("downstream")).toMatchObject({ status: "stuck" });
      expect(runtime.store.job("downstream")?.rounds).toBeUndefined();
    } finally { release.resolve(); }
  });

  it("rejects ineligible states, invalid bodies and unknown jobs without changing them", async () => {
    expect((await post("absent")).status).toBe(404);
    for (const status of ["queued", "running", "waiting", "done"] as const) {
      const job = seed("t-" + status, status);
      const res = await post(job.id);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("只有失败");
      expect(hob.runtime.store.job(job.id)).toEqual(job);
    }
    const interrupted = seed("interrupted", "failed", { interruptedByRestart: true });
    for (const body of ["null", "[]", "{", '{"text":9}']) expect((await post(interrupted.id, body)).status).toBe(400);
    vi.spyOn(hob.runtime.router, "addItem").mockRejectedValueOnce(new Error("写入失败"));
    expect((await post(interrupted.id)).status).toBe(400);
    expect(hob.runtime.store.job(interrupted.id)).toEqual(interrupted);
  });
});
