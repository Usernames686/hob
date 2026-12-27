import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MermaidBlock } from "./MermaidBlock.tsx";
import { splitMermaidBlocks } from "../mermaid-markdown.ts";

describe("Mermaid Markdown blocks", () => {
  it("separates closed Mermaid fences from surrounding Markdown", () => {
    expect(splitMermaidBlocks("前文\n\n```mermaid\ngraph TD\n A-->B\n```\n\n后文")).toEqual([
      { kind: "markdown", text: "前文\n" },
      { kind: "mermaid", source: "graph TD\n A-->B", closed: true },
      { kind: "markdown", text: "\n后文" },
    ]);
  });

  it("keeps an unclosed Mermaid fence as a calm streaming preview", () => {
    const parts = splitMermaidBlocks("说明\n```mermaid\ngraph TD\n A-->B", true);
    expect(parts.at(-1)).toEqual({ kind: "mermaid", source: "graph TD\n A-->B", closed: false });
    expect(splitMermaidBlocks("说明\n```mermaid\ngraph TD")).toEqual([{ kind: "markdown", text: "说明\n```mermaid\ngraph TD" }]);
  });

  it("does not split a Mermaid-looking line inside an ordinary code fence", () => {
    expect(splitMermaidBlocks("```text\n```mermaid\ngraph TD\n```\n```")).toEqual([
      { kind: "markdown", text: "```text\n```mermaid\ngraph TD\n```\n```" },
    ]);
  });

  it("shows source while a diagram is waiting for its render result", () => {
    const html = renderToStaticMarkup(<MermaidBlock source="graph TD\nA-->B" />);
    expect(html).toContain("Mermaid");
    expect(html).toContain("源码");
    expect(html).toContain("graph TD");
  });
});
