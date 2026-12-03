import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { pngToIco, renderXiaoheiPng } from "../../scripts/make-icons.mjs";

const source = fileURLToPath(new URL("../../web/public/icons/icon-512.png", import.meta.url));
const build = fileURLToPath(new URL("../build/", import.meta.url));
export function writePortableIcons(directory) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "icon.ico"), pngToIco(renderXiaoheiPng(256, { ratio: 0.74, shadow: true }), 256));
  copyFileSync(new URL("../../web/public/icons/favicon-32.png", import.meta.url), join(directory, "tray.png"));
}

/**
 * 绘制 macOS 菜单栏模板图标（小黑圆球 + 镂空双椭圆眼，纯黑 + 抗锯齿透明通道）。
 */
function writeTrayTemplate(size, dest) {
  const png = new PNG({ width: size, height: size });
  const samples = 4;
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.41;
  const eyeScale = r / 104;
  const eyeHalfW = 10.5 * eyeScale;
  const eyeHalfH = 24 * eyeScale;
  const eyeGap = 22 * eyeScale;
  const eyeCy = cy - 2 * eyeScale;
  const eyeStraight = Math.max(0, eyeHalfH - eyeHalfW);

  const inPill = (x, y, px, py) => {
    const dx = Math.abs(x - px);
    const dy = Math.max(0, Math.abs(y - py) - eyeStraight);
    return dx * dx + dy * dy <= eyeHalfW * eyeHalfW;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let covered = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;
          const dist2 = (px - cx) ** 2 + (py - cy) ** 2;
          if (dist2 <= r * r && !inPill(px, py, cx - eyeGap, eyeCy) && !inPill(px, py, cx + eyeGap, eyeCy)) {
            covered++;
          }
        }
      }
      const idx = (y * size + x) * 4;
      png.data[idx] = 0;
      png.data[idx + 1] = 0;
      png.data[idx + 2] = 0;
      png.data[idx + 3] = Math.round((covered / (samples * samples)) * 255);
    }
  }
  writeFileSync(dest, PNG.sync.write(png));
}

function writeIcns(iconset) {
  const resize = (file, size, dest) => execFileSync("/usr/bin/sips", ["-z", String(size), String(size), file, "--out", dest], { stdio: "ignore" });
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      resize(source, size * scale, join(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`));
    }
  }
  execFileSync("/usr/bin/iconutil", ["-c", "icns", iconset, "-o", join(build, "icon.icns")]);
}

function writeMacIcons() {
  writeTrayTemplate(22, join(build, "trayTemplate.png"));
  writeTrayTemplate(44, join(build, "trayTemplate@2x.png"));
  const temp = mkdtempSync(join(tmpdir(), "hob-icons-"));
  try {
    const iconset = join(temp, "Hob.iconset");
    mkdirSync(iconset);
    writeIcns(iconset);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writePortableIcons(build);
  if (process.platform === "darwin") writeMacIcons();
}
