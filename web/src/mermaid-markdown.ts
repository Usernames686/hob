export type MarkdownPart =
  | { kind: "markdown"; text: string }
  | { kind: "mermaid"; source: string; closed: boolean };

const MERMAID_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*mermaid[ \t]*$/i;
const MERMAID_CLOSE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/;

/** Split Mermaid fences before marked sees them, keeping ordinary Markdown untouched. */
export function splitMermaidBlocks(text: string, streaming = false): MarkdownPart[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const parts: MarkdownPart[] = [];
  let markdown: string[] = [];
  let fence: { marker: string; length: number } | undefined;
  const flush = () => {
    if (markdown.length) parts.push({ kind: "markdown", text: markdown.join("\n") });
    markdown = [];
  };
  for (let index = 0; index < lines.length;) {
    const line = lines[index]!;
    if (fence) {
      markdown.push(line);
      const closing = line.match(MERMAID_CLOSE);
      if (closing && closing[1]![0] === fence.marker && closing[1]!.length >= fence.length) fence = undefined;
      index += 1;
      continue;
    }
    const opening = line.match(MERMAID_OPEN);
    if (!opening) {
      const normalFence = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
      if (normalFence) fence = { marker: normalFence[1]![0], length: normalFence[1]!.length };
      markdown.push(line);
      index += 1;
      continue;
    }
    const marker = opening[1]![0];
    const openingLength = opening[1]!.length;
    let end = index + 1;
    while (end < lines.length) {
      const closing = lines[end]!.match(MERMAID_CLOSE);
      if (closing && closing[1]![0] === marker && closing[1]!.length >= openingLength) break;
      end += 1;
    }
    if (end === lines.length && !streaming) {
      markdown.push(...lines.slice(index));
      break;
    }
    flush();
    parts.push({ kind: "mermaid", source: lines.slice(index + 1, end).join("\n").replace(/^\n|\n$/g, ""), closed: end < lines.length });
    index = end < lines.length ? end + 1 : lines.length;
  }
  flush();
  return parts.length ? parts : [{ kind: "markdown", text }];
}
