import { describe, expect, it, vi } from "vitest";
import type { Approval } from "../../../shared/types.ts";

vi.mock("../store.ts", () => ({}));

import { canQuickAnswer } from "./Home.tsx";

const baseApproval = (patch: Partial<Approval> = {}): Approval => ({
  id: "ap-1",
  assistantId: "hob",
  title: "发送周报到群里吗？",
  options: [
    { key: "A", label: "发送" },
    { key: "B", label: "暂不发送" },
  ],
  recommended: "A",
  status: "pending",
  source: "router",
  createdAt: "2026-11-28T10:00:00Z",
  ...patch,
});

describe("Home inline approval", () => {
  it("普通待答单选审批支持在首页直接确认", () => {
    expect(canQuickAnswer(baseApproval())).toBe(true);
  });

  it("多题表单、登录卡、已答审批或没有选项的不在首页直接确认", () => {
    expect(canQuickAnswer(baseApproval({ status: "answered" }))).toBe(false);
    expect(canQuickAnswer(baseApproval({ questions: [{ title: "题 1", options: [{ key: "A", label: "一" }] }] }))).toBe(false);
    expect(canQuickAnswer(baseApproval({ login: { site: "example.com", reason: "需要登录" } }))).toBe(false);
    expect(canQuickAnswer(baseApproval({ options: [] }))).toBe(false);
  });

  it("最多展示三个选项", () => {
    const options = baseApproval().options;
    expect(canQuickAnswer(baseApproval({ options: [...options, { key: "C", label: "再看看" }] }))).toBe(true);
    expect(canQuickAnswer(baseApproval({ options: [...options, ...options] }))).toBe(false);
  });
});
