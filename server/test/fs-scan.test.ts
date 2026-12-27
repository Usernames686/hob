import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listSubdirNames } from "../src/fs-scan.ts";

describe("listSubdirNames", () => {
  it("ignores junk, files and dangling links", () => {
    const root = mkdtempSync(join(tmpdir(), "hob-scan-"));
    mkdirSync(join(root, "real"));
    writeFileSync(join(root, "file"), "x");
    writeFileSync(join(root, ".DS_Store"), "x");
    writeFileSync(join(root, "._junk"), "x");
    symlinkSync(join(root, "real"), join(root, "linked"));
    symlinkSync(join(root, "missing"), join(root, "dangling"));
    expect(listSubdirNames(root).sort()).toEqual(["linked", "real"]);
  });
});
