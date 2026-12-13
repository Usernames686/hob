import { createHash, randomUUID } from "node:crypto";
import { templateText } from "../../shared/work-templates.ts";
import type { Hono } from "hono";
import { t } from "../../shared/i18n.ts";
import { jobWorkItem, workJob, workJobDetail, workLists, workPage, type WorkDetail, type WorkSources } from "../../shared/work.ts";
import type { HobRuntime } from "./runtime.ts";
import type { Store } from "./store.ts";

function sources(store: Store): WorkSources {
  return {
    jobs: store.jobListing(), approvals: store.pendingApprovals(), routines: store.routines(),
    delegations: store.delegations(), receipts: store.workReceipts(),
  };
}

function version(detail: WorkDetail): WorkDetail {
  // 阅读时间是可变的，其他设备打开同一版本不应使验收失效。
  const { readAt, ...item } = detail.item;
  const revision = createHash("sha256").update(JSON.stringify({ ...detail, item })).digest("hex");
  return { ...detail, revision };
}

function lookup(store: Store, key: string): WorkDetail | undefined {
  const src = sources(store);
  const lists = workLists(src);
  if (lists.handled.some(r => r.key === key)) return store.workSnapshot(key);
  const item = lists.pending.find(r => r.key === key) ?? lists.results.find(r => r.key === key);
  if (!item) return;
  switch (item.source) {
    case "job": {
      const job = store.job(item.id);
      if (!job || jobWorkItem(workJob(job))?.key !== key) return;
      const delegated = src.delegations.find(d => d.id === job.delegationId || d.jobIds.includes(job.id));
      const detail = workJobDetail(item, job, delegated);
      if (!detail) return;
      const ids = new Set([...(job.after ?? []), ...(delegated?.jobIds ?? [])]);
      ids.delete(job.id);
      return version({ ...detail, related: src.jobs.filter(j => ids.has(j.id))
        .map(({ id, title, assistantId, status }) => ({ id, title, assistantId, status })) });
    }
    case "approval": {
      const a = src.approvals.find(a => a.id === item.id)!;
      return version({ item, request: a.title, result: a.detail });
    }
    case "routine": {
      const r = src.routines.find(r => r.id === item.id)!;
      return version({ item, request: r.instruction });
    }
    case "delegation": {
      const d = src.delegations.find(d => d.id === item.id)!;
      return version({ item, request: d.text, result: d.reply || d.returnedText, delegatedBy: d.from, delegatedTo: d.to,
        inputs: d.files, related: src.jobs.filter(j => d.jobIds.includes(j.id))
          .map(({ id, title, assistantId, status }) => ({ id, title, assistantId, status })) });
    }
  }
}

const conflict = () => t("这件事已更新，请刷新后重新查看。");
const invalid = () => t("事项操作无效。");

/** 沿用 Hob 的登录、会话和任务权限。客户端只提交事项标识、操作、版本和说明。 */
export function registerWorkRoutes(app: Hono, runtime: HobRuntime) {
  const { store, bus } = runtime;
  app.get("/api/work/templates", c => c.json(store.workTemplates()));
  app.post("/api/work/templates", async c => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => null);
    if (!body || typeof body.key !== "string" || !body.key) return c.json({ error: invalid() }, 400);
    const { key, action, revision } = body;
    const rows = store.workTemplates();
    const current = rows.find(row => row.key === key);
    if (current?.revision !== revision || (action === "delete" && !current)) return c.json({ error: conflict() }, 409);
    const next = rows.filter(row => row.key !== key);
    if (action === "save") {
      const text = templateText(body.text);
      if (!text) return c.json({ error: invalid() }, 400);
      const receipt = store.workReceipts().find(r => r.key === key && r.decision === "accepted" && r.source === "job");
      if (!receipt || !store.workSnapshot(key)) return c.json({ error: conflict() }, 409);
      next.unshift({ ...text, key, assistantId: receipt.assistantId, revision: randomUUID(), updatedAt: new Date().toISOString() });
    } else if (action !== "delete") return c.json({ error: invalid() }, 400);
    store.saveWorkTemplates(next);
    bus.emit({ type: "work", templates: true });
    return c.json(next);
  });

  app.get("/api/work", c => {
    const tab = c.req.query("tab") ?? "pending";
    if (tab !== "pending" && tab !== "handled" && tab !== "results") return c.json({ error: invalid() }, 400);
    return c.json(workPage(sources(store), tab, Number(c.req.query("page"))));
  });

  app.get("/api/work/detail", c => {
    const key = c.req.query("key");
    if (!key) return c.json({ error: invalid() }, 400);
    const detail = lookup(store, key);
    return detail ? c.json(detail) : c.json({ error: conflict() }, 409);
  });

  app.post("/api/work", async c => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => null);
    if (!body || typeof body.key !== "string" || !body.key) return c.json({ error: invalid() }, 400);
    const { key, action, revision, note } = body;
    const detail = lookup(store, key);
    if (!detail) return c.json({ error: conflict() }, 409);
    const item = detail.item;
    const now = new Date().toISOString();
    if (action === "read") {
      if (!item.readAt && !item.decision) {
        store.saveWorkReceipt({ ...item, readAt: now });
        bus.emit({ type: "work" });
      }
      return c.json({ ok: true });
    }
    if (typeof revision !== "string" || revision !== detail.revision) return c.json({ error: conflict() }, 409);
    if ((action === "accept" && item.kind === "review")
      || (action === "acknowledge" && (item.kind === "issue" || item.kind === "verify"))) {
      if (!item.decision) {
        store.saveWorkReceipt({ ...item, readAt: item.readAt ?? now, decidedAt: now,
          decision: action === "accept" ? "accepted" : "acknowledged" }, detail);
        bus.emit({ type: "work" });
      }
      return c.json({ ok: true });
    }
    if (item.decision) return c.json({ error: conflict() }, 409);
    if (item.source !== "job" || !((action === "revise" && item.kind === "review") || (action === "continue" && item.kind === "issue"))
      || typeof note !== "string" || !note.trim() || note.length > 8000) return c.json({ error: invalid() }, 400);
    const instruction = action === "revise"
      ? t("请只按以下意见修改上一轮成果，保留未涉及的部分，复核受影响的内容并用 report 汇报。不要对外发送或发布。\n{note}", { note: note.trim() })
      : t("先核对已完成的工作和外部操作的结果，只继续以下未完成的部分。结果不明的外部操作请先询问，避免重复执行。\n{note}", { note: note.trim() });
    try {
      await runtime.jobs.reviewReply(item.id, instruction, job => {
        const current = lookup(store, key);
        if (jobWorkItem(workJob(job))?.key !== key || current?.item.decision || current?.revision !== revision) throw new Error(conflict());
      });
      return c.json({ ok: true }, 202);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 409);
    }
  });
}
