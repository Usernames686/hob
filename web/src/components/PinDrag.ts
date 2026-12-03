// 置顶头像与列表行拖动：置顶区内拖动换先后，往下拖出置顶区取消置顶；列表行上下拖换顺序、往上拖进置顶区置顶。
// 换位置的算法在 ../pin-drag.ts，这里只管指针、拖动中的预览和落盘。
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { dropIndex, reorderAt, type Box } from "../pin-drag.ts";
import { closeAssistantMenu, getState, pinConversation, saveListOrder, savePinOrder, setHomeOrder, shallow, unpinConversation, useAppSelect, type State } from "../store.ts";

/** 拖动只在菜单开着、或者正在搜索时才改行为：切页不牵动这几行。 */
const pickMenuOpen = (s: State) => s.menu !== null;
const pickPinDrag = (s: State) => ({ menu: s.menu, query: s.query });

/** 按住后移动超过这么多像素才算在拖：点一下照旧打开对话，长按照旧弹菜单。 */
const SLOP = 6;

export interface PinHandlers {
  onPointerDown: (e: ReactPointerEvent) => void;
}

/** 一个置顶头像要接的东西：指针事件挂在头像上，抬起时的点击不算数。 */
export interface PinDragTarget {
  handlers: PinHandlers;
  takeMoved: () => boolean;
}

export interface PinDrag<T> {
  /** 包住头像那一层：从这里往下找带 data-pin 的头像格子 */
  grid: RefObject<HTMLDivElement | null>;
  /** 这一排是不是不让拖（搜索时只显示筛出来的几位，这时候排位置会把别的助手的挤掉） */
  locked: boolean;
  /** 拖动中的先后；没在拖就是传进来的先后 */
  order: T[];
  /** 正拖着的那一个助手或群 */
  lifted: string | null;
  /** 正拖到置顶区下方，松手将取消置顶 */
  unpin: boolean;
  /** 每个头像接的指针事件 */
  target: (id: string) => PinDragTarget;
  /** 包住头像那一层的类名：抬起的那一格加 lift，拖出置顶区再加 unpin */
  className: (id: string) => string | undefined;
}

type Point = { x: number; y: number };
type RowBox = { el: HTMLElement; id: string; box: DOMRect };
type Slot = { index: number; el: HTMLElement; after: boolean };

function rowSlot(rows: RowBox[], x: number, y: number): Slot | null {
  if (!rows.length) return null;
  const first = rows[0].box;
  const last = rows[rows.length - 1].box;
  if (x < first.left - 24 || x > first.right + 24 || y < first.top - 20 || y > last.bottom + 20) return null;
  const index = rows.findIndex(({ box }) => y < box.top + box.height / 2);
  return index < 0 ? { index: rows.length, el: rows[rows.length - 1].el, after: true } : { index, el: rows[index].el, after: false };
}

/** Geometry is shared by the preview and drop handlers for the duration of one press. */
function trackLayout(scope: ParentNode, grid: HTMLElement | null, lifted?: HTMLElement) {
  let bounds: DOMRect | undefined;
  let rows: RowBox[] | undefined;
  let pins: Map<string, Box> | undefined;
  let offset = { x: 0, y: 0 };
  let mark: Slot | null = null;
  function invalidate() { bounds = rows = pins = undefined; }
  const size = new ResizeObserver(invalidate);
  if (grid) size.observe(grid);
  if (scope instanceof HTMLElement) size.observe(scope);
  const children = new MutationObserver(invalidate);
  children.observe(scope, { childList: true, subtree: true });
  window.addEventListener("resize", invalidate);
  window.addEventListener("scroll", invalidate, true);

  function markRow(next: Slot | null) {
    if (next?.el === mark?.el && next?.after === mark?.after) return;
    mark?.el.classList.remove("drop-after", "drop-before");
    next?.el.classList.add(next.after ? "drop-after" : "drop-before");
    mark = next;
  }
  return {
    invalidate,
    bounds: () => grid && (bounds ??= grid.getBoundingClientRect()),
    rows: () => rows ??= Array.from(scope.querySelectorAll<HTMLElement>(".home-row[data-row]"))
      .filter((el) => !el.closest("[inert], .home-row-wrap.leave, .expand:not(.open)"))
      .map((el) => ({ el, id: el.dataset.row!, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0),
    pins() {
      if (pins) return pins;
      pins = new Map();
      for (const el of grid?.querySelectorAll<HTMLElement>("[data-pin]:not(.leave)") ?? []) {
        const { left, top, width, height } = el.getBoundingClientRect();
        pins.set(el.dataset.pin!, { left: left - (el === lifted ? offset.x : 0), top: top - (el === lifted ? offset.y : 0), width, height });
      }
      return pins;
    },
    move(x: number, y: number) {
      if (!lifted) return;
      offset = { x, y };
      lifted.style.translate = `${x}px ${y}px`;
    },
    markRow,
    dispose() {
      markRow(null);
      if (lifted) lifted.style.translate = "";
      size.disconnect();
      children.disconnect();
      window.removeEventListener("resize", invalidate);
      window.removeEventListener("scroll", invalidate, true);
    },
  };
}

function trackPointer(pointerId: number, move: (e: PointerEvent) => void, finish: (e: PointerEvent) => void) {
  const onMove = (e: PointerEvent) => { if (e.pointerId === pointerId) move(e); };
  const onFinish = (e: PointerEvent) => { if (e.pointerId === pointerId) finish(e); };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onFinish);
  window.addEventListener("pointercancel", onFinish);
  return () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onFinish);
    window.removeEventListener("pointercancel", onFinish);
  };
}

