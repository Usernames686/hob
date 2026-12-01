import { afterEach, expect, it, vi } from "vitest";
import { positionPopup, watchPopup } from "../src/components/popup-position.ts";

afterEach(() => vi.unstubAllGlobals());

it("主菜单切长列表、窗口缩小和返回时按未缩放尺寸紧贴按钮", () => {
  const viewport = { innerWidth: 400, innerHeight: 450 };
  vi.stubGlobal("window", viewport);
  const anchor = {
    offsetWidth: 40, offsetHeight: 40,
    // 按钮按压动画缩成 90%，布局边界为 (352, 260) 到 (392, 300)。
    getBoundingClientRect: () => ({ left: 354, right: 390, top: 262, bottom: 298, width: 36, height: 36 }),
  } as HTMLElement;
  let naturalHeight = 100, cap = Infinity;
  const style = { left: "", top: "", transformOrigin: "", setProperty: (_: string, value: string) => { cap = parseFloat(value); } };
  const box = { style, offsetWidth: 200, get offsetHeight() { return Math.min(naturalHeight, cap); } } as HTMLElement;
  const place = () => positionPopup(box, anchor, "left");

  place();
  expect([style.left, style.top, cap]).toEqual(["192px", "306px", 136]);
  naturalHeight = 600;
  place();
  expect([style.top, cap, style.transformOrigin]).toEqual(["8px", 246, "bottom left"]);
  viewport.innerHeight = 550;
  naturalHeight = 245;
  place();
  expect([style.top, cap]).toEqual(["9px", 246]);
  viewport.innerWidth = 300;
  naturalHeight = 100;
  place();
  expect([style.left, style.top, cap]).toEqual(["92px", "306px", 236]);

  positionPopup(box, anchor, "right", 0, true);
  expect([style.left, style.top, style.transformOrigin]).toEqual(["92px", "154px", "bottom right"]);

  naturalHeight = 1000;
  const upperLeft = { ...anchor, getBoundingClientRect: () => ({ left: 0, right: 40, width: 40, top: 10, bottom: 50, height: 40 }) } as HTMLElement;
  positionPopup(box, upperLeft, "right");
  expect([style.left, style.top, cap]).toEqual(["8px", "56px", 486]);
});

it("监听菜单、触发器、内容与窗口变化，关闭后释放监听", () => {
  const viewport = new EventTarget();
  vi.stubGlobal("window", viewport);
  const observers: Observer[] = [];
  class Observer {
    observe = vi.fn();
    disconnect = vi.fn();
    constructor(readonly notify: () => void) { observers.push(this); }
  }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("MutationObserver", Observer);
  const box = {} as HTMLElement, anchor = {} as HTMLElement;
  const position = vi.fn();
  const close = watchPopup(box, position, anchor);
  expect(position).toHaveBeenCalledOnce();
  expect(observers[0].observe.mock.calls).toEqual([[box], [anchor]]);
  expect(observers[1].observe).toHaveBeenCalledWith(box, expect.objectContaining({ subtree: true, childList: true }));
  for (const observer of observers) observer.notify();
  viewport.dispatchEvent(new Event("resize"));
  expect(position).toHaveBeenCalledTimes(4);
  close();
  for (const observer of observers) expect(observer.disconnect).toHaveBeenCalledOnce();
  viewport.dispatchEvent(new Event("resize"));
  expect(position).toHaveBeenCalledTimes(4);
});
