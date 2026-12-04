// A pet returns its next deadline: 0 for another frame, Infinity when settled.
type FrameListener = (now: number) => number;
type PointerListener = (event: PointerEvent) => void;
type PetClock = { at: number; lastFrame: number; isBusy?: () => boolean };
const deadlines = new Map<FrameListener, PetClock>();
const UNFOCUSED_FRAME_MS = 45;
const pointers = new Set<PointerListener>();
const zoneMoves = new Map<PointerListener, PointerEvent>();
let frame = 0;
let timer = 0;
let timerAt = Infinity;
let pointer: PointerEvent | undefined;
let focused = false;
let layoutVersion = 0;

export function petLayoutVersion() { return layoutVersion; }
function invalidateLayout() { layoutVersion++; }

function cancel() {
  cancelAnimationFrame(frame);
  window.clearTimeout(timer);
  frame = timer = 0;
  timerAt = Infinity;
}

function deadline(pet: PetClock) {
  if (focused) return pet.at;
  return pet.isBusy?.() ? Math.max(pet.at, pet.lastFrame + UNFOCUSED_FRAME_MS) : Infinity;
}

function schedule() {
  if (document.visibilityState === "hidden") return;
  let next = pointer || zoneMoves.size ? 0 : Infinity;
  for (const pet of deadlines.values()) next = Math.min(next, deadline(pet));
  if (next !== timerAt) {
    window.clearTimeout(timer);
    timer = 0;
    timerAt = Infinity;
  }
  if (next <= performance.now()) {
    if (!frame) frame = requestAnimationFrame(step);
  } else {
    cancelAnimationFrame(frame);
    frame = 0;
    if (Number.isFinite(next) && !timer) {
      timerAt = next;
      timer = window.setTimeout(() => { timer = 0; timerAt = Infinity; schedule(); }, Math.max(1, next - performance.now()));
    }
  }
}

function step(now: number) {
  const event = pointer;
  pointer = undefined;
  if (event) for (const listener of pointers) listener(event);
  for (const [listener, move] of zoneMoves) listener(move);
  zoneMoves.clear();
  for (const [listener, pet] of deadlines) {
    if (deadline(pet) <= now) {
      pet.lastFrame = now;
      pet.at = listener(now);
    }
  }
  frame = 0;
  schedule();
}

function focusChanged(event?: Event) {
  focused = event?.type !== "blur" && document.hasFocus();
  invalidateLayout();
  if (!focused || document.visibilityState === "hidden") { pointer = undefined; zoneMoves.clear(); }
  if (document.visibilityState === "hidden") cancel();
  else schedule();
}

function move(event: PointerEvent) {
  if (!focused || document.visibilityState === "hidden") return;
  pointer = event;
  if (!frame) schedule();
}

export function subscribePetFrame(listener: FrameListener, isBusy?: () => boolean) {
  const pet = { at: Infinity, lastFrame: -Infinity, isBusy };
  deadlines.set(listener, pet);
  if (deadlines.size === 1) {
    focusChanged();
    document.addEventListener("visibilitychange", focusChanged);
    window.addEventListener("focus", focusChanged);
    window.addEventListener("blur", focusChanged);
    window.addEventListener("resize", invalidateLayout);
    window.addEventListener("scroll", invalidateLayout, true);
  }
  return {
    wake() { pet.at = 0; if (!frame || !focused) schedule(); },
    sleep() { pet.at = Infinity; schedule(); },
    dispose() {
      deadlines.delete(listener);
      if (deadlines.size) { schedule(); return; }
      cancel();
      pointer = undefined;
      document.removeEventListener("visibilitychange", focusChanged);
      window.removeEventListener("focus", focusChanged);
      window.removeEventListener("blur", focusChanged);
      window.removeEventListener("resize", invalidateLayout);
      window.removeEventListener("scroll", invalidateLayout, true);
    },
  };
}

export function subscribePetPointer(listener: PointerListener, zone?: HTMLElement | null) {
  if (zone) {
    const moveInZone = (event: PointerEvent) => {
      if (!focused || document.visibilityState === "hidden") return;
      zoneMoves.set(listener, event);
      if (!frame) schedule();
    };
    const leave = () => { zoneMoves.delete(listener); };
    zone.addEventListener("pointermove", moveInZone, { passive: true });
    zone.addEventListener("pointerleave", leave);
    return () => {
      leave();
      zone.removeEventListener("pointermove", moveInZone);
      zone.removeEventListener("pointerleave", leave);
    };
  }
  pointers.add(listener);
  if (pointers.size === 1) window.addEventListener("pointermove", move, { passive: true });
  return () => {
    pointers.delete(listener);
    if (!pointers.size) { window.removeEventListener("pointermove", move); pointer = undefined; }
  };
}
