import { describe, expect, it, vi } from "vitest";
import type { Job } from "../../shared/types.ts";
import { mockJobActions } from "../src/mock.ts";

function fixture(status: Job["status"], extra: Partial<Job> = {}) {
  const job: Job = { id: "target", assistantId: "hob", title: "test", instruction: "test", createdAt: "2026-01-01", status,
    worktree: { path: "/tree", repoRoot: "/repo", branch: "hob/test", changedFiles: 1 }, stats: { reads: 0, edits: 0, commands: 0 }, activity: [], ...extra };
  const jobs: Record<string, Job> = { target: job };
  const emit = vi.fn();
  return { jobs, emit, api: mockJobActions(jobs, emit) };
}

describe("mock job actions", () => {
  it.each(["queued", "running", "waiting", "done"] as const)("rejects resume for %s", async status => {
    const { jobs, emit, api } = fixture(status);
    await expect(api.resumeJob("target")).rejects.toMatchObject({ status: 400 });
    expect(jobs.target.status).toBe(status);
    expect(emit).not.toHaveBeenCalled();
  });

  it.each(["failed", "stuck", "stopped"] as const)("records the resumed %s round and protects its live checkout", async status => {
    const { api } = fixture(status, { interruptedByRestart: true, summary: "old" });
    expect((await api.resumeJob("target", "continue")).job).toMatchObject({ status: "running", rounds: [{ status, followUp: "continue", summary: "old" }] });
    await expect(api.cleanupJobWorktree("target", true)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 409 for a dirty checkout until confirmed and accepts an idempotent retry", async () => {
    const { jobs, api, emit } = fixture("stopped");
    await expect(api.cleanupJobWorktree("target")).rejects.toMatchObject({ status: 409 });
    expect(jobs.target.worktree?.cleanedUp).toBeUndefined();
    const first = await api.cleanupJobWorktree("target", true);
    expect(first.job.worktree?.cleanedUp).toBe(true);
    expect(await api.cleanupJobWorktree("target")).toEqual(first);
    await expect(api.resumeJob("target")).rejects.toMatchObject({ status: 400 });
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("distinguishes missing jobs, missing worktrees, active reviews, blocked dependencies and clean checkouts", async () => {
    const { jobs, api } = fixture("failed", { after: ["upstream"], sediment: { status: "running" } });
    await expect(api.resumeJob("missing")).rejects.toMatchObject({ status: 404 });
    await expect(api.cleanupJobWorktree("missing")).rejects.toMatchObject({ status: 404 });
    await expect(api.resumeJob("toString")).rejects.toMatchObject({ status: 404 });
    await expect(api.resumeJob("target", 1 as never)).rejects.toMatchObject({ status: 400 });
    await expect(api.cleanupJobWorktree("target", "true" as never)).rejects.toMatchObject({ status: 400 });
    await expect(api.resumeJob("target")).rejects.toThrow("upstream");
    await expect(api.cleanupJobWorktree("target", true)).rejects.toMatchObject({ status: 400 });
    jobs.target.sediment = undefined;
    jobs.target.worktree!.changedFiles = 0;
    expect((await api.cleanupJobWorktree("target")).job.worktree?.cleanedUp).toBe(true);
    delete jobs.target.worktree;
    await expect(api.cleanupJobWorktree("target")).rejects.toMatchObject({ status: 400 });
  });

  it("queues a job behind a running dependency and closes the interrupted review", async () => {
    const { jobs, api } = fixture("failed", { after: ["up"], sediment: { status: "running" } });
    jobs.up = { ...jobs.target, id: "up", status: "running" };
    const { job } = await api.resumeJob("target");
    expect(job.status).toBe("queued");
    expect(job.sediment).toBeUndefined();
    expect(job.rounds![0].sediment).toBeUndefined();
  });
});
