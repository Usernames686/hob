import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import type { Job } from "../../shared/types.ts";
import { assistantTodosPath } from "../src/config.ts";
import { JobManager } from "../src/jobs.ts";
import { Store } from "../src/store.ts";
import { startHob, type HobServer } from "../src/main.ts";
import { PluginHost } from "../src/plugin-host.ts";
import { PluginUpdateChecker } from "../src/plugin-updates.ts";
import { RouterManager } from "../src/router.ts";
import { ScriptToolCredentials } from "../src/script-tools.ts";
import { readTodos, writeTodos } from "../src/todos.ts";
import { UpdateChecker } from "../src/update-check.ts";
import { call, makeHob, seedPluginSource, text } from "./helpers.ts";

// 这里只测 startHob 的恢复顺序和实际执行，HTTP 监听和在线更新均不需要联网。
vi.mock("@hono/node-server", () => ({
  serve: () => {
    const server = createServer();
    vi.spyOn(server, "address").mockReturnValue({ address: "127.0.0.1", family: "IPv4", port: 0 });
    queueMicrotask(() => server.emit("listening"));
    return server;
  },
}));

it("startHob 等会话恢复完再执行磁盘上的队列，按名额、依赖和入队时间启动", async () => {
  const hob = makeHob({}, { memory: "off", settings: { work: { maxJobs: 1 } } });
  const { store } = hob.runtime;
  const entered = Promise.withResolvers<void>();
  const recovered = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  let starting: Promise<HobServer> | undefined;
  try {
    seedPluginSource(hob.home);
    vi.spyOn(PluginHost.prototype, "start").mockResolvedValue(undefined);
    vi.spyOn(PluginUpdateChecker.prototype, "start").mockImplementation(() => {});
    vi.spyOn(UpdateChecker.prototype, "start").mockImplementation(() => {});
    vi.spyOn(ScriptToolCredentials.prototype, "start").mockResolvedValue(undefined);
    vi.spyOn(RouterManager.prototype, "event").mockResolvedValue(false);
    const recoverRouter = RouterManager.prototype.recover;
    vi.spyOn(RouterManager.prototype, "recover").mockImplementation(async function (this: RouterManager) {
      await recoverRouter.call(this);
      entered.resolve();
      await recovered.promise;
    });
    const seed = (id: string, day: string, extra: Partial<Job> = {}) => store.saveJob({
      id, title: id, instruction: id, status: "queued", assistantId: "hob",
      createdAt: `2026-01-${day}T00:00:00.000Z`, activity: [], stats: { reads: 0, commands: 0, edits: 0 }, ...extra,
    });
    seed("third", "03", { rounds: [{ status: "done", followUp: "旧版续做内容" }] });
    seed("second", "01", { after: ["first"] });
    seed("first", "02");
    await hob.runtime.jobs.reply("first", "重启前的补充", "router");
    const todos = [{ text: "待任务交回结果", status: "doing" as const }];
    writeTodos(assistantTodosPath(hob.home, "hob"), todos);
    const instructions: string[] = [];
    hob.faux.setResponses(Array.from({ length: 6 }, () => async (ctx) => {
      if (ctx.messages.some((message) => message.role === "toolResult")) return text("好");
      const input = JSON.stringify(ctx.messages.filter((message) => message.role === "user"));
      instructions.push(input);
      if (instructions.length === 1) await finishFirst.promise;
      return call("report", { outcome: "done", result: "完成" });
    }));

    starting = startHob({ home: hob.home, port: 0, pi: hob.runtime.pi });
    await Promise.race([entered.promise, starting]);
    expect(store.jobs().map((job) => job.status)).toEqual(["queued", "queued", "queued"]);
    expect(store.job("third")?.pendingReplies).toMatchObject([{ text: "旧版续做内容", followUp: true }]);
    expect(hob.runtime.jobs.transcript("third")).toMatchObject([{ text: "旧版续做内容", queued: true }]);
    expect(hob.faux.state.callCount).toBe(0);
    recovered.resolve();
    const server = await starting;
    // startHob 返回时第一个任务已获名额，绝不依赖 30 秒后的看门狗。
    expect(store.job("first")?.status).toBe("running");
    expect(store.job("second")?.status).toBe("queued");
    expect(store.job("third")?.status).toBe("queued");
    expect(readTodos(assistantTodosPath(hob.home, "hob"))).toEqual(todos);
    finishFirst.resolve();
    await server.runtime.jobs.waitIdle();
    expect(store.jobs().map((job) => job.status)).toEqual(["done", "done", "done"]);
    expect(instructions).toEqual([
      expect.stringMatching(/first.*重启前的补充/s), expect.stringMatching(/second.*first.*report\.md/s), expect.stringMatching(/third.*旧版续做内容/s),
    ]);
    expect(store.job("first")?.pendingReplies).toBeUndefined();
  } finally {
    recovered.resolve();
    finishFirst.resolve();
    await starting?.then((server) => server.close(), () => {});
    hob.close();
    vi.restoreAllMocks();
  }
});

it("冷启动时无需改写的排队任务也要记入活动表，依赖受阻和终态不占用", async () => {
  const hob = makeHob({}, { memory: "off" });
  try {
    const seed = (id: string, groupId: string, after?: string[]) => hob.runtime.store.saveJob({
      id, groupId, after, title: id, instruction: id, status: "queued", assistantId: "hob",
      createdAt: "2026-01-01T00:00:00.000Z", activity: [], stats: { reads: 0, commands: 0, edits: 0 },
    });
    seed("parent", "g-main");
    seed("child", "g-children", ["parent"]);
    seed("orphan", "g-missing", ["absent"]);
    // 用新 Store 模拟进程重启。旧实例 saveJob 的通知对新实例不可见。
    const store = new Store(hob.home);
    const jobs = new JobManager({ ...hob.runtime, store });
    await jobs.recover();
    expect(jobs.activeMembersForGroup("g-main")).toEqual(["hob"]);
    expect(jobs.activeMembersForGroup("g-children")).toEqual(["hob"]);
    expect(jobs.hasActiveForPlace("hob", { groupId: "g-children" })).toBe(true);
    expect(store.job("orphan")?.status).toBe("stuck");
    expect(jobs.activeMembersForGroup("g-missing")).toEqual([]);
    store.saveJob({ ...store.job("parent")!, status: "done" });
    expect(jobs.activeMembersForGroup("g-main")).toEqual([]);
    expect(jobs.activeMembersForGroup("g-children")).toEqual(["hob"]);
  } finally {
    hob.close();
  }
});
