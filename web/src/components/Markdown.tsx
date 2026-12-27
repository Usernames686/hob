import { t } from "../../../shared/i18n.ts";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { copyText } from "../clipboard.ts";
import { iconSvg } from "../icons.tsx";
import { hasCode, hasMath, isHighlightLoaded, isMathLoaded, loadHighlight, loadMath, renderInlineMarkdown, renderMarkdown } from "../markdown.ts";
import { getKnowledgeEntry, openFilePreview, setNotice } from "../store.ts";
import { ApiError } from "../api.ts";
import { parseKnowledgeLink } from "../../../shared/knowledge.ts";
import { knowledgeFind } from "../knowledge-highlight.ts";
import { MermaidBlock } from "./MermaidBlock.tsx";
export { splitMermaidBlocks, type MarkdownPart } from "../mermaid-markdown.ts";
import { splitMermaidBlocks } from "../mermaid-markdown.ts";

export async function openKnowledgeCitation(entryId: string, chunk?: number) {
  try {
    const view = await getKnowledgeEntry(entryId, chunk);
    openFilePreview(view.entry.path, view.entry.name, { find: view.chunk ? knowledgeFind(view.chunk.text) : undefined, page: view.chunk?.page });
  } catch (e) {
    setNotice(e instanceof ApiError && e.status === 404 ? t("这份资料已经删除") : t("无法打开资料：{error}", { error: e instanceof Error ? e.message : String(e) }));
  }
}

export function Markdown({ text, className, inline, streaming, mentions, onMathRendered, onCodeHighlighted }: { text: string; className?: string; inline?: boolean; streaming?: boolean; mentions?: string[]; onMathRendered?: () => void; onCodeHighlighted?: () => void }) {
  const [mathVersion, refresh] = useState(0);
  const [codeVersion, refreshCode] = useState(0);
  const parts = useMemo(() => inline ? [{ kind: "markdown" as const, text }] : splitMermaidBlocks(text, streaming), [text, inline, streaming]);
  const normalText = useMemo(() => parts.filter((part) => part.kind === "markdown").map((part) => part.text).join("\n"), [parts]);
  const mathLoaded = isMathLoaded();
  const highlightLoaded = isHighlightLoaded();
  useEffect(() => {
    let active = true;
    if (!mathLoaded && hasMath(normalText)) void loadMath().then(() => { if (active) refresh((n) => n + 1); }).catch(() => {});
    if (!inline && !highlightLoaded && hasCode(normalText)) {
      void loadHighlight().then(() => { if (active) refreshCode((n) => n + 1); }).catch(() => {});
    }
    return () => { active = false; };
  }, [normalText, inline, mathLoaded, highlightLoaded]);
  useEffect(() => { if (mathVersion) onMathRendered?.(); }, [mathVersion, onMathRendered]);
  useEffect(() => { if (codeVersion) onCodeHighlighted?.(); }, [codeVersion, onCodeHighlighted]);
  // 整个界面跟着一份状态重画（回首页、任务进度推送），正文没变就不再解析一遍，长任务、长对话才不卡
  const mentionKey = mentions?.join("\n");
  const rendered = useMemo(() => parts.map((part) => part.kind === "mermaid" ? part : { ...part, html: inline ? renderInlineMarkdown(part.text) : renderMarkdown(part.text, mentions) }), [parts, inline, mentionKey, mathLoaded, highlightLoaded, mathVersion, codeVersion]);
  const singleHtml = rendered.length === 1 && rendered[0]!.kind === "markdown"
    ? rendered[0]!.html + (streaming ? '<span class="cur"></span>' : "")
    : undefined;
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>("a.knowledge-citation");
    const citation = link && parseKnowledgeLink(link.getAttribute("href") ?? "");
    if (citation) {
      event.preventDefault(); event.stopPropagation();
      void openKnowledgeCitation(citation.entryId, citation.chunk);
      return;
    }
    const file = (event.target as Element).closest<HTMLAnchorElement>("a.file-link");
    if (file) {
      event.preventDefault(); event.stopPropagation();
      const href = file.getAttribute("href") ?? "";
      let path = href;
      try { path = decodeURIComponent(href); } catch { /* 地址里有落单的 %：照原样当路径 */ }
      openFilePreview(path, path.split("/").pop() || path);
      return;
    }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(".code-copy");
    if (!button) return;
    event.stopPropagation();
    const code = button.closest(".code-block")?.querySelector("code")?.textContent ?? "";
    void copyText(code.endsWith("\n") ? code.slice(0, -1) : code).then((ok) => {
      if (!ok) { setNotice(t("复制失败：浏览器不允许写入剪贴板")); return; }
      button.classList.add("copied");
      button.innerHTML = iconSvg("check", 15);
      button.setAttribute("aria-label", t("已复制"));
      window.setTimeout(() => { button.classList.remove("copied"); button.innerHTML = iconSvg("copy", 15); button.setAttribute("aria-label", t("复制代码")); }, 1500);
    });
  };
  if (singleHtml !== undefined) return <div className={className} onClick={onClick} dangerouslySetInnerHTML={{ __html: singleHtml }} />;
  return <div className={className} onClick={onClick}>
    {rendered.map((part, index) => part.kind === "mermaid"
      ? <MermaidBlock key={`mermaid-${index}`} source={part.source} closed={part.closed} />
      : <div key={`markdown-${index}`} className="markdown-segment" dangerouslySetInnerHTML={{ __html: part.html + (streaming && index === rendered.length - 1 ? '<span class="cur"></span>' : "") }} />)}
  </div>;
}