export function usePinDrag<T extends { id: string }>(pins: T[], locked = false): PinDrag<T> {
  const menuOpen = useAppSelect(pickMenuOpen);
  const grid = useRef<HTMLDivElement | null>(null);
  const [orderIds, setOrderIds] = useState<string[] | null>(null);
  const [press, setPress] = useState<{ id: string; pointerId: number; el: HTMLElement; from: Point; grab: Point } | null>(null);
  const [lifted, setLifted] = useState<string | null>(null);
  const [unpin, setUnpin] = useState(false);
  const moved = useRef(false);
  const ids = useRef<string[]>([]);
  const redraw = useRef<(() => void) | null>(null);

  const order = useMemo(() => {
    if (!orderIds) return pins;
    const byId = new Map(pins.map((pin) => [pin.id, pin]));
    const out: T[] = [];
    for (const id of orderIds) {
      const pin = byId.get(id);
      if (pin) { out.push(pin); byId.delete(id); }
    }
    return out.concat([...byId.values()]);
  }, [orderIds, pins]);

  useLayoutEffect(() => {
    ids.current = order.map((pin) => pin.id);
    redraw.current?.();
  }, [order]);

  useLayoutEffect(() => {
    const root = grid.current;
    if (!press || !root) return;
    const layout = trackLayout(root.closest(".side, .mpane") ?? document, root, press.el);
    let pos = press.from;
    let active = false;
    const position = () => {
      const box = layout.pins().get(press.id);
      if (active && box) layout.move(pos.x - press.grab.x - box.left, pos.y - press.grab.y - box.top);
    };
    redraw.current = () => { layout.invalidate(); position(); };
    function outside(x: number, y: number) {
      const r = layout.bounds();
      return !!r && y > r.bottom + 20 && x >= r.left - 40 && x <= r.right + 40;
    }
    function reorder(x: number, y: number) {
      // Slot coordinates follow DOM order even if React has not committed the last move yet.
      const slots = [...layout.pins()].filter(([id]) => ids.current.includes(id)).map(([, box]) => box);
      return slots.length === ids.current.length ? reorderAt(ids.current, slots, press!.id, x, y) : ids.current;
    }
    const stop = trackPointer(press.pointerId, (e) => {
      pos = { x: e.clientX, y: e.clientY };
      if (!active) {
        if (Math.abs(pos.x - press.from.x) <= SLOP && Math.abs(pos.y - press.from.y) <= SLOP) return;
        active = moved.current = true;
        closeAssistantMenu();
        setLifted(press.id);
      }
      const out = outside(pos.x, pos.y);
      const at = out ? rowSlot(layout.rows(), pos.x, pos.y) : null;
      const next = out ? ids.current : reorder(pos.x, pos.y);
      position();
      layout.markRow(at);
      setUnpin(out);
      if (next !== ids.current) { ids.current = next; setOrderIds(next); }
    }, (e) => {
      setPress(null);
      setLifted(null);
      setOrderIds(null);
      setUnpin(false);
      if (!active || e.type === "pointercancel" || !ids.current.includes(press.id)) return;
      if (!outside(e.clientX, e.clientY)) {
        void savePinOrder(reorder(e.clientX, e.clientY));
        return;
      }
      const rows = layout.rows();
      const at = rowSlot(rows, e.clientX, e.clientY);
      void (async () => {
        if (await unpinConversation(press.id) || !at) return;
        const next = rows.map((row) => row.id).filter((id) => id !== press.id);
        next.splice(at.index, 0, press.id);
        if (getState().homeOrder !== "custom") setHomeOrder("custom");
        await saveListOrder(next);
      })();
    });
    return () => { stop(); layout.dispose(); redraw.current = null; };
  }, [press]);

  const target = (id: string): PinDragTarget => ({
    handlers: {
      onPointerDown(e) {
        if (menuOpen || locked || (e.pointerType === "mouse" && e.button !== 0)) return;
        const el = e.currentTarget.closest<HTMLElement>("[data-pin]");
        if (!el) return;
        const r = el.getBoundingClientRect();
        moved.current = false;
        setPress({ id, pointerId: e.pointerId, el, from: { x: e.clientX, y: e.clientY }, grab: { x: e.clientX - r.left, y: e.clientY - r.top } });
      },
    },
    takeMoved() { const was = moved.current; moved.current = false; return was; },
  });
  return { grid, locked, order, lifted, unpin, target, className: (id) => lifted === id ? (unpin ? "lift unpin" : "lift") : undefined };
}

