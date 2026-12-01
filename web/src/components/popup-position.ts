const MARGIN = 8;
const GAP = 6;

export function insideViewport(start: number, size: number, viewport: number) {
  return Math.max(MARGIN, Math.min(start, viewport - size - MARGIN));
}

export function positionPopup(box: HTMLElement, anchor: HTMLElement, align: "left" | "right", inset = 0, preferAbove = false) {
  const rect = anchor.getBoundingClientRect();
  // 按钮松开时还在从中心放大，用布局尺寸还原按压前的四条边。
  const dx = (anchor.offsetWidth - rect.width) / 2;
  const dy = (anchor.offsetHeight - rect.height) / 2;
  const topEdge = Math.min(rect.top - dy - GAP, window.innerHeight - MARGIN);
  const bottomEdge = Math.max(rect.bottom + dy + GAP, MARGIN);
  const above = Math.max(0, topEdge - MARGIN);
  const below = Math.max(0, window.innerHeight - bottomEdge - MARGIN);
  // 先按较大一侧测量，以免上一页的高度上限藏住新内容。offsetHeight 不受入场动画缩放影响。
  const available = Math.max(above, below);
  box.style.setProperty("--popup-space", `${available}px`);
  const height = box.offsetHeight;
  const up = preferAbove ? height <= above || above > below : height > below && above > below;
  const space = up ? above : below;
  if (space < available) box.style.setProperty("--popup-space", `${space}px`);

  const width = box.offsetWidth;
  const left = align === "right" ? rect.right + dx - width : rect.left - dx - inset;
  const usedHeight = Math.min(height, space);
  const top = up ? topEdge - usedHeight : bottomEdge;
  box.style.left = `${insideViewport(left, width, window.innerWidth)}px`;
  box.style.top = `${insideViewport(top, usedHeight, window.innerHeight)}px`;
  box.style.transformOrigin = `${up ? "bottom" : "top"} ${align}`;
}

export function watchPopup(box: HTMLElement, position: () => void, anchor?: HTMLElement) {
  position();
  const sizes = new ResizeObserver(position);
  sizes.observe(box);
  if (anchor) sizes.observe(anchor);
  // 已经顶到高度上限时，换一批选项也可能不会改变外框尺寸。
  const content = new MutationObserver(position);
  content.observe(box, { childList: true, characterData: true, subtree: true });
  window.addEventListener("resize", position);
  return () => {
    sizes.disconnect();
    content.disconnect();
    window.removeEventListener("resize", position);
  };
}

/** 只滚列表自身，避免 scrollIntoView 连带滚动外层、误关菜单。 */
export function revealOption(box: HTMLElement | null, index: number) {
  const item = box?.children[index] as HTMLElement | undefined;
  if (!box || !item) return;
  const top = item.offsetTop, bottom = top + item.offsetHeight;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
}
