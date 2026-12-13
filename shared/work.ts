import type { Approval, Delegation, Job, JobRound, Place, Routine } from "./types.ts";

/** 首页只传可操作事项的摘要。workId 跟随委托，key 精确到来源、状态和轮次。 */
export type WorkKind = "confirm" | "verify" | "issue" | "review";
export type WorkSource = "approval" | "routine" | "job" | "delegation";
export type WorkTab = "pending" | "handled" | "results";
export type WorkDecision = "accepted" | "acknowledged";
export interface WorkItem extends Place {
  key: string;
  workId: string;
  kind: WorkKind;
  source: WorkSource;
  id: string;
  assistantId: string;
  title: string;
  at: string;
  round?: number;
  readAt?: string;
  decision?: WorkDecision;
  decidedAt?: string;
}

export interface WorkPage {
  items: WorkItem[];
  counts: Record<WorkTab, number>;
  page: number;
  pages: number;
}

export interface WorkDetail {
  item: WorkItem;
  revision?: string;
  request: string;
  result?: string;
  previous?: string;
  feedback?: string;
  durationMs?: number;
  usage?: Job["usage"];
  model?: string;
  statusReason?: string;
  inputs?: string[];
  files?: string[];
  after?: string[];
  related?: { id: string; title: string; assistantId: string; status: Job["status"] }[];
  delegatedBy?: string;
  delegatedTo?: string;
}

export type WorkCommand = { action: "read" } |
  { action: "accept" | "acknowledge"; revision: string } |
  { action: "revise" | "continue"; note: string; revision: string };

export type WorkJob = Pick<Job, "id" | "assistantId" | "groupId" | "topicId" | "title" | "status" | "createdAt" | "startedAt" | "endedAt" | "routineId" | "delegationId" | "interruptedByRestart" | "reviewRequested"> & {
  round: number;
  hasResult: boolean;
};

export function workJob(j: Job): WorkJob {
  const { id, assistantId, groupId, topicId, title, status, createdAt, startedAt, endedAt, routineId, delegationId, interruptedByRestart, reviewRequested } = j;
  return { id, assistantId, groupId, topicId, title, status, createdAt, startedAt, endedAt, routineId, delegationId, interruptedByRestart, reviewRequested,
    round: j.rounds?.length ?? 0, hasResult: Boolean(j.summary?.trim() || j.files?.length) };
}

export function jobWorkItem(j: WorkJob): WorkItem | undefined {
  const issue = j.status === "failed" || j.status === "stuck" || (j.status === "stopped" && j.interruptedByRestart);
  if (!issue && !(j.status === "done" && j.hasResult)) return;
  const workId = j.delegationId ? "delegation:" + j.delegationId : "job:" + j.id;
  const at = j.endedAt ?? j.createdAt;
  return {
    key: JSON.stringify(["job", j.id, j.createdAt, j.round, j.status, at]), workId, source: "job", id: j.id,
    assistantId: j.assistantId, title: j.title, at, groupId: j.groupId, topicId: j.topicId,
    kind: issue ? "issue" : "review", round: j.round,
  };
}

export interface WorkSources {
  jobs: WorkJob[];
  approvals: Approval[];
  delegations: Delegation[];
  routines: Routine[];
  receipts: WorkItem[];
}

const priority: Record<WorkKind, number> = { confirm: 0, verify: 1, issue: 2, review: 3 };
export const WORK_PAGE_SIZE = 25;