/**
 * 会话行（助手或群）按住拖：拖进置顶区就置顶，落在哪一格就排在哪；
 * 在列表里上下拖就换先后（自动切到固定顺序并保存 listOrder）。只接鼠标，触摸编辑时按住把手拖。
 */
export function useRowToPin(item: { id: string; pinned: boolean; hidden: boolean }, reorder = false) {
  const app = useAppSelect(pickPinDrag, shallow);
  const menuOpen = app.menu !== null;
  // 搜索时日常只显示筛出来的几位，换先后会把别的挤乱：只许拖进置顶
  const searching = app.query.trim().length > 0;
  const [press, setPress] = useState<{ pointerId: number; from: Point; scope: ParentNode } | null>(null);
  const [pos, setPos] = useState<(Point & { over: boolean }) | null>(null);
  const moved = useRef(false);

  useLayoutEffect(() => {
    if (!press) return;
    const root = press.scope.querySelector<HTMLElement>(".pins:not(.locked), .mpins:not(.locked)");
    const layout = trackLayout(press.scope, root);
    const over = (x: number, y: number) => {
      const r = layout.bounds();
      return !!r && x >= r.left && x <= r.right && y >= r.top - 12 && y <= r.bottom + 12;
    };
    const stop = trackPointer(press.pointerId, (e) => {
      if (!moved.current) {
        if (Math.abs(e.clientX - press.from.x) <= SLOP && Math.abs(e.clientY - press.from.y) <= SLOP) return;
        moved.current = true;
        closeAssistantMenu();
      }
      const hit = over(e.clientX, e.clientY);
      let at: Slot | null = null;
      if (!hit && !searching && !item.hidden) {
        const rows = layout.rows();
        at = rowSlot(rows, e.clientX, e.clientY);
        const from = rows.findIndex((row) => row.id === item.id);
        if (from >= 0 && (from === at?.index || from + 1 === at?.index)) at = null;
      }
      layout.markRow(at);
      root?.classList.toggle("drop", hit);
      setPos({ x: e.clientX, y: e.clientY, over: hit });
    }, (e) => {
      setPress(null);
      setPos(null);
      if (!moved.current || e.type === "pointercancel") return;
      if (!over(e.clientX, e.clientY)) {
        if (searching || item.hidden) return;
        const rows = layout.rows();
        const at = rowSlot(rows, e.clientX, e.clientY);
        if (!at) return;
        const ids = rows.map((row) => row.id);
        const from = ids.indexOf(item.id);
        const to = at.index > from ? at.index - 1 : at.index;
        if (from < 0 || to === from) return;
        ids.splice(from, 1);
        ids.splice(to, 0, item.id);
        if (getState().homeOrder !== "custom") setHomeOrder("custom");
        void saveListOrder(ids);
        return;
      }
      const cells = layout.pins();
      const ids = [...cells.keys()];
      const boxes = [...cells.values()];
      const at = dropIndex(boxes, e.clientX, e.clientY);
      const box = boxes[at];
      const index = box ? at + Number(e.clientX > box.left + box.width / 2) : ids.length;
      void (async () => {
        if (await pinConversation(item.id)) return;
        await savePinOrder([...ids.slice(0, index), item.id, ...ids.slice(index)]);
      })();
    });
    return () => { stop(); layout.dispose(); root?.classList.remove("drop"); };
  }, [press, item.id, item.hidden, searching]);

  return {
    onPointerDown(e: ReactPointerEvent) {
      // 触摸只在编辑时按住把手才拖，别处照常滚动
      const onGrip = e.target instanceof Element && e.target.closest(".grip") !== null;
      if (e.pointerType !== "mouse" && !(reorder && onGrip) || e.pointerType === "mouse" && e.button !== 0 || menuOpen) return;
      moved.current = false;
      setPress({ pointerId: e.pointerId, from: { x: e.clientX, y: e.clientY }, scope: e.currentTarget.closest(".side, .mpane") ?? document });
    },
    /** 拖着走的那个小头像的位置；没在拖是 null */
    ghost: pos,
    takeMoved() {
      const was = moved.current;
      moved.current = false;
      return was;
    },
  };
}
