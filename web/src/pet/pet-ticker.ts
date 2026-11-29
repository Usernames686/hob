// 所有活体宠物共用一条动画帧循环和一个指针监听。
type FrameListener = (now: number) => void;
type PointerListener = (event: PointerEvent) => void;

const frameListeners = new Set<FrameListener>();
const pointerListeners = new Set<PointerListener>();
let frameId: number | undefined;

function step(now: number) {
  frameId = undefined;
  for (const listener of frameListeners) listener(now);
  syncFrame();
}

function syncFrame() {
  if (document.visibilityState !== "hidden" && frameListeners.size > 0) {
    if (frameId === undefined) frameId = requestAnimationFrame(step);
  } else if (frameId !== undefined) {
    cancelAnimationFrame(frameId);
    frameId = undefined;
  }
}

export function subscribePetFrame(listener: FrameListener): () => void {
  frameListeners.add(listener);
  if (frameListeners.size === 1) document.addEventListener("visibilitychange", syncFrame);
  syncFrame();

  return () => {
    frameListeners.delete(listener);
    if (frameListeners.size === 0) document.removeEventListener("visibilitychange", syncFrame);
    syncFrame();
  };
}

function onPointerMove(event: PointerEvent) {
  for (const listener of pointerListeners) listener(event);
}

export function subscribePetPointer(listener: PointerListener): () => void {
  pointerListeners.add(listener);
  if (pointerListeners.size === 1) window.addEventListener("pointermove", onPointerMove, { passive: true });

  return () => {
    pointerListeners.delete(listener);
    if (pointerListeners.size === 0) window.removeEventListener("pointermove", onPointerMove);
  };
}
