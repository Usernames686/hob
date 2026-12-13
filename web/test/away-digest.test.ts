import { describe, expect, it } from "vitest";
import type { AssistantSummary, AssistantTopicSummary, Delegation, GroupSummary, Job } from "../../shared/types.ts";
import { collectAwayDigest } from "../src/away-digest.ts";

const NOW = Date.parse("2026-11-28T12:00:00Z");

const assistant = (id: string, patch: Partial<AssistantSummary> = {}): AssistantSummary => ({
  id,
  name: id === "hob" ? "Hob" : "研究助手",
  duty: "职责",
  sprite: "spark",
  primary: id === "hob",
  pinned: id === "hob",
  hidden: false,
  notify: true,
  createdAt: "2026-11-01T00:00:00Z",
  unread: 1,
  busy: false,
  ...patch,
});

const job = (id: string, patch: Partial<Job> = {}): Job => ({
  id,
  assistantId: "hob",
  title: `任务 ${id}`,
  instruction: "整理结果",
  status: "done",
  summary: "已经办完",
  createdAt: "2026-11-28T09:00:00Z",
  endedAt: "2026-11-28T10:00:00Z",
  stats: { reads: 0, commands: 0, edits: 0 },
  activity: [],
  ...patch,
});

const delegation = (id: string, patch: Partial<Delegation> = {}): Delegation => ({
  id,
  from: "hob",
  to: "research",
  text: "帮我调研竞品",
  status: "done",
  reply: "调研已整理完成",
  jobIds: [],
  createdAt: "2026-11-28T09:00:00Z",
  endedAt: "2026-11-28T10:30:00Z",
  ...patch,
});

const topic = (id: string, patch: Partial<GroupSummary> = {}): GroupSummary => ({
  id,
  parentId: "g-main",
  name: "发版检查",
  purpose: "",
  ownerId: "hob",
  members: ["hob"],
  createdAt: "2026-11-28T08:00:00Z",
  closedAt: "2026-11-28T11:00:00Z",
  closeNote: "全部检查通过",
  unread: 1,
  busy: [],
  ...patch,
});

const assistantTopic = (id: string, patch: Partial<AssistantTopicSummary> = {}): AssistantTopicSummary => ({
  id, assistantId: "research", name: "周报", createdBy: "user",
  createdAt: "2026-11-28T08:00:00Z", closedAt: "2026-11-28T11:00:00Z",
  closeNote: "整理完成", unread: 1, busy: false, ...patch,
});

