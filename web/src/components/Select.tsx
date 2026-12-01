import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons.tsx";
import { useLeave } from "../motion.ts";
import { positionPopup, revealOption, watchPopup } from "./popup-position.ts";

type Option = { value: string; label: string; meta?: string; disabled?: boolean; icon?: ReactNode };

export function Select({ value, onChange, options, disabled, className, title, displayLabel, displayIcon, align = "left", minPopupWidth = 0, "aria-label": label }: {
  value: string; onChange: (value: string) => void; options: Option[]; disabled?: boolean; className?: string; title?: string; displayLabel?: string; displayIcon?: ReactNode; align?: "left" | "right"; minPopupWidth?: number; "aria-label"?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const leave = useLeave(open, 165);
  const [active, setActive] = useState(-1);
  const hasMeta = options.some((option) => Boolean(option.meta));
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const show = () => {
    const selected = options.findIndex((option) => option.value === value && !option.disabled);
    setActive(selected >= 0 ? selected : options.findIndex((option) => !option.disabled));
    setOpen(true);
  };
  useLayoutEffect(() => {
    const button = trigger.current, box = popup.current;
    if (!open || !button || !box) return;
    return watchPopup(box, () => {
      // 选项文字与触发按钮的文字对齐。
      const padding = (el: Element) => parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const option = box.querySelector('[role="option"]');
      const shift = padding(box) + box.clientLeft + (option ? padding(option) : 0) - padding(button);
      const minWidth = Math.max(button.offsetWidth + shift * 2, minPopupWidth, hasMeta ? 280 : 0);
      box.style.minWidth = `min(${minWidth}px, calc(100vw - 16px))`;
      positionPopup(box, button, align, shift);
    }, button);
  }, [open, align, minPopupWidth, hasMeta]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!trigger.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) close(); };
    const dismiss = (event: Event) => { if (!popup.current?.contains(event.target as Node)) close(); };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [open]);
  useEffect(() => {
    if (open) revealOption(popup.current, active);
  }, [open, active]);
  const move = (direction: number, start = active) => {
    for (let i = start + direction; i >= 0 && i < options.length; i += direction) if (!options[i].disabled) { setActive(i); break; }
  };
  const choose = (index: number) => { const option = options[index]; if (option && !option.disabled) { onChange(option.value); close(); } };
  const selected = options.find((option) => option.value === value);
  return <>
    <button ref={trigger} type="button" className={`pick select-trigger${className ? ` ${className}` : ""}`} disabled={disabled} title={title} aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => open ? close() : show()} onKeyDown={(event) => {
      if (!open && ["Enter", " ", "ArrowDown"].includes(event.key)) { event.preventDefault(); show(); return; }
      if (!open) return;
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
      else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
      else if (event.key === "Home") { event.preventDefault(); move(1, -1); }
      else if (event.key === "End") { event.preventDefault(); move(-1, options.length); }
      else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(active); }
    }}><span className="select-value">{displayIcon !== undefined ? displayIcon : selected?.icon}<span>{displayLabel !== undefined ? displayLabel : selected?.label ?? ""}</span></span><Icon name="down" size={14} /></button>
    {leave.mounted && createPortal(<div ref={popup} className={`amenu select-popup${leave.leaving ? " leaving" : ""}`} role="listbox" aria-label={label} onScroll={(event) => event.stopPropagation()}>{options.map((option, index) => <button key={`${option.value}-${index}`} type="button" role="option" aria-selected={option.value === value} disabled={option.disabled} className={index === active ? "sel" : ""} onMouseEnter={() => !option.disabled && setActive(index)} onClick={() => choose(index)}><span className="select-value">{option.icon}<span>{option.label}</span></span>{option.meta ? <span className="select-meta">{option.meta}</span> : null}{option.value === value && <Icon name="check" size={15} />}</button>)}</div>, document.body)}
  </>;
}
