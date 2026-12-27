import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const JUNK = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function ignored(name: string): boolean {
  return JUNK.has(name) || name.startsWith("._");
}

/** List directory names, retaining valid symlinked directories and skipping junk/files. */
export function listSubdirNames(dir: string): string[] {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP") return [];
    throw error;
  }
  return entries.flatMap((entry) => {
    if (ignored(entry.name)) return [];
    if (entry.isDirectory()) return [entry.name];
    if (!entry.isSymbolicLink()) return [];
    try { return statSync(join(dir, entry.name)).isDirectory() ? [entry.name] : []; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP") return [];
      throw error;
    }
  });
}
