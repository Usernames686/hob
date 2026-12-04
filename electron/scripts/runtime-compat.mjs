// 计算桌面壳与生产依赖的兼容性指纹：
// 只改前端/后端业务代码或升版本号时保持不变（走 ~2.5MB 轻包秒更）；
// 只要改了 Electron 主进程/preload、Electron 版本或任意生产 npm 依赖，指纹就会变化（自动回退完整包更新）。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

export function computeShellCompat(root = repoRoot, platform = process.platform) {
  const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const rootLock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const electronPkg = JSON.parse(readFileSync(join(root, "electron/package.json"), "utf8"));

  // 只纳入生产依赖的锁定版本，忽略根包的 version 字段和 dev 依赖，保证 bump-version 不改变指纹。
  const prodLocked = {};
  for (const [pkgPath, entry] of Object.entries(rootLock.packages ?? {})) {
    if (!pkgPath || entry?.dev) continue;
    prodLocked[pkgPath] = { version: entry.version ?? "", integrity: entry.integrity ?? "" };
  }

  const hash = createHash("sha256");
  // macOS 1.22.0 matches any *-runtime-<compat>.zip, including the Windows filename.
  if (platform === "win32") hash.update("win-x64\n");
  hash.update(JSON.stringify(stable({
    dependencies: rootPkg.dependencies ?? {},
    overrides: rootPkg.overrides ?? {},
    electron: electronPkg.devDependencies?.electron ?? "",
    prodLocked,
  })));
  for (const rel of ["electron/dist/main.cjs", "electron/dist/preload.cjs"]) {
    hash.update(`\n--${rel}--\n`);
    hash.update(readFileSync(join(root, rel)));
  }
  return hash.digest("hex").slice(0, 12);
}

export const RUNTIME_BUNDLE_PATHS = [
  "package.json",
  "server/src/script-tools-preload.mjs",
  "server/src/provider-host.mjs",
  "server/src/hacker-instructions.md",
  "server/mcp",
  "shared",
  "vendor",
  "dist/web",
  "electron/dist/backend.mjs",
  "electron/dist/server-main.mjs",
  "electron/dist/lore-entry.mjs",
];

export function runtimeBundleName(version, shellCompat, platform = process.platform) {
  return `Hob-${version}${platform === "win32" ? "-win-x64" : ""}-runtime-${shellCompat}.zip`;
}
