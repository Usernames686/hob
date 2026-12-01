import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, createReadStream, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { lstat, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeShellCompat, RUNTIME_BUNDLE_PATHS, runtimeBundleName } from "./runtime-compat.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = fileURLToPath(new URL("../out/", import.meta.url));
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const shellCompat = computeShellCompat(root);
const runtimeZip = runtimeBundleName(version, shellCompat);

// 顺带打包 ~2.5MB 的纯业务轻包（供壳与依赖未变时应用内秒更）。
const scratch = mkdtempSync(join(tmpdir(), "hob-runtime-pack-"));
try {
  for (const rel of RUNTIME_BUNDLE_PATHS) {
    mkdirSync(dirname(join(scratch, rel)), { recursive: true });
    cpSync(join(root, rel), join(scratch, rel), { recursive: true });
  }
  const dest = join(out, runtimeZip);
  rmSync(dest, { force: true });
  execFileSync("/usr/bin/ditto", ["-c", "-k", "--norsrc", scratch, dest], { stdio: "inherit" });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const names = [`Hob-${version}-arm64-mac.zip`, `Hob-${version}-arm64.dmg`, runtimeZip];

const lines = [];
for (const name of names) {
  const path = join(out, name);
  const info = await lstat(path);
  if (!info.isFile() || !info.size) throw new Error(`Expected a non-empty release file: ${name}`);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  lines.push(`${hash.digest("hex")}  ${name}\n`);
}
const manifest = join(out, "SHA256SUMS.txt");
await writeFile(manifest + ".tmp", lines.join(""));
await rename(manifest + ".tmp", manifest);
