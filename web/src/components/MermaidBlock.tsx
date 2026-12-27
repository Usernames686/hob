import { useEffect, useState } from "react";
import { copyText } from "../clipboard.ts";
import { loadMermaid } from "../mermaid.ts";
import { t } from "../../../shared/i18n.ts";

let nextId = 0;

export interface MermaidBlockProps {
  source: string;
  closed?: boolean;
}

function MermaidZoom({ svg, onClose }: { svg: string; onClose: () => void }) {
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "+" || event.key === "=") setZoom((value) => Math.min(value * 1.25, 4));
      else if (event.key === "-") setZoom((value) => Math.max(value / 1.25, 0.25));
      else if (event.key === "0") setZoom(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="mermaid-modal" role="dialog" aria-modal="true" aria-label={t("Mermaid 图表")} onClick={onClose}>
    <div className="mermaid-modal-body" onClick={(event) => event.stopPropagation()}>
      <div className="mermaid-modal-actions">
        <button type="button" onClick={() => setZoom((value) => Math.max(value / 1.25, 0.25))}>{t("缩小")}</button>
        <button type="button" onClick={() => setZoom(1)}>{t("重置")}</button>
        <button type="button" onClick={() => setZoom((value) => Math.min(value * 1.25, 4))}>{t("放大")}</button>
        <button type="button" onClick={onClose}>{t("关闭 Mermaid 图表")}</button>
      </div>
      <div className="mermaid-modal-svg" style={{ transform: `scale(${zoom})` }} dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  </div>;
}

export function MermaidBlock({ source, closed = true }: MermaidBlockProps) {
  const [dark, setDark] = useState(() => typeof document !== "undefined" && document.documentElement.classList.contains("dark"));
  const [svg, setSvg] = useState<string>();
  const [error, setError] = useState(false);
  const [sourceView, setSourceView] = useState(!closed);
  const [modal, setModal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setDark(root.classList.contains("dark")));
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setSourceView(!closed);
    if (!closed) return;
    let active = true;
    setSvg(undefined);
    setError(false);
    const id = `mermaid-${++nextId}`;
    void loadMermaid(dark).then((mermaid) => mermaid.render(id, source)).then((result) => {
      if (active) setSvg(result.svg);
    }).catch(() => {
      if (active) setError(true);
    });
    return () => { active = false; };
  }, [source, closed, dark]);

  const copy = () => {
    void copyText(source).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };
  const canShowDiagram = Boolean(svg) && !error;
  return <>
    <div className="mermaid-card">
      <div className="mermaid-head">
        <span className="mermaid-label">Mermaid</span>
        {closed ? <button type="button" onClick={() => setSourceView((value) => !value)}>{sourceView ? t("图表") : t("源码")}</button> : null}
        <button type="button" onClick={copy}>{copied ? t("已复制") : t("复制")}</button>
        {canShowDiagram ? <button type="button" onClick={() => setModal(true)}>{t("放大")}</button> : null}
      </div>
      {sourceView || !canShowDiagram ? <pre className="mermaid-source"><code>{source}</code></pre> : <button type="button" className="mermaid-svg" onClick={() => setModal(true)} aria-label={t("放大 Mermaid 图表")} dangerouslySetInnerHTML={{ __html: svg! }} />}
      {!closed ? <div className="mermaid-hint">{t("正在等待 Mermaid 代码块闭合")}</div> : null}
      {error ? <div className="mermaid-hint">{t("Mermaid 语法有误，已显示源码")}</div> : null}
    </div>
    {modal && svg ? <MermaidZoom svg={svg} onClose={() => setModal(false)} /> : null}
  </>;
}
