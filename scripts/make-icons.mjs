// 生成 Hob 页面与 PWA 静态图标：主助手「小黑」（纯黑圆球 + 双白椭圆眼）。
// 零外部依赖（纯 Node + zlib 抗锯齿光栅化）：node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "web", "public");
const outDir = join(publicDir, "icons");

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodeRgbaPng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 封装一张 PNG 为 ICO。ICO 用 0 表示 256 像素。 */
export function pngToIco(pngBuf, size = 32) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(size >= 256 ? 0 : size, 6);
  header.writeUInt8(size >= 256 ? 0 : size, 7);
  header.writeUInt8(0, 8);
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(pngBuf.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, pngBuf]);
}

/** Alpha 合成（src over dst，非预乘 0..1）。 */
function over(dst, src) {
  const outA = src[3] + dst[3] * (1 - src[3]);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * src[3] + dst[0] * dst[3] * (1 - src[3])) / outA,
    (src[1] * src[3] + dst[1] * dst[3] * (1 - src[3])) / outA,
    (src[2] * src[3] + dst[2] * dst[3] * (1 - src[3])) / outA,
    outA,
  ];
}

/**
 * 渲染小黑（sphere:black）静态图：
 * - transparent=true 用于浏览器 favicon（纯黑圆球 + 双白椭圆眼 + 一圈极细亮描边兼顾深色标签栏）；
 * - transparent=false 用于应用与 PWA 图标（柔和浅灰白渐变底 + 轻投影 + 小黑圆球）。
 */
export function renderXiaoheiPng(px, { ratio, transparent = false, shadow = false }) {
  const samples = px <= 64 ? 6 : 4;
  const rgba = Buffer.alloc(px * px * 4);
  const cx = px / 2;
  const cy = px / 2;
  const r = (px * ratio) / 2;
  const rimWidth = transparent ? Math.max(1, px * 0.032) : 0;
  const bodyR = r - rimWidth;
  const eyeScale = bodyR / 104;
  const eyeHalfW = 10.5 * eyeScale;
  const eyeHalfH = 24 * eyeScale;
  const eyeGap = 22 * eyeScale;
  const eyeCy = cy - 2 * eyeScale;
  const eyeStraight = Math.max(0, eyeHalfH - eyeHalfW);

  const shadowCy = cy + px * 0.032;
  const shadowSpread = px * 0.09;

  const inPill = (x, y, px0, py0) => {
    const dx = Math.abs(x - px0);
    const dy = Math.max(0, Math.abs(y - py0) - eyeStraight);
    return dx * dx + dy * dy <= eyeHalfW * eyeHalfW;
  };

  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const ux = x + (sx + 0.5) / samples;
          const uy = y + (sy + 0.5) / samples;

          let col;
          if (transparent) {
            col = [0, 0, 0, 0];
          } else {
            const t = uy / px;
            col = [
              (255 + (238 - 255) * t) / 255,
              (255 + (240 - 255) * t) / 255,
              (255 + (244 - 255) * t) / 255,
              1,
            ];
            if (shadow) {
              const sd = Math.hypot(ux - cx, uy - shadowCy) - bodyR * 0.96;
              if (sd < shadowSpread) {
                const u = Math.max(0, 1 - Math.max(0, sd) / shadowSpread);
                col = over(col, [0, 0, 0, 0.16 * u * u]);
              }
            }
          }

          const dist = Math.hypot(ux - cx, uy - cy);
          if (transparent && dist <= r && dist > bodyR) {
            col = over(col, [1, 1, 1, 0.28]);
          }
          if (dist <= bodyR) {
            const isEye = inPill(ux, uy, cx - eyeGap, eyeCy) || inPill(ux, uy, cx + eyeGap, eyeCy);
            col = isEye
              ? [1, 1, 1, 1]
              : [9 / 255, 9 / 255, 11 / 255, 1];
          }

          accR += col[0] * col[3];
          accG += col[1] * col[3];
          accB += col[2] * col[3];
          accA += col[3];
        }
      }

      const n = samples * samples;
      const a = accA / n;
      const idx = (y * px + x) * 4;
      if (a > 0) {
        rgba[idx] = Math.round(Math.min(1, accR / accA) * 255);
        rgba[idx + 1] = Math.round(Math.min(1, accG / accA) * 255);
        rgba[idx + 2] = Math.round(Math.min(1, accB / accA) * 255);
        rgba[idx + 3] = Math.round(Math.min(1, a) * 255);
      }
    }
  }

  return encodeRgbaPng(px, px, rgba);
}

const TARGETS = [
  { file: "icon-192.png", px: 192, ratio: 0.74, transparent: false, shadow: true },
  { file: "icon-512.png", px: 512, ratio: 0.74, transparent: false, shadow: true },
  { file: "icon-maskable-512.png", px: 512, ratio: 0.62, transparent: false, shadow: false },
  { file: "apple-touch-icon-180.png", px: 180, ratio: 0.74, transparent: false, shadow: true },
  { file: "favicon-32.png", px: 32, ratio: 0.94, transparent: true, shadow: false },
];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(outDir, { recursive: true });
  for (const target of TARGETS) {
    const png = renderXiaoheiPng(target.px, target);
    writeFileSync(join(outDir, target.file), png);
    console.log(`${target.file} ${target.px}×${target.px} (${png.length}B)`);
    if (target.file === "favicon-32.png") {
      const ico = pngToIco(png, 32);
      writeFileSync(join(publicDir, "favicon.ico"), ico);
      console.log(`favicon.ico 32×32 (${ico.length}B)`);
    }
  }
}
