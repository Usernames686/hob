import { useEffect, useId, useRef, type RefObject } from "react";
import {
  PET_EXPRESSIONS, PET_SHAPES, PET_STATES, Spring, clamp, rgba, ringToPath, smoothRing,
  type PetActionId, type PetExpressionId, type PetShapeId, type PetStateId, type Point2,
} from "../../../shared/pet.ts";
import { petLayoutVersion, subscribePetFrame, subscribePetPointer } from "./pet-ticker.ts";

type Look = readonly [turn: number, gazeY: number];
const CENTER = 114.5;
const SPHERE_RADIUS = 104;
const STRAIGHT_AHEAD: Look = [0, 0];
const AMBIENT_EXPRESSIONS: readonly PetExpressionId[] = ["wink", "curious", "happy"];
const FOCUS_EXPRESSIONS: readonly PetExpressionId[] = ["curious", "happy", "wink"];
const POKE_ACTIONS: readonly PetActionId[] = ["squish", "bounce", "peek", "celebrate", "shake"];

type Face = Pick<(typeof PET_EXPRESSIONS)[PetExpressionId], "left" | "right" | "gap" | "offsetY">;
type PetAppearance = {
  shape: PetShapeId;
  body: string;
  eye: string;
  isDarkBody: boolean;
};

