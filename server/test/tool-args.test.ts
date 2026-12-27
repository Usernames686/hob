import { describe, expect, it } from "vitest";
import { createRepeatFailureBreaker, stripEmptyOptionalArgs } from "../src/tool-args.ts";

describe("tool argument cleanup", () => {
  it("removes empty optional values recursively", () => {
    const schema = { type: "object", required: ["keep"], properties: {
      keep: { type: "string" }, omit: { type: "string" }, nested: { type: "object", properties: { value: { type: "string" } } },
    } };
    expect(stripEmptyOptionalArgs(schema, { keep: "", omit: "", nested: { value: "" } })).toEqual({ keep: "", nested: {} });
  });

  it("keeps required and nullable values", () => {
    const schema = { type: "object", required: ["required"], properties: {
      required: { type: "string" }, nullable: { anyOf: [{ type: "string" }, { type: "null" }] },
    } };
    expect(stripEmptyOptionalArgs(schema, { required: null, nullable: null, undeclared: "" })).toEqual({ required: null, nullable: null, undeclared: "" });
  });
});

describe("repeat failure breaker", () => {
  it("blocks the fourth identical failure and resets after success", () => {
    const breaker = createRepeatFailureBreaker();
    expect(breaker.before("read", { path: "x" })).toBeUndefined();
    expect(breaker.after("read", { path: "x" }, true)).toBeUndefined();
    expect(breaker.after("read", { path: "x" }, true)).toBeUndefined();
    expect(breaker.after("read", { path: "x" }, true)).toContain("3 次");
    expect(breaker.before("read", { path: "x" })).toContain("换一种方法");
    breaker.after("read", { path: "x" }, false);
    expect(breaker.before("read", { path: "x" })).toBeUndefined();
  });
});