export function workLists(src: WorkSources) {
  const receipts = new Map(src.receipts.map(r => [r.key, r]));
  const pending: WorkItem[] = [], results: WorkItem[] = [];
  const represented = new Set<string>();
  const jobs = new Map(src.jobs.map(j => [j.id, j]));
  function collect(row: WorkItem, needsAttention = true) {
    const receipt = receipts.get(row.key);
    if (receipt?.decision) return;
    if (receipt) row.readAt = receipt.readAt;
    if (row.kind === "review") results.push(row);
    if (needsAttention) pending.push(row);
  }
  for (const a of src.approvals) {
    // Worker 提问由派活助手接收，真正交给人的只计一次。
    if (a.status !== "pending" || a.source === "job") continue;
    collect({ kind: "confirm", source: "approval", key: JSON.stringify(["approval", a.id, a.createdAt]),
      workId: a.jobId ? "job:" + a.jobId : "approval:" + a.id, id: a.id, assistantId: a.assistantId,
      title: a.title, at: a.createdAt, groupId: a.groupId, topicId: a.topicId });
  }
  for (const r of src.routines) {
    if (r.stopReason !== "unconfirmed" || r.active) continue;
    const at = r.stoppedAt ?? r.createdAt;
    collect({ kind: "verify", source: "routine", key: JSON.stringify(["routine", r.id, at]),
      workId: "routine:" + r.id, id: r.id, assistantId: r.assistantId, title: r.name, at, groupId: r.groupId, topicId: r.topicId });
  }
  for (const job of jobs.values()) {
    const item = jobWorkItem(job);
    if (!item) continue;
    if (item.kind === "issue" && job.delegationId) represented.add(job.delegationId);
    // 旧版历史成果可主动打开验收，升级时不把所有旧报告变成待办。
    collect(item, item.kind === "issue" || Boolean(job.reviewRequested));
  }
  for (const d of src.delegations) {
    if (!["returned", "interrupted", "stuck"].includes(d.status)) continue;
    if (represented.has(d.id) || d.jobIds.some(id => {
      const j = jobs.get(id);
      return j && jobWorkItem(j)?.kind === "issue";
    })) continue;
    const at = d.endedAt ?? d.createdAt;
    collect({ kind: "issue", source: "delegation", key: JSON.stringify(["delegation", d.id, d.status, at]),
      workId: "delegation:" + d.id, id: d.id, title: d.text.slice(0, 120), assistantId: d.from, topicId: d.fromTopicId, at });
  }
  const handled = src.receipts.filter(r => r.decision);
  return { pending, results, handled };
}

export function workPage(src: WorkSources, tab: WorkTab = "pending", requested = 1): WorkPage {
  const { pending, results, handled } = workLists(src);
  const rows = { pending, results, handled }[tab];
  rows.sort((a, b) => (tab === "pending" ? priority[a.kind] - priority[b.kind] : 0)
    || (b.decidedAt ?? b.at).localeCompare(a.decidedAt ?? a.at) || a.key.localeCompare(b.key));
  const pages = Math.max(1, Math.ceil(rows.length / WORK_PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(requested) || 1));
  return {
    items: rows.slice((page - 1) * WORK_PAGE_SIZE, page * WORK_PAGE_SIZE),
    counts: { pending: pending.length, results: results.length, handled: handled.length }, page, pages,
  };
}

/** Job 记累计用量。只有旧轮次数据齐全时，才能把本轮拆出来。 */
export function currentRoundUsage(job: Job): Job["usage"] {
  if (!job.usage) return;
  let { input, output, cost } = job.usage;
  for (const round of job.rounds ?? []) {
    if (!round.usage) return;
    input -= round.usage.input;
    output -= round.usage.output;
    cost -= round.usage.cost;
  }
  if (!Number.isFinite(cost)) return;
  cost = Number(cost.toFixed(6));
  if (![input, output, cost].every(n => Number.isFinite(n) && n >= 0)) return;
  return { input, output, cost };
}

export function workJobDetail(item: WorkItem, job: Job, delegation?: Delegation): WorkDetail | undefined {
  const i = item.round ?? 0;
  const rounds = job.rounds ?? [];
  const result: Job | JobRound | undefined = i === rounds.length ? job : rounds[i];
  if (!result || (result.endedAt ?? job.createdAt) !== item.at) return;
  return {
    item, request: job.instruction, result: result.summary || result.statusReason, previous: rounds[i - 1]?.summary,
    statusReason: result.summary && result.summary !== result.statusReason ? result.statusReason : undefined,
    usage: i === rounds.length ? currentRoundUsage(job) : result.usage, durationMs: result.durationMs,
    model: i === rounds.length ? job.model : undefined,
    feedback: rounds[i - 1]?.followUp, inputs: job.inputs, files: result.files, after: job.after,
    delegatedBy: delegation?.from, delegatedTo: delegation?.to,
  };
}
