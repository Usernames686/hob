import { describe, expect, it } from "vitest";
import { markdownToCard } from "../src/card-markdown.ts";

describe("markdown card EOF tolerance", () => {
  it("auto-closes an unclosed container and details block", () => {
    const columns = markdownToCard("::: columns\n左栏\n+++\n右栏");
    expect(columns.errors).toEqual([]);
    expect(columns.warnings).toContain("分栏没有用 ::: 闭合，已按到结尾处理");
    expect(columns.card.body.elements[0]).toMatchObject({ tag: "column_set" });

    const form = markdownToCard(":::form{name=contact}\n::input[姓名]{name=name}");
    expect(form.errors).toEqual([]);
    expect(form.warnings).toContain("表单没有用 ::: 闭合，已按到结尾处理");
    expect(form.card.body.elements[0]).toMatchObject({ tag: "form", name: "contact" });

    const details = markdownToCard("<details><summary>说明</summary>\n内容");
    expect(details.errors).toEqual([]);
    expect(details.warnings).toContain("折叠没有用 </details> 闭合，已按到结尾处理");
    expect(details.card.body.elements[0]).toMatchObject({ tag: "collapsible_panel", header: { title: "说明" } });
  });

  it("keeps strict component validation errors", () => {
    const result = markdownToCard("::select[选项]{name=value}");
    expect(result.errors).toEqual(['「::select[选项]」没写 options：写成 options="选项1|选项2"']);
  });
});
