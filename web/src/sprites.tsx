import { useRef, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { t } from "../../shared/i18n.ts";
import { PET_STATES, resolvePet, type PetStateId } from "../../shared/pet.ts";
import { parseSprite, spriteArt, spriteEyes } from "../../shared/sprites.ts";
import type { CustomProp, SpriteId } from "../../shared/types.ts";
import { LivePet, StaticPet } from "./pet/PetAvatar.tsx";

/** 画好的像素图按内容缓存成 SVG 图片：同一个头像在列表里出现几十次，也只拼一次。 */
const pixelImages = new Map<string, { href: string; w: number; h: number }>();

/**
 * 不会动的像素部分画成一张图（一个节点），不再每个像素一个 <rect>：首页一次几十个头像，
 * 逐个矩形要建几千个节点，回首页时那一帧会拖慢动画。同一行里连着的同色像素合成一个矩形。
 */
function SpritePixels({ art }: { art: ReturnType<typeof spriteArt> }) {
  const key = `${art.rows.join("\n")}|${JSON.stringify(art.pal)}`;
  let image = pixelImages.get(key);
  if (!image) {
    const w = Math.max(...art.rows.map((row) => row.length)), h = art.rows.length;
    let rects = "";
    art.rows.forEach((row, y) => {
      for (let x = 0; x < row.length; ) {
        const ch = row[x];
        let end = x + 1;
        while (end < row.length && row[end] === ch) end++;
        if (ch !== "." && art.pal[ch]) rects += `<rect x="${x}" y="${y}" width="${end - x + 0.02}" height="1.02" fill="${art.pal[ch]}"/>`;
        x = end;
      }
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" shape-rendering="crispEdges">${rects}</svg>`;
    image = { href: `data:image/svg+xml,${encodeURIComponent(svg)}`, w, h };
    pixelImages.set(key, image);
  }
  return <image href={image.href} x={0} y={0} width={image.w} height={image.h} preserveAspectRatio="none" />;
}

export type AvatarMark = "busy" | "ask" | "stuck" | "done";
const MARK_LABEL: Record<AvatarMark, string> = { busy: "正在工作", ask: "等你确认", stuck: "受阻", done: "已完成，未读" };
const MARK_STATE: Record<AvatarMark, PetStateId> = { busy: "thinking", ask: "curious", stuck: "sad", done: "happy" };
const PEEK_GAP_MS = 4000;
const PEEK_TURNS = 7;

type AvatarMotion = "think" | "work" | "home" | "peek";
type AvatarProps = Partial<Pick<ComponentProps<typeof LivePet>,
  "interactive" | "draggable" | "follow" | "followZone" | "defaultLook" | "focusLook" | "morphBounce" | "ambient" | "action" | "actionSeq"
>> & {
  sprite: SpriteId;
  prop?: CustomProp;
  size: number;
  title?: string;
  onClick?: () => void;
  motion?: AvatarMotion;
  mark?: AvatarMark;
  free?: boolean;
  slot?: number;
  live?: boolean;
  petState?: PetStateId;
  glow?: boolean;
};

function PixelAvatar({ art, motion }: { art: ReturnType<typeof spriteArt>; motion?: AvatarMotion }) {
  const layers = motion ? spriteEyes(art) : undefined;
  return (
    <svg viewBox={`${art.offset[0]} ${art.offset[1]} 16 16`} shapeRendering="crispEdges" aria-hidden="true">
      {layers ? (
        <>
          <SpritePixels art={{ ...art, rows: layers.body }} />
          <g className="av-eyes">
            <g className="av-blink">
              {layers.eyes.map(([x, y]) => (
                <rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} fill={art.pal.e} />
              ))}
            </g>
          </g>
        </>
      ) : <SpritePixels art={art} />}
    </svg>
  );
}

export function Avatar({
  sprite, prop, size, title, onClick, motion, mark, free, slot = 0, live, petState,
  interactive = motion === "home", draggable = interactive, follow, followZone, defaultLook, focusLook,
  glow = motion === "think" || motion === "work", morphBounce, ambient, action, actionSeq,
}: AvatarProps) {
  const lastMark = useRef(mark);
  if (mark) lastMark.current = mark;
  const displayedMark = mark ?? lastMark.current;
  const peekDelay = motion === "peek" ? (slot % PEEK_TURNS) * PEEK_GAP_MS : undefined;
  const style: CSSProperties & Record<`--${string}`, string> = { "--av-size": `${size}px` };
  let classes = `av${free ? " av-free" : ""} av-marked`;
  let portrait: ReactNode;

  if (prop && parseSprite(sprite)?.prop === "custom") {
    const art = spriteArt(sprite, prop);
    style["--av-bg"] = art.bg;
    if (motion) {
      classes += ` av-motion av-${motion}`;
      const phase = [...sprite].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 9973, 7) % 4000;
      style["--eye-delay"] = `${(peekDelay ?? -phase) / 1000}s`;
    }
    portrait = <PixelAvatar art={art} motion={motion} />;
  } else {
    const pet = resolvePet(sprite);
    const useLive = live ?? (motion !== undefined);
    const state = petState ?? (
      motion === "think" ? "thinking" : motion === "work" ? "listening" : mark ? MARK_STATE[mark] : "idle"
    );
    classes += " av-pet";
    if (motion) classes += ` av-${motion}`;
    if (useLive) classes += " av-live";
    if (!free && (mark === "busy" || motion === "think" || motion === "work" || motion === "peek")) classes += " av-alive";
    style["--av-bg"] = "transparent";
    style["--pet-glow"] = pet.glow;
    portrait = useLive ? (
      <LivePet
        shape={pet.shape}
        body={pet.body}
        eye={pet.eye}
        glow={pet.glow}
        isDarkBody={pet.isDarkBody}
        state={state}
        interactive={interactive}
        draggable={draggable}
        follow={follow ?? (motion !== "peek")}
        followZone={followZone}
        defaultLook={defaultLook}
        focusLook={focusLook}
        glowEnabled={glow}
        morphBounce={morphBounce}
        ambient={ambient}
        action={action}
        actionSeq={actionSeq}
        peekDelay={peekDelay}
      />
    ) : (
      <StaticPet
        shape={pet.shape}
        body={pet.body}
        eye={pet.eye}
        isDarkBody={pet.isDarkBody}
        expression={PET_STATES[state].expression}
        defaultLook={defaultLook}
      />
    );
  }

  return (
    <div className={classes} title={title} onClick={onClick} style={style}>
      {portrait}
      <span
        className={`av-mark${mark ? " present" : ""}${displayedMark ? ` ${displayedMark}` : ""}`}
        aria-label={mark ? t(MARK_LABEL[mark]) : undefined}
        aria-hidden={!mark}
      >
        <span key={displayedMark} className="av-mark-icon">
          {displayedMark === "busy" ? (
            <svg viewBox="0 0 13 5">
              <circle className="av-dot" cx="2.5" cy="2.5" r="1.5" />
              <circle className="av-dot" cx="6.5" cy="2.5" r="1.5" />
              <circle className="av-dot" cx="10.5" cy="2.5" r="1.5" />
            </svg>
          ) : displayedMark === "done" ? (
            <svg viewBox="0 0 16 16" fill="none">
              <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : displayedMark === "ask" ? "?" : displayedMark === "stuck" ? "!" : null}
        </span>
      </span>
    </div>
  );
}
