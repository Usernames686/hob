import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const out = fileURLToPath(new URL("../out/", import.meta.url));
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const names = [`Hob-${version}-arm64-mac.zip`, `Hob-${version}-arm64.dmg`];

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