function eyeTransform(side: -1 | 1, face: Pick<Face, "gap" | "offsetY">, scale: number, shiftY: number, look: Look, blink = 1) {
  const [turn, gazeY] = look;
  const baseLongitude = Math.asin(clamp((side * face.gap * scale) / SPHERE_RADIUS, -0.68, 0.68));
  const longitude = baseLongitude + (turn * Math.PI) / 180;
  const perspective = clamp(Math.cos(longitude) / Math.cos(baseLongitude), 0.14, 1.32);
  const pitch = Math.cos(Math.asin(clamp(gazeY / SPHERE_RADIUS, -0.55, 0.55)));
  const x = CENTER + SPHERE_RADIUS * Math.sin(longitude);
  const y = CENTER + (face.offsetY + gazeY) * scale + shiftY;
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${(perspective * scale).toFixed(3)} ${(blink * pitch * scale).toFixed(3)})`;
}

function staticEyes(shape: PetShapeId, expression: PetExpressionId, look: Look) {
  const { scale, shiftY } = PET_SHAPES[shape].eye;
  const face = PET_EXPRESSIONS[expression];
  return {
    leftD: face.leftD,
    rightD: face.rightD,
    leftTransform: eyeTransform(-1, face, scale, shiftY, look),
    rightTransform: eyeTransform(1, face, scale, shiftY, look),
  };
}

export function StaticPet({ shape, body, eye, isDarkBody, expression = "neutral", defaultLook = STRAIGHT_AHEAD }: PetAppearance & {
  expression?: PetExpressionId;
  defaultLook?: Look;
}) {
  const eyes = staticEyes(shape, expression, defaultLook);
  return (
    <svg className={`pet-svg pet-static${isDarkBody ? " pet-obsidian" : ""}`} viewBox="-14 -14 257 257" aria-hidden="true">
      <path className="pet-body" d={PET_SHAPES[shape].pathD} fill={body} />
      <g className="pet-eyes">
        <path d={eyes.leftD} fill={eye} transform={eyes.leftTransform} />
        <path d={eyes.rightD} fill={eye} transform={eyes.rightTransform} />
      </g>
    </svg>
  );
}

type LivePetProps = PetAppearance & {
  glow: string;
  state: PetStateId;
  interactive: boolean;
  draggable: boolean;
  follow: boolean;
  followZone?: RefObject<HTMLElement | null>;
  defaultLook?: Look;
  focusLook?: Look;
  glowEnabled: boolean;
  morphBounce?: boolean;
  ambient?: boolean;
  action?: PetActionId;
  actionSeq?: number;
  peekDelay?: number;
};

function createEngine(shapeKey: PetShapeId, stateKey: PetStateId, defaultLook: Look, focusLook: Look | undefined) {
  const shape = PET_SHAPES[shapeKey];
  const state = PET_STATES[stateKey];
  const [turn, gazeY] = focusLook ?? (stateKey === "idle" ? defaultLook : state.lookBias);
  const now = performance.now();
  return {
    initialPath: shape.pathD,
    initialEyes: staticEyes(shapeKey, state.expression, [turn, gazeY]),
    shapeKey,
    stateKey,
    exprKey: state.expression as PetExpressionId,
    shapeFrom: shape.ring,
    shapeTo: shape.ring,
    exprFrom: PET_EXPRESSIONS[state.expression] as Face,
    exprTo: PET_EXPRESSIONS[state.expression] as Face,
    shapeMorph: new Spring(1, 210, 18, 0.85),
    exprMorph: new Spring(1, 240, 21, 0.78),
    eyeScale: new Spring(shape.eye.scale, 200, 19, 0.85),
    eyeShiftY: new Spring(shape.eye.shiftY, 200, 19, 0.85),
    sx: new Spring(1, 230, 14.5, 0.78),
    sy: new Spring(1, 230, 14.5, 0.78),
    tx: new Spring(0, 185, 14.5, 0.82),
    ty: new Spring(0, 185, 14.5, 0.82),
    rot: new Spring(0, 180, 15, 0.85),
    turn: new Spring(turn, 135, 16.5, 0.9),
    gazeY: new Spring(gazeY, 135, 16.5, 0.9),
    defaultLook,
    focusLook,
    follow: false,
    interactive: false,
    draggable: false,
    glowEnabled: false,
    ambient: false,
    targetTurn: 0,
    targetGazeY: 0,
    targetTilt: 0,
    lastPointerAt: 0,
    pointerInZone: false,
    idleGlanceTurn: 0,
    idleGlanceY: 0,
    nextGlanceAt: now + 1800 + Math.random() * 2800,
    nextDramaAt: now + 10000 + Math.random() * 8000,
    dramaCycle: Math.floor(Math.random() * AMBIENT_EXPRESSIONS.length),
    nextFocusBeatAt: 0,
    focusBeatCycle: 0,
    nextPeekAt: Infinity,
    dragPointer: undefined as number | undefined,
    dragMoved: false,
    dragSurprised: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOffsetX: 0,
    dragOffsetY: 0,
    lastDragX: 0,
    pokeStreak: 0,
    pokeResetAt: 0,
    rubLastX: 0,
    rubDir: 0,
    rubFlips: 0,
    rubWindowStart: 0,
    rubCooldownAt: 0,
    actionCycle: 0,
    suppressClickUntil: 0,
    flashUntil: 0,
    blinkStart: 0,
    nextBlinkAt: state.blink ? now + 1500 + Math.random() * 2600 : Infinity,
    activeAction: undefined as PetActionId | undefined,
    actionStart: 0,
    actionPhase: 0,
    lastTime: now,
    phaseOffset: Math.random() * 5000,
  };
}

type Engine = ReturnType<typeof createEngine>;

function interpolateRing(from: Point2[], to: Point2[], amount: number): Point2[] {
  return from.map(([x, y], i) => [x + (to[i][0] - x) * amount, y + (to[i][1] - y) * amount]);
}

function currentShapeRing(e: Engine): Point2[] {
  return interpolateRing(e.shapeFrom, e.shapeTo, clamp(e.shapeMorph.x, 0, 1.08));
}

function currentFace(e: Engine): Face {
  const { exprFrom: from, exprTo: to } = e;
  const amount = clamp(e.exprMorph.x, 0, 1.08);
  return {
    left: interpolateRing(from.left, to.left, amount),
    right: interpolateRing(from.right, to.right, amount),
    gap: from.gap + (to.gap - from.gap) * amount,
    offsetY: from.offsetY + (to.offsetY - from.offsetY) * amount,
  };
}

function setExpression(e: Engine, key: PetExpressionId) {
  if (e.exprKey === key) return;
  e.exprFrom = currentFace(e);
  e.exprTo = PET_EXPRESSIONS[key];
  e.exprKey = key;
  e.exprMorph.snap(0);
}

function flashExpression(e: Engine, key: PetExpressionId, until: number) {
  setExpression(e, key);
  e.flashUntil = until;
}

function triggerAction(e: Engine, action: PetActionId, now: number) {
  e.activeAction = action;
  e.actionStart = now;
  e.actionPhase = 0;
  switch (action) {
    case "bounce":
      e.sx.impulse(2.2);
      e.sy.impulse(-2.2);
      e.ty.impulse(1.6);
      flashExpression(e, "squeeze", now + 170);
      break;
    case "shake":
      e.rot.impulse(5.2);
      flashExpression(e, "squeeze", now + 680);
      break;
    case "peek":
      flashExpression(e, "curious", now + 1100);
      break;
    case "pinch":
      e.sx.impulse(-3.2);
      e.sy.impulse(3);
      flashExpression(e, "squeeze", now + 700);
      break;
    case "squish":
      e.sx.impulse(3.6);
      e.sy.impulse(-3.6);
      e.ty.impulse(2.2);
      flashExpression(e, "squeeze", now + 580);
      break;
    case "celebrate":
      e.sy.impulse(-2.4);
      e.sx.impulse(2);
      flashExpression(e, "happy", now + 1250);
      break;
  }
}

function scheduleBlink(e: Engine, now: number) {
  const range = PET_STATES[e.stateKey].blink;
  e.nextBlinkAt = range ? now + range[0] + Math.random() * (range[1] - range[0]) : Infinity;
}

function blinkScale(e: Engine, now: number) {
  if (!e.blinkStart) return 1;
  const t = (now - e.blinkStart) / 230;
  if (t >= 1) {
    e.blinkStart = 0;
    return 1;
  }
  return Math.max(t < 0.4 ? 1 - t / 0.4 : (t - 0.4) / 0.6, 0.06);
}

function clearPointerLook(e: Engine) {
  e.pointerInZone = false;
  e.targetTurn = 0;
  e.targetGazeY = 0;
  e.targetTilt = 0;
}

function isMorphing(spring: Spring) {
  return Math.abs(spring.x - 1) > 0.0005 || Math.abs(spring.v) > 0.0005;
}

function isSettled(spring: Spring, target: number) {
  return Math.abs(spring.x - target) < 0.001 && Math.abs(spring.v) < 0.001;
}

export function LivePet({
  shape, body, eye, glow, isDarkBody, state, interactive, draggable, follow, followZone,
  defaultLook = STRAIGHT_AHEAD, focusLook, glowEnabled, morphBounce = false, ambient = false,
  action, actionSeq = 0, peekDelay,
}: LivePetProps) {
  const uid = useId().replace(/:/g, "");
  const haloGradId = `pet-halo-${uid}`;
  const clipId = `pet-clip-${uid}`;
  const hostRef = useRef<HTMLDivElement>(null);
  const rigRef = useRef<SVGGElement>(null);
  const haloRef = useRef<SVGCircleElement>(null);
  const bodyRef = useRef<SVGPathElement>(null);
  const clipRef = useRef<SVGPathElement>(null);
  const leftEyeRef = useRef<SVGPathElement>(null);
  const rightEyeRef = useRef<SVGPathElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const e = engineRef.current ??= createEngine(shape, state, defaultLook, focusLook);

  const wake = useRef<(() => void) | undefined>(undefined);
  const zoneRef = useRef(followZone);
  zoneRef.current = followZone;
  const zoneElement = followZone?.current ?? null;

  useEffect(() => {
    const zone = zoneElement ?? followZone?.current;
    if (!zone) return;
    const onLeave = () => {
      if (e.dragPointer === undefined && e.pointerInZone) { clearPointerLook(e); wake.current?.(); }
    };
    zone.addEventListener("pointerleave", onLeave);
    return () => zone.removeEventListener("pointerleave", onLeave);
  }, [e, followZone, zoneElement]);

  useEffect(() => {
    const previousFocus = e.focusLook;
    e.defaultLook = defaultLook;
    e.focusLook = focusLook;
    e.follow = follow;
    e.interactive = interactive;
    e.draggable = draggable;
    e.glowEnabled = glowEnabled;
    e.ambient = ambient;
    if (!follow && e.dragPointer === undefined) clearPointerLook(e);
    // 胶体随输入光标移动轻轻点头。
    if (focusLook && previousFocus && Math.abs(focusLook[0] - previousFocus[0]) >= 1.2
        && e.dragPointer === undefined && !e.activeAction) {
      e.ty.impulse(0.95);
      e.sx.impulse(0.32);
      e.sy.impulse(-0.32);
    }
    wake.current?.();
  }, [e, defaultLook, focusLook, follow, interactive, draggable, glowEnabled, ambient]);

  useEffect(() => {
    if (e.shapeKey === shape) return;
    e.shapeFrom = currentShapeRing(e);
    const next = PET_SHAPES[shape];
    e.shapeTo = next.ring;
    e.shapeKey = shape;
    e.shapeMorph.snap(0);
    if (morphBounce) {
      e.sx.impulse(2.2);
      e.sy.impulse(-2.2);
      e.rot.impulse(next.tilt * 0.28);
    }
    wake.current?.();
  }, [e, shape, morphBounce]);

  const previousBody = useRef(body);
  useEffect(() => {
    if (previousBody.current === body) return;
    previousBody.current = body;
    if (morphBounce) {
      e.sx.impulse(1.8);
      e.sy.impulse(-1.8);
    }
    wake.current?.();
  }, [e, body, morphBounce]);

  useEffect(() => {
    if (e.stateKey === state) return;
    const waking = e.stateKey === "sleeping";
    const now = performance.now();
    e.stateKey = state;
    e.flashUntil = 0;
    e.blinkStart = 0;
    e.idleGlanceTurn = 0;
    e.idleGlanceY = 0;
    setExpression(e, PET_STATES[state].expression);
    scheduleBlink(e, now);

    if (waking) {
      e.sx.impulse(-1.8);
      e.sy.impulse(2.1);
      flashExpression(e, "surprised", now + 420);
    }
    if (state === "happy" || state === "excited") {
      e.sy.impulse(-2.6);
      e.sx.impulse(2);
    } else if (state === "surprised") {
      e.sx.impulse(-2.4);
      e.sy.impulse(2.6);
    } else if (state === "shy") {
      e.sx.impulse(1.5);
      e.sy.impulse(-1.3);
    }
    wake.current?.();
  }, [e, state]);

  useEffect(() => {
    if (action && actionSeq) triggerAction(e, action, performance.now());
    wake.current?.();
  }, [e, action, actionSeq]);

  useEffect(() => {
    e.nextPeekAt = peekDelay === undefined ? Infinity : performance.now() + peekDelay;
    wake.current?.();
  }, [e, peekDelay]);

  useEffect(() => {
    const host = hostRef.current!;
    const rig = rigRef.current!;
    const halo = haloRef.current!;
    const bodyPath = bodyRef.current!;
    const clipPath = clipRef.current!;
    const leftEye = leftEyeRef.current!;
    const rightEye = rightEyeRef.current!;
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let intersecting = typeof IntersectionObserver === "undefined";
    let hostRect: DOMRect | undefined;
    let zoneRect: DOMRect | undefined;
    let measuredAt = -1;
    let unsubscribePointer: (() => void) | undefined;
    let lastShape: PetShapeId | null = e.shapeKey;
    let lastExpression: PetExpressionId | null = e.exprKey;
    e.lastTime = performance.now();

    const isBusy = () => e.stateKey === "thinking" || e.stateKey === "listening";
    const onFrame = (now: number) => {
      const dragging = e.dragPointer !== undefined;
      const reduced = motionPreference.matches;
      const busy = isBusy();
      const spontaneous = !reduced && (busy || e.ambient || !!e.focusLook);
      const dt = clamp((now - e.lastTime) / 1000, 0.001, 0.05);
      e.lastTime = now;
      const ambientMotion = !reduced && e.ambient && e.stateKey !== "idle" && !busy;
      const phaseNow = busy || ambientMotion ? now + e.phaseOffset : 0;

      if (e.pointerInZone && !dragging && !zoneRef.current?.current && now - e.lastPointerAt >= 2200) clearPointerLook(e);
      if (e.flashUntil && now >= e.flashUntil) {
        e.flashUntil = 0;
        if (!dragging) setExpression(e, PET_STATES[e.stateKey].expression);
      }

      if (spontaneous && now >= e.nextBlinkAt) {
        if (e.exprKey !== "happy" && e.exprKey !== "wink" && e.exprKey !== "sleeping" && e.exprKey !== "squeeze") {
          e.blinkStart = now;
        }
        scheduleBlink(e, now);
      }

      if (!reduced && now >= e.nextPeekAt) {
        e.nextPeekAt = now + 30000;
        if (!dragging && !e.activeAction) triggerAction(e, "peek", now);
      }

      if (!reduced && e.ambient && now >= e.nextDramaAt) {
        if (e.stateKey === "idle" && !e.pointerInZone && !dragging && !e.activeAction && !e.flashUntil) {
          const expression = AMBIENT_EXPRESSIONS[e.dramaCycle++ % AMBIENT_EXPRESSIONS.length];
          flashExpression(e, expression, now + (expression === "wink" ? 1350 : 1850));
          if (expression === "curious") e.rot.impulse(3.2);
          else if (expression === "happy") e.ty.impulse(-1.6);
          else e.rot.impulse(-2.2);
        }
        e.nextDramaAt = now + 10000 + Math.random() * 8000;
      }

      // 持续输入时交替轻跳、点头和眨一只眼。
      if (!reduced && e.focusLook && !dragging && !e.activeAction) {
        if (!e.nextFocusBeatAt) e.nextFocusBeatAt = now + 1800;
        if (now >= e.nextFocusBeatAt && !e.flashUntil) {
          const expression = FOCUS_EXPRESSIONS[e.focusBeatCycle++ % FOCUS_EXPRESSIONS.length];
          if (expression === "curious") {
            e.ty.impulse(-3.4);
            e.sx.impulse(-1.6);
            e.sy.impulse(2);
            e.rot.impulse(4.8);
          } else if (expression === "happy") {
            e.sx.impulse(2.5);
            e.sy.impulse(-2.5);
            e.ty.impulse(2.4);
          } else {
            e.rot.impulse(-5.2);
            e.sx.impulse(-1.4);
            e.sy.impulse(1.6);
          }
          flashExpression(e, expression, now + (expression === "happy" ? 1050 : 1150));
          e.nextFocusBeatAt = now + 3500;
        }
      } else {
        e.nextFocusBeatAt = 0;
      }

      if (spontaneous && now >= e.nextGlanceAt) {
        const idle = e.stateKey === "idle" && !e.pointerInZone && !e.activeAction && !e.focusLook;
        if (idle && Math.abs(e.idleGlanceTurn) <= 1 && Math.random() >= 0.35) {
          const biased = e.defaultLook[0] !== 0 || e.defaultLook[1] !== 0;
          e.idleGlanceTurn = (Math.random() - 0.5) * (biased ? 8 : 14);
          e.idleGlanceY = (Math.random() - 0.5) * (biased ? 4 : 6);
        } else {
          e.idleGlanceTurn = 0;
          e.idleGlanceY = 0;
        }
        e.nextGlanceAt = now + 2600 + Math.random() * 3200;
      }

      const stateCfg = PET_STATES[e.stateKey];
      const biasTurn = e.stateKey === "idle" ? e.defaultLook[0] : stateCfg.lookBias[0];
      const biasY = e.stateKey === "idle" ? e.defaultLook[1] : stateCfg.lookBias[1];

      let baseTx = e.dragOffsetX;
      const breathe = reduced || !busy ? 0 : Math.sin(phaseNow * 0.0024 + 0.7) * 0.016;
      let baseTy = e.dragOffsetY + (reduced || !busy ? 0 : Math.sin(phaseNow * 0.0024) * 3.4);
      let baseSx = 1 + breathe;
      let baseSy = 1 - breathe;
      if (dragging && !reduced) {
        const stretch = clamp((Math.abs(e.dragOffsetX) - Math.abs(e.dragOffsetY)) / 280, -0.14, 0.14);
        baseSx += stretch;
        baseSy -= stretch;
      }
      let baseRot = e.targetTilt;
      let extraTurn = e.pointerInZone ? 0 : biasTurn + e.idleGlanceTurn;
      let extraGazeY = e.pointerInZone ? 0 : biasY + e.idleGlanceY;

      if (!reduced) {
        if (e.stateKey === "sleeping") {
          const s = Math.sin(phaseNow * 0.0014);
          baseTy = e.dragOffsetY + s * 3.4 + 7;
          baseSx = 1.03 + s * 0.03;
          baseSy = 0.94 - s * 0.03;
          extraTurn = 0;
          extraGazeY = biasY;
        } else if (e.stateKey === "listening") {
          baseRot += 5 + Math.sin(phaseNow * 0.0025) * 1.5;
        } else if (e.stateKey === "thinking") {
          baseRot += -6 + Math.sin(phaseNow * 0.002) * 2.5;
          if (!e.pointerInZone) extraTurn = biasTurn + Math.sin(phaseNow * 0.0018) * 5;
        } else if (e.stateKey === "happy") {
          const hop = Math.abs(Math.sin(phaseNow * 0.0038));
          baseTy -= hop * 6;
          baseRot += Math.sin(phaseNow * 0.0038) * 3.2;
        } else if (e.stateKey === "excited") {
          const hop = Math.abs(Math.sin(phaseNow * 0.0052));
          baseTy -= hop * 9.5;
          baseSx = 1 - hop * 0.04;
          baseSy = 1 + hop * 0.05;
        } else if (e.stateKey === "curious") {
          baseRot += 8 + Math.sin(phaseNow * 0.0022) * 2;
        } else if (e.stateKey === "shy") {
          baseTy += 4;
          baseRot += Math.sin(phaseNow * 0.0028) * 4.5;
          baseSx = 0.98;
          baseSy = 0.98;
        } else if (e.stateKey === "sad") {
          baseTy += 8;
          baseSx = 1.03;
          baseSy = 0.95;
          baseRot += Math.sin(phaseNow * 0.0015) * 1.8;
        }
      }

      if (e.activeAction) {
        const elapsed = (now - e.actionStart) / 1000;
        if (e.activeAction === "bounce") {
          if (elapsed < 0.17) {
            const u = Math.sin((elapsed / 0.17) * (Math.PI / 2));
            baseTy += u * 14;
            baseSx = 1 + u * 0.2;
            baseSy = 1 - u * 0.2;
          } else if (elapsed < 0.56) {
            if (e.actionPhase < 2) {
              e.actionPhase = 2;
              flashExpression(e, "excited", now + 720);
            }
            const jump = Math.sin(((elapsed - 0.17) / 0.39) * Math.PI);
            baseTy -= jump * 42;
            baseSx = 1 - jump * 0.14;
            baseSy = 1 + jump * 0.18;
          } else if (elapsed < 0.86) {
            const impact = Math.sin(((elapsed - 0.56) / 0.3) * Math.PI);
            baseTy += impact * 12;
            baseSx = 1 + impact * 0.22;
            baseSy = 1 - impact * 0.2;
          } else {
            e.activeAction = undefined;
          }
        } else if (e.activeAction === "shake") {
          if (elapsed < 0.72) {
            const wave = Math.sin(elapsed * 28) * Math.pow(1 - elapsed / 0.72, 1.2);
            baseTx += wave * 16;
            baseRot += wave * 10;
            extraTurn = wave * 24;
          } else {
            e.activeAction = undefined;
          }
        } else if (e.activeAction === "peek") {
          if (elapsed < 1.05) {
            const ease = Math.pow(Math.sin((elapsed / 1.05) * Math.PI), 0.75);
            baseTx += ease * 26;
            baseTy -= ease * 7;
            baseRot += ease * 11;
            extraTurn = ease * 22;
            extraGazeY = -ease * 4;
          } else {
            e.activeAction = undefined;
          }
        } else if (e.activeAction === "pinch") {
          if (elapsed < 0.68) {
            const s = Math.sin((elapsed / 0.68) * Math.PI);
            baseSx = 1 - s * 0.26;
            baseSy = 1 + s * 0.26;
            baseTy -= s * 6;
          } else {
            e.activeAction = undefined;
          }
        } else if (e.activeAction === "squish") {
          if (elapsed < 0.42) {
            const u = Math.sin((elapsed / 0.42) * Math.PI);
            baseSx = 1 + u * 0.32;
            baseSy = 1 - u * 0.3;
            baseTy += u * 22;
          } else if (elapsed < 0.78) {
            const u = Math.sin(((elapsed - 0.42) / 0.36) * Math.PI);
            baseSx = 1 - u * 0.1;
            baseSy = 1 + u * 0.14;
            baseTy -= u * 16;
          } else {
            e.activeAction = undefined;
          }
        } else if (e.activeAction === "celebrate") {
          if (elapsed < 1.15) {
            const p = elapsed / 1.15;
            const hop = Math.abs(Math.sin(p * Math.PI * 2));
            baseTy -= hop * 36;
            baseRot += Math.sin(p * Math.PI * 4) * 14;
            extraTurn = Math.sin(p * Math.PI * 2) * 18;
            baseSx = 1 - hop * 0.09;
            baseSy = 1 + hop * 0.12;
          } else {
            e.activeAction = undefined;
          }
        }
      }

      const focus = !dragging && !e.activeAction ? e.focusLook : undefined;
      if (focus) {
        baseRot = focus[0] * 0.34;
        baseTy += 9;
        baseSx += 0.025;
        baseSy -= 0.025;
      }
      const [targetTurnVal, targetGazeYVal] = focus ?? [e.targetTurn + extraTurn, e.targetGazeY + extraGazeY];
      const clampedTurn = clamp(targetTurnVal, -36, 36);
      const clampedGazeY = clamp(targetGazeYVal, -24, 38);
      const eyeShape = PET_SHAPES[e.shapeKey].eye;
      const shapeMoving = isMorphing(e.shapeMorph);
      const expressionMoving = isMorphing(e.exprMorph);

      const settled = (reduced || !busy) && !e.blinkStart && !e.activeAction && !shapeMoving && !expressionMoving
        && lastShape === e.shapeKey && lastExpression === e.exprKey
        && isSettled(e.sx, baseSx) && isSettled(e.sy, baseSy)
        && isSettled(e.tx, baseTx) && isSettled(e.ty, baseTy)
        && isSettled(e.rot, baseRot) && isSettled(e.turn, clampedTurn) && isSettled(e.gazeY, clampedGazeY)
        && isSettled(e.eyeScale, eyeShape.scale) && isSettled(e.eyeShiftY, eyeShape.shiftY);
      const sx = e.sx.step(baseSx, dt);
      const sy = e.sy.step(baseSy, dt);
      const tx = e.tx.step(baseTx, dt);
      const ty = e.ty.step(baseTy, dt);
      const rot = e.rot.step(baseRot, dt);
      const look: Look = [
        e.turn.step(clampedTurn, dt),
        e.gazeY.step(clampedGazeY, dt),
      ];
      const eyeScale = e.eyeScale.step(eyeShape.scale, dt);
      const eyeShiftY = e.eyeShiftY.step(eyeShape.shiftY, dt);

      rig.setAttribute(
        "transform",
        `translate(${(CENTER + tx).toFixed(2)} ${(CENTER + ty).toFixed(2)}) rotate(${rot.toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)}) translate(-114.5 -114.5)`,
      );

      if (shapeMoving || lastShape !== e.shapeKey) {
        if (shapeMoving) e.shapeMorph.step(1, dt);
        else e.shapeMorph.snap(1);
        const path = shapeMoving ? smoothRing(currentShapeRing(e), 0.95) : PET_SHAPES[e.shapeKey].pathD;
        bodyPath.setAttribute("d", path);
        clipPath.setAttribute("d", path);
        lastShape = shapeMoving ? null : e.shapeKey;
      }

      if (e.glowEnabled && !reduced) {
        const pulseSpeed = 0.002 + stateCfg.glowPulse * 0.003;
        const scale = 0.96 + Math.sin(phaseNow * pulseSpeed) * 0.06;
        halo.setAttribute(
          "transform",
          `translate(${(CENTER + tx * 0.6).toFixed(2)} ${(CENTER + ty * 0.6).toFixed(2)}) scale(${scale.toFixed(3)}) translate(-114.5 -114.5)`,
        );
      }

      if (expressionMoving) e.exprMorph.step(1, dt);
      const spec = PET_EXPRESSIONS[e.exprKey];
      const face = expressionMoving ? currentFace(e) : spec;
      if (expressionMoving || lastExpression !== e.exprKey) {
        if (!expressionMoving) e.exprMorph.snap(1);
        leftEye.setAttribute("d", expressionMoving ? ringToPath(face.left) : spec.leftD);
        rightEye.setAttribute("d", expressionMoving ? ringToPath(face.right) : spec.rightD);
        lastExpression = expressionMoving ? null : e.exprKey;
      }
      const blink = blinkScale(e, now);
      leftEye.setAttribute("transform", eyeTransform(-1, face, eyeScale, eyeShiftY, look, blink));
      rightEye.setAttribute("transform", eyeTransform(1, face, eyeScale, eyeShiftY, look, blink));
      if (ambientMotion && !dragging && !e.activeAction && !e.blinkStart && !e.focusLook && !e.pointerInZone && !shapeMoving && !expressionMoving) return now + 50;
      if (!settled) return 0;
      return Math.min(
        spontaneous ? e.nextBlinkAt : Infinity,
        spontaneous && e.stateKey === "idle" ? e.nextGlanceAt : Infinity,
        !reduced && e.ambient ? e.nextDramaAt : Infinity,
        reduced ? Infinity : e.nextPeekAt,
        e.nextFocusBeatAt || Infinity, e.flashUntil || Infinity,
        e.pointerInZone && !dragging && !zoneRef.current?.current ? e.lastPointerAt + 2200 : Infinity,
      );
    };

    const frames = subscribePetFrame(onFrame, isBusy);
    wake.current = () => { if (visible) frames.wake(); };
    const onDrag = ({ clientX, clientY, pointerId }: PointerEvent) => {
      if (!visible || e.dragPointer !== pointerId || !document.hasFocus() || document.visibilityState === "hidden") return;
      frames.wake();
      const dx = clientX - e.dragStartX;
      const dy = clientY - e.dragStartY;
      const dist = Math.hypot(dx, dy);
      if (dist > 6) e.dragMoved = true;
      if (dist > 16 && !e.dragSurprised) {
        e.dragSurprised = true;
        setExpression(e, "surprised");
      }
      const vx = clientX - e.lastDragX;
      e.lastDragX = clientX;
      e.dragOffsetX = clamp(dx * 0.45, -54, 54);
      e.dragOffsetY = clamp(dy * 0.45, -44, 44);
      e.targetTilt = clamp(vx * 1.15 + dx * 0.1, -24, 24);
      e.targetTurn = clamp(dx * 0.24, -22, 22);
      e.targetGazeY = clamp(dy * 0.14, -12, 12);
      e.pointerInZone = true;
      e.lastPointerAt = performance.now();
    };
    const onPointer = ({ clientX, clientY }: PointerEvent) => {
      if (!e.follow || !visible || e.dragPointer !== undefined) return;
      if (measuredAt !== petLayoutVersion()) {
        measuredAt = petLayoutVersion();
        hostRect = zoneRect = undefined;
      }
      const zone = zoneRef.current?.current;
      if (zone) {
        const zRect = zoneRect ??= zone.getBoundingClientRect();
        if (!zRect.width || !zRect.height) return;
        const inside =
          clientX >= zRect.left &&
          clientX <= zRect.right &&
          clientY >= zRect.top &&
          clientY <= zRect.bottom;
        if (!inside) {
          if (e.pointerInZone) { clearPointerLook(e); frames.wake(); }
          return;
        }
        const rect = hostRect ??= host.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        frames.wake();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = clientX - cx;
        const dy = clientY - cy;
        const spanX = Math.max(zRect.width * 0.52, rect.width * 2);
        const spanY = Math.max(zRect.height * 0.52, rect.height * 0.72);
        const nx = clamp(dx / spanX, -1, 1);
        const ny = clamp(dy / spanY, -1, 1);
        e.targetTurn = nx * 23;
        e.targetGazeY = ny * 13;
        e.targetTilt = nx * 5.5;
        e.pointerInZone = true;
        e.lastPointerAt = performance.now();
        return;
      }
      const rect = hostRect ??= host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      // 离开可视视口外较远时跳过视线追踪
      if (rect.bottom < -80 || rect.top > window.innerHeight + 80 || rect.right < -80 || rect.left > window.innerWidth + 80) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const proxR = Math.max(rect.width * 5, 520);
      const dist = Math.hypot(dx, dy);
      if (dist <= proxR) {
        frames.wake();
        const nx = clamp(dx / proxR, -1, 1);
        const ny = clamp(dy / proxR, -1, 1);
        e.targetTurn = nx * 21;
        e.targetGazeY = ny * 12;
        e.targetTilt = nx * 4.8;
        e.pointerInZone = true;
        const now = performance.now();
        e.lastPointerAt = now;
        // 首页/关于页大球「撸一撸」轻抚手势：在球身上左右快速来回轻扫触发眯眼享受
        if (!motionPreference.matches && e.ambient && e.interactive && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
          const stepX = clientX - e.rubLastX;
          if (Math.abs(stepX) >= 8) {
            const dir = stepX > 0 ? 1 : -1;
            if (now - e.rubWindowStart > 900) {
              e.rubWindowStart = now;
              e.rubFlips = 0;
              e.rubDir = dir;
            } else if (e.rubDir && dir !== e.rubDir) {
              e.rubFlips += 1;
              e.rubDir = dir;
              if (e.rubFlips >= 3 && now >= e.rubCooldownAt) {
                e.rubFlips = 0;
                e.rubCooldownAt = now + 2400;
                e.sx.impulse(2.0);
                e.sy.impulse(-1.4);
                e.rot.impulse(dir * 2.8);
                flashExpression(e, "happy", now + 1300);
              }
            }
            e.rubLastX = clientX;
          }
        }
      } else if (e.pointerInZone) {
        clearPointerLook(e);
        frames.wake();
      }
    };

    const onDown = (event: PointerEvent) => {
      if (!e.interactive || e.dragPointer !== undefined || event.button !== 0) return;
      wake.current?.();
      if (!e.draggable) {
        e.sx.impulse(3.9);
        e.sy.impulse(-3.9);
        flashExpression(e, "squeeze", performance.now() + 320);
        return;
      }
      e.sx.impulse(1.5);
      e.sy.impulse(-1.5);
      e.activeAction = undefined;
      e.dragPointer = event.pointerId;
      e.dragMoved = false;
      e.dragSurprised = false;
      e.dragStartX = event.clientX;
      e.dragStartY = event.clientY;
      e.lastDragX = event.clientX;
      host.classList.add("pet-dragging");
      host.setPointerCapture(event.pointerId);
    };

    const onUp = (event: PointerEvent) => {
      if (e.dragPointer !== event.pointerId) return;
      wake.current?.();
      const now = performance.now();
      e.dragPointer = undefined;
      host.classList.remove("pet-dragging");
      e.dragOffsetX = 0;
      e.dragOffsetY = 0;
      e.targetTilt = 0;
      if (event.type !== "pointerup") {
        clearPointerLook(e);
        setExpression(e, PET_STATES[e.stateKey].expression);
        return;
      }
      if (e.dragMoved) {
        e.suppressClickUntil = now + 120;
        e.sx.impulse(3.2);
        e.sy.impulse(-3);
        if (e.dragSurprised) {
          flashExpression(e, e.actionCycle++ % 2 === 0 ? "shy" : "wink", now + 750);
        }
      } else {
        if (now >= e.pokeResetAt) e.pokeStreak = 0;
        e.pokeResetAt = now + 2400;
        const poke = POKE_ACTIONS[e.pokeStreak];
        e.pokeStreak = (e.pokeStreak + 1) % POKE_ACTIONS.length;
        triggerAction(e, poke, now);
        if (poke === "peek") flashExpression(e, e.actionCycle++ % 2 === 0 ? "wink" : "shy", now + 1150);
        if (poke === "shake") flashExpression(e, "surprised", now + 950);
      }
    };

    const onClickCapture = (event: MouseEvent) => {
      if (performance.now() >= e.suppressClickUntil) return;
      e.suppressClickUntil = 0;
      event.preventDefault();
      event.stopPropagation();
    };

    function checkVisibility() {
      hostRect = zoneRect = undefined;
      const shown = intersecting && !host.closest("[hidden], [inert], .expand:not(.open), .sidepane.home.away, .side-collapsed .sidestack, .panelwrap.off, .mpane.list.back")
        && getComputedStyle(host).visibility === "visible" && host.clientWidth > 0 && host.clientHeight > 0;
      if (shown === visible) return;
      visible = shown;
      if (shown) {
        e.lastTime = performance.now();
        if (follow) unsubscribePointer = subscribePetPointer(onPointer, zone);
        frames.wake();
      } else {
        unsubscribePointer?.();
        unsubscribePointer = undefined;
        clearPointerLook(e);
        frames.sleep();
      }
    }
    const zone = zoneRef.current?.current;
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
      checkVisibility();
    }, { threshold: [0, 0.001] });
    observer?.observe(host);
    const resize = new ResizeObserver(checkVisibility);
    resize.observe(host);
    if (zone) resize.observe(zone);
    // Pane state can change without moving the SVG across an intersection threshold.
    const ancestors = new MutationObserver(checkVisibility);
    for (let el: HTMLElement | null = host.parentElement; el; el = el.parentElement) {
      ancestors.observe(el, { attributes: true, attributeFilter: ["class", "style", "hidden", "inert"] });
    }
    const invalidateRect = () => { hostRect = zoneRect = undefined; };
    const onMotionChange = () => { e.blinkStart = 0; wake.current?.(); };
    motionPreference.addEventListener("change", onMotionChange);
    (zone ?? host).addEventListener("pointerenter", invalidateRect);
    checkVisibility();
    host.addEventListener("pointermove", onDrag);
    host.addEventListener("pointerdown", onDown);
    host.addEventListener("pointerup", onUp);
    host.addEventListener("pointercancel", onUp);
    host.addEventListener("lostpointercapture", onUp);
    host.addEventListener("click", onClickCapture, true);

    return () => {
      observer?.disconnect();
      ancestors.disconnect();
      resize.disconnect();
      wake.current = undefined;
      unsubscribePointer?.();
      frames.dispose();
      motionPreference.removeEventListener("change", onMotionChange);
      (zone ?? host).removeEventListener("pointerenter", invalidateRect);
      host.removeEventListener("pointermove", onDrag);
      host.removeEventListener("pointerdown", onDown);
      host.removeEventListener("pointerup", onUp);
      host.removeEventListener("pointercancel", onUp);
      host.removeEventListener("lostpointercapture", onUp);
      host.removeEventListener("click", onClickCapture, true);
    };
  }, [e, follow, followZone]);

  const canDrag = interactive && draggable;
  return (
    <div
      ref={hostRef}
      className={`pet-host${canDrag ? " pet-interactive" : ""}`}
      style={{ width: "100%", height: "100%", display: "grid", placeItems: "center", touchAction: canDrag ? "none" : undefined }}
    >
      <svg className={`pet-svg pet-live${isDarkBody ? " pet-obsidian" : ""}`} viewBox="-20 -20 269 269" aria-hidden="true">
        <defs>
          <radialGradient id={haloGradId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={rgba(glow, 0.34)} />
            <stop offset="62%" stopColor={rgba(glow, 0.12)} />
            <stop offset="100%" stopColor={rgba(glow, 0)} />
          </radialGradient>
          <clipPath id={clipId}>
            <path ref={clipRef} d={e.initialPath} />
          </clipPath>
        </defs>
        <circle
          ref={haloRef}
          className="pet-halo"
          cx={CENTER}
          cy={CENTER}
          r="142"
          fill={`url(#${haloGradId})`}
          style={{ opacity: glowEnabled ? 1 : 0 }}
        />
        <g ref={rigRef} className="pet-rig">
          <path ref={bodyRef} className="pet-body" d={e.initialPath} fill={body} />
          <g className="pet-eyes" clipPath={`url(#${clipId})`}>
            <path ref={leftEyeRef} d={e.initialEyes.leftD} fill={eye} transform={e.initialEyes.leftTransform} />
            <path ref={rightEyeRef} d={e.initialEyes.rightD} fill={eye} transform={e.initialEyes.rightTransform} />
          </g>
        </g>
      </svg>
    </div>
  );
}
