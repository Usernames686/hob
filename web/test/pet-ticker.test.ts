import { afterEach, expect, it, vi } from "vitest";
import { petLayoutVersion, subscribePetFrame, subscribePetPointer } from "../src/pet/pet-ticker.ts";

function clock() {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  let focused = true;
  let next = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => focused });
  const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = next++; frames.set(id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  return {
    frames, win,
    frame() {
      vi.advanceTimersByTime(16);
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) run(performance.now());
    },
    focus(value: boolean) { focused = value; win.dispatchEvent(new Event(value ? "focus" : "blur")); },
    visibility(value: "hidden" | "visible") { doc.visibilityState = value; doc.dispatchEvent(new Event("visibilitychange")); },
  };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("runs focused pets at frame rate and lets settled or culled pets sleep", () => {
  const c = clock();
  const idle = vi.fn(() => Infinity);
  const busy = vi.fn(() => 0);
  const hero = vi.fn((now: number) => now + 2000);
  const a = subscribePetFrame(idle), b = subscribePetFrame(busy), h = subscribePetFrame(hero);
  try {
    a.wake(); b.wake(); h.wake();
    expect(c.frames.size).toBe(1);
    c.frame(); c.frame();
    expect(idle).toHaveBeenCalledTimes(1);
    expect(busy).toHaveBeenCalledTimes(2);
    b.sleep();
    expect(c.frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(1);
    h.sleep();
    expect(c.frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally { a.dispose(); b.dispose(); h.dispose(); }
});

it("throttles only visible busy pets in split screen and suspends every deadline while hidden", () => {
  const c = clock();
  let working = true;
  const busy = vi.fn(() => 0);
  const ambient = vi.fn((now: number) => now + 1000);
  const b = subscribePetFrame(busy, () => working), a = subscribePetFrame(ambient);
  try {
    b.wake(); a.wake(); c.frame();
    c.focus(false);
    a.wake(); b.wake();
    expect(c.frames.size).toBe(0);
    vi.advanceTimersByTime(44);
    expect(c.frames.size).toBe(0);
    vi.advanceTimersByTime(1);
    expect(c.frames.size).toBe(1);
    c.frame();
    expect(busy).toHaveBeenCalledTimes(2);
    expect(ambient).toHaveBeenCalledTimes(1);
    working = false; b.wake();
    expect(vi.getTimerCount()).toBe(0);
    c.frame();
    expect(busy).toHaveBeenCalledTimes(2);
    working = true; b.wake();
    c.visibility("hidden"); c.focus(true);
    b.wake(); a.wake();
    vi.advanceTimersByTime(3000);
    expect(c.frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    c.focus(false); c.visibility("visible"); c.frame();
    expect(busy).toHaveBeenCalledTimes(3);
    expect(ambient).toHaveBeenCalledTimes(1);
    b.sleep();
    expect(vi.getTimerCount()).toBe(0);
    c.focus(true); b.wake(); c.frame(); c.frame();
    expect(busy).toHaveBeenCalledTimes(5);
    expect(ambient).toHaveBeenCalledTimes(2);
  } finally { a.dispose(); b.dispose(); }
});

it("coalesces pointer input and only dispatches row-local events inside the subscribed row", () => {
  const c = clock();
  const pet = subscribePetFrame(() => Infinity);
  const row = new EventTarget() as HTMLElement;
  const local = vi.fn(), global = vi.fn();
  const stopLocal = subscribePetPointer(local, row);
  const stopGlobal = subscribePetPointer(global);
  try {
    const first = new Event("pointermove"), last = new Event("pointermove");
    c.win.dispatchEvent(first); c.win.dispatchEvent(last); c.frame();
    expect(global).toHaveBeenCalledExactlyOnceWith(last);
    expect(local).not.toHaveBeenCalled();
    row.dispatchEvent(first); row.dispatchEvent(last); c.frame();
    expect(local).toHaveBeenCalledExactlyOnceWith(last);
    row.dispatchEvent(first); row.dispatchEvent(new Event("pointerleave")); c.frame();
    expect(local).toHaveBeenCalledTimes(1);
    row.dispatchEvent(first); c.win.dispatchEvent(first); c.focus(false);
    row.dispatchEvent(last); c.win.dispatchEvent(last); c.frame();
    expect(local).toHaveBeenCalledTimes(1);
    expect(global).toHaveBeenCalledTimes(1);
    const version = petLayoutVersion();
    c.win.dispatchEvent(new Event("resize"));
    expect(petLayoutVersion()).toBeGreaterThan(version);
    expect(c.frames.size).toBe(0);
  } finally { stopLocal(); stopGlobal(); pet.dispose(); }
});