describe("collectAwayDigest", () => {
  it("只收集最近 24 小时内办完且未读的事项，并按时间倒序排列", () => {
    const items = collectAwayDigest(
      {
        assistants: [assistant("hob"), assistant("research")],
        assistantTopics: [],
        groups: [
          topic("g-main", { parentId: undefined, name: "敏捷团队", closedAt: undefined }),
          topic("g-topic"),
        ],
        jobs: {
          j1: job("j1", { endedAt: "2026-11-28T10:00:00Z" }),
          jOld: job("jOld", { endedAt: "2026-11-26T10:00:00Z" }),
          jRunning: job("jRunning", { status: "running", endedAt: undefined }),
        },
        delegations: {
          d1: delegation("d1", { endedAt: "2026-11-28T10:30:00Z" }),
        },
      },
      "",
      NOW,
    );
    expect(items.map((x) => x.id)).toEqual(["topic:g-topic", "delegation:d1", "job:j1"]);
  });

  it("已点「知道了」或已读的对话不再重复浮出，新办完的才会再出现", () => {
    const base = {
      assistants: [assistant("hob", { readAt: "2026-11-28T11:00:00Z" }), assistant("research")],
      assistantTopics: [],
      groups: [],
      jobs: {
        jRead: job("jRead", { endedAt: "2026-11-28T10:45:00Z" }),
        jDismissed: job("jDismissed", { assistantId: "research", endedAt: "2026-11-28T10:30:00Z" }),
        jFresh: job("jFresh", { endedAt: "2026-11-28T11:30:00Z", status: "stuck", statusReason: "需要补充凭据" }),
      },
      delegations: {},
    };
    const items = collectAwayDigest(base, "2026-11-28T10:30:00Z", NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "job:jFresh", status: "issue", summary: "需要补充凭据" });
  });

  it("已归属某转交的后台任务不重复列两条", () => {
    const items = collectAwayDigest(
      {
        assistants: [assistant("hob"), assistant("research")],
        assistantTopics: [],
        groups: [],
        jobs: { j1: job("j1", { assistantId: "research", endedAt: "2026-11-28T10:20:00Z" }) },
        delegations: { d1: delegation("d1", { jobIds: ["j1"] }) },
      },
      "",
      NOW,
    );
    expect(items.map((x) => x.id)).toEqual(["delegation:d1"]);
  });

  it("关闭且未读的助手话题独立于主对话，保留结论和话题入口", () => {
    const items = collectAwayDigest({
      assistants: [assistant("research", { unread: 0, readAt: "2026-11-28T11:59:00Z" })],
      assistantTopics: [
        assistantTopic("tp-closed"),
        assistantTopic("tp-open", { closedAt: undefined }),
        assistantTopic("tp-read", { unread: 0 }),
        assistantTopic("tp-dismissed", { closedAt: "2026-11-28T10:00:00.000Z" }),
      ],
      groups: [], jobs: {}, delegations: {},
    }, "2026-11-28T10:00:00Z", NOW);
    expect(items).toEqual([{
      id: "topic:tp-closed", kind: "topic", status: "done", title: "研究助手 · 周报", summary: "整理完成",
      at: "2026-11-28T11:00:00Z", assistantId: "research", topicId: "tp-closed",
    }]);
  });

  it("助手话题里的任务和转交按结果所在话题的未读状态筛选", () => {
    const items = collectAwayDigest({
      assistants: [assistant("hob"), assistant("research", { unread: 0 })],
      assistantTopics: [
        assistantTopic("tp-fresh", { closedAt: undefined }),
        assistantTopic("tp-read", { assistantId: "hob", unread: 0, closedAt: undefined }),
      ],
      groups: [],
      jobs: {
        fresh: job("fresh", { assistantId: "research", topicId: "tp-fresh" }),
        read: job("read", { topicId: "tp-read" }),
        covered: job("covered"),
      },
      delegations: {
        fresh: delegation("fresh", { from: "research", fromTopicId: "tp-fresh", to: "hob", jobIds: ["covered"] }),
        read: delegation("read", { fromTopicId: "tp-read" }),
      },
    }, "", NOW);
    expect(items.map(({ id, assistantId, topicId }) => [id, assistantId, topicId])).toEqual([
      ["delegation:fresh", "research", "tp-fresh"], ["job:fresh", "research", "tp-fresh"],
    ]);
  });
});

it("关闭只确认看到的五条，同一时刻的失败和后来到达的旧消息仍可读，新轮次重新提醒", () => {
  const source = {
    assistants: [assistant("hob")], assistantTopics: [], groups: [], delegations: {},
    jobs: Object.fromEntries(Array.from({ length: 7 }, (_, i) =>
      ["j" + i, job("j" + i, { status: i === 6 ? "failed" : "done" })])),
  };
  const seen = collectAwayDigest(source, "", NOW);
  expect(seen).toHaveLength(5);
  expect(seen[0]).toMatchObject({ id: "job:j6", status: "issue" });
  const rest = collectAwayDigest({ ...source, awayReceipts: seen }, "", NOW);
  expect(rest.map(i => i.id)).toEqual(["job:j4", "job:j5"]);
  source.jobs.j6 = { ...source.jobs.j6, rounds: [{ status: "failed" }] };
  source.jobs.j0 = { ...source.jobs.j0, endedAt: "2026-11-28T11:00:00Z" };
  source.jobs.late = job("late", { endedAt: "2026-11-28T09:45:00Z" });
  expect(collectAwayDigest({ ...source, awayReceipts: [...seen, ...rest] }, "", NOW).map(i => i.id))
    .toEqual(["job:j6:round-1", "job:j0", "job:late"]);
});
