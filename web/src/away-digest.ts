import type { AssistantSummary, AssistantTopicSummary, GroupSummary, Place } from "../../shared/types.ts";
import { RECENT_MS } from "./home.ts";
import type { State } from "./store.ts";

export const AWAY_DIGEST_KEY = "hob.away.dismissedAt";
export const AWAY_DIGEST_LIMIT = 5;

export type AwayDigestSource = Pick<State, "assistants" | "assistantTopics" | "groups" | "jobs" | "delegations">;

export interface AwayDigestItem extends Place {
  id: string;
  kind: "job" | "delegation" | "topic";
  status: "done" | "issue";
  title: string;
  summary: string;
  at: string;
  assistantId: string;
  jobId?: string;
}

export function loadAwayDismissedAt(): string {
  return localStorage.getItem(AWAY_DIGEST_KEY) ?? "";
}

export function saveAwayDismissedAt(at: string): void {
  localStorage.setItem(AWAY_DIGEST_KEY, at);
}

const compactLine = (text = "") => text.replace(/\s+/g, " ").trim();

/** 最近一天的未读结果。助手主对话、助手话题和群话题各自计算未读。 */
export function collectAwayDigest(s: AwayDigestSource, dismissedAt: string, now = Date.now()): AwayDigestItem[] {
  const since = Math.max(now - RECENT_MS, Date.parse(dismissedAt) || 0);
  const assistants = new Map(s.assistants.map((a) => [a.id, a]));
  const groups = new Map(s.groups.map((g) => [g.id, g]));
  const topics = new Map(s.assistantTopics.map((topic) => [topic.id, topic]));
  const assistantChat = (aid: string, tid?: string) => tid ? topics.get(tid) : assistants.get(aid);
  const items: AwayDigestItem[] = [];
  const coveredJobs = new Set<string>();

  function unreadAt(chat: Pick<AssistantSummary, "unread" | "readAt"> | undefined, at?: string): at is string {
    if (!chat?.unread || !at) return false;
    const time = Date.parse(at);
    return time > since && time <= now && (!chat.readAt || time > Date.parse(chat.readAt));
  }

  for (const d of Object.values(s.delegations)) {
    if (!["done", "stuck", "returned", "interrupted"].includes(d.status)) continue;
    if (!unreadAt(assistantChat(d.from, d.fromTopicId), d.endedAt)) continue;
    for (const id of d.jobIds) coveredJobs.add(id);
    const recipient = assistants.get(d.to)?.name ?? d.to;
    items.push({
      id: `delegation:${d.id}`, kind: "delegation", status: d.status === "done" ? "done" : "issue",
      title: compactLine(d.text).slice(0, 60) || recipient, summary: compactLine(d.reply) || recipient,
      at: d.endedAt, assistantId: d.from, topicId: d.fromTopicId,
    });
  }

  for (const job of Object.values(s.jobs)) {
    if (coveredJobs.has(job.id) || !["done", "stuck", "failed"].includes(job.status)) continue;
    const chat = job.groupId ? groups.get(job.groupId) : assistantChat(job.assistantId, job.topicId);
    if (!unreadAt(chat, job.endedAt)) continue;
    const done = job.status === "done";
    items.push({
      id: `job:${job.id}`, kind: "job", status: done ? "done" : "issue", title: job.title,
      summary: compactLine(done ? job.summary || job.statusReason : job.statusReason || job.summary),
      at: job.endedAt, assistantId: job.assistantId, groupId: job.groupId, topicId: job.topicId, jobId: job.id,
    });
  }

  function addTopic(topic: GroupSummary | AssistantTopicSummary, parent: string | undefined, assistantId: string, place: Place) {
    if (!unreadAt(topic, topic.closedAt)) return;
    items.push({
      id: `topic:${topic.id}`, kind: "topic", status: "done",
      title: parent ? `${parent} · ${topic.name}` : topic.name, summary: compactLine(topic.closeNote || topic.last?.text),
      at: topic.closedAt, assistantId, ...place,
    });
  }
  for (const g of s.groups) {
    if (g.parentId) addTopic(g, groups.get(g.parentId)?.name, g.ownerId, { groupId: g.id });
  }
  for (const topic of s.assistantTopics) {
    addTopic(topic, assistants.get(topic.assistantId)?.name, topic.assistantId, { topicId: topic.id });
  }
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id)).slice(0, AWAY_DIGEST_LIMIT);
}
