import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (process.argv.length !== 3 || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version) || !version.split(".").every(n => Number.isSafeInteger(Number(n)))) {
  throw new Error("Usage: node scripts/bump-version.mjs 1.21.0");
}
const files = [];
for (const dir of ["../../", "../"]) {
  for (const name of ["package.json", "package-lock.json"]) {
    const path = new URL(dir + name, import.meta.url);
    const pkg = JSON.parse(readFileSync(path, "utf8"));
    pkg.version = version;
    if (name === "package-lock.json") pkg.packages[""].version = version;
    files.push([path, JSON.stringify(pkg, null, 2) + "\n"]);
  }
}
for (const [path, contents] of files) writeFileSync(path, contents);
