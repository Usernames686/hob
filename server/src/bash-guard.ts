import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { t } from "../../shared/i18n.ts";
import { canonicalPath } from "./write-protection.ts";

const reasons = {
  "recursive-delete": () => t("这条命令会递归强制删除根目录、家目录或系统目录。"),
  "disk-write": () => t("这条命令会创建文件系统或直接写入设备。"),
  "fork-bomb": () => t("这条命令会递归创建进程，耗尽主机资源。"),
  "force-push": () => t("强制推送可能覆盖远端分支历史。"),
  "hob-system": () => t("这条命令会修改 Hob 的内部数据或读取敏感配置。"),
};
type Rule = keyof typeof reasons;
type Word = { value: string; glob?: boolean; substitutions?: Token[][]; hereDoc?: string };
type Token = string | Word; // Operators are distinct from quoted or escaped words.

const operators = /^(?:&>>|<<<|<<-|&&|\|\||\|&|&>|>>|>\||>&|<>|<&|<<|[;|&()<>\n])/;
const variable = /^\$(?:\{(HOB_HOME|HOME)\}|(HOB_HOME|HOME)(?!\w))/;

/** Read literal command words without executing expansions. Keep command substitutions as separate commands. */
function tokenize(source: string, home: string): Token[] {
  let pos = 0;
  function list(end?: string): Token[] {
    const tokens: Token[] = [];
    const documents: { delimiter: Word; stripTabs: boolean }[] = [];
    let parens = 0;
    while (pos < source.length) {
      const ch = source[pos];
      if (ch === end && (end !== ")" || !parens)) { pos++; break; }
      if (ch === "#") {
        const newline = source.indexOf("\n", pos);
        pos = newline < 0 ? source.length : newline;
        continue;
      }
      if (source.startsWith("\\\n", pos)) { pos += 2; continue; }
      const op = operators.exec(source.slice(pos))?.[0];
      if (op) {
        tokens.push(op);
        pos += op.length;
        if (op === "(") parens++;
        if (op === ")" && parens) parens--;
        if (op === "\n") {
          for (const { delimiter, stripTabs } of documents.splice(0)) {
            const start = pos;
            while (pos < source.length) {
              const newline = source.indexOf("\n", pos);
              const lineEnd = newline < 0 ? source.length : newline;
              const line = source.slice(pos, lineEnd);
              const lineStart = pos;
              pos = Math.min(lineEnd + 1, source.length);
              if ((stripTabs ? line.replace(/^\t+/, "") : line) === delimiter.value) {
                delimiter.hereDoc = source.slice(start, lineStart);
                break;
              }
            }
          }
        }
        continue;
      }
      if (/\s/.test(ch)) { pos++; continue; }
      const start = pos;
      const word: Word = { value: "" };
      let quote = "";
      while (pos < source.length) {
        const c = source[pos];
        if (!quote && (/\s|[;&|()<>]/.test(c) || c === end)) break;
        if ((c === "'" || c === '"') && (!quote || quote === c)) {
          quote = quote ? "" : c;
          pos++;
        } else if (c === "\\" && quote !== "'" && (!quote || /["\\$\x60\n]/.test(source[pos + 1] ?? ""))) {
          const next = source[++pos];
          if (next && next !== "\n") word.value += next;
          pos++;
        } else if (quote !== "'" && (source.startsWith("$(", pos) || c === "\x60")) {
          pos += c === "$" ? 2 : 1;
          (word.substitutions ??= []).push(list(c === "$" ? ")" : "\x60"));
          word.value += "\0"; // The value is dynamic and cannot identify a literal target.
        } else {
          const match = c === "$" && quote !== "'" ? variable.exec(source.slice(pos)) : null;
          if (match) {
            word.value += (match[1] ?? match[2]) === "HOME" ? homedir() : home;
            pos += match[0].length;
            continue;
          }
          if (c === "*" && !quote) word.glob = true;
          word.value += c === "~" && pos === start && /^(?:\/|$|[\s;&|()<>])/.test(source.slice(pos + 1)) ? homedir() : c;
          pos++;
        }
      }
      // A contiguous unquoted number before a redirection is a descriptor, e.g. git 2>log push.
      if (/^\d+$/.test(source.slice(start, pos)) && /[<>]/.test(source[pos] ?? "")) continue;
      const previous = tokens.at(-1);
      if (previous === "<<" || previous === "<<-") documents.push({ delimiter: word, stripTabs: previous === "<<-" });
      tokens.push(word);
    }
    return tokens;
  }
  return list();
}

// Git Bash accepts both native drive paths and /c/... mount paths. Keep comparison
// paths in the host's path dialect, including when exercising Windows fixtures on POSIX.
function isWindowsPath(path: string): boolean {
  return process.platform === "win32" || /^(?:[a-z]:[\\/]|[\\/]{2}[^/])/i.test(path);
}

function resolve(cwd: string, value: string): string {
  if (!isWindowsPath(cwd)) return posix.resolve(cwd, value);
  const native = value.replace(/^\/(?:cygdrive\/)?([a-z])(?:\/|$)/i, "$1:/");
  return win32.resolve(cwd, native).toLowerCase().replace(/^\\\\\?\\unc\\/, "\\\\").replace(/^\\\\\?\\(?=[a-z]:)/, "");
}

function basename(path: string): string { return (isWindowsPath(path) ? win32 : posix).basename(path); }
function dirname(path: string): string { return (isWindowsPath(path) ? win32 : posix).dirname(path); }

function systemDirectory(path: string): boolean {
  if (!isWindowsPath(path)) return systemDirs.has(path) || path === homedir();
  const root = win32.parse(path).root;
  const drive = process.env.SystemDrive || "C:/";
  const windows = process.env.SystemRoot || process.env.windir || win32.join(drive, "Windows");
  return path === root || [homedir(), windows, win32.join(windows, "System32"), win32.join(windows, "SysWOW64"),
    process.env.ProgramFiles || win32.join(drive, "Program Files"), process.env["ProgramFiles(x86)"] || win32.join(drive, "Program Files (x86)"),
    process.env.ProgramData || win32.join(drive, "ProgramData"), win32.join(drive, "Users"), ...systemDirs,
  ].some(dir => resolve(root, dir) === path);
}

const systemDirs = new Set(["/", "/System", "/usr", "/etc", "/bin", "/sbin"]);
const writers = new Set(["rm", "mv", "tee", "truncate", "chmod"]);
const readers = new Set(["cat", "head", "tail", "less", "more", "base64", "wc", "sort", "cut", "xxd", "od", "strings", "cp", "scp"]);
const shells = new Set(["bash", "sh", "zsh", "dash"]);
const forkBomb = [":", "(", ")", "{", ":", "|", ":", "&", "}", ";", ":"];

function commandWords(words: Word[]): Word[] {
  let i = 0;
  while (i < words.length) {
    const name = basename(words[i].value);
    if (/^\w+=/.test(words[i].value) || ["!", "{", "if", "then", "else", "elif", "while", "until", "do", "exec"].includes(name)) { i++; continue; }
    if (name === "command" || name === "env" || name === "sudo") {
      i++;
      if (name === "command" && /^-[vV]$/.test(words[i]?.value ?? "")) return [];
      while (words[i]?.value.startsWith("-")) {
        const flag = words[i++].value;
        if (name === "sudo" && ["-u", "-g", "-h", "-p", "-C", "-D"].includes(flag)) i++;
        if (name === "env" && ["-u", "-C", "--unset", "--chdir"].includes(flag)) i++;
        if (flag === "--") break;
      }
      continue;
    }
    break;
  }
  return words.slice(i);
}

function inSystem(path: string, system: string): boolean {
  const paths = isWindowsPath(system) ? win32 : posix;
  const rel = paths.relative(system, path);
  return !rel || (rel !== ".." && !rel.startsWith(".." + paths.sep) && !paths.isAbsolute(rel));
}

function actualPath(path: string, followLeaf = true): string {
  if (process.platform !== "win32" && isWindowsPath(path)) return path;
  try {
    const actual = followLeaf ? canonicalPath(path) : resolve(canonicalPath(dirname(path)), basename(path));
    return isWindowsPath(actual) ? actual.toLowerCase() : actual;
  }
  catch { return path; } // A loop or inaccessible ancestor cannot supply a resolved target.
}

function sensitiveFile(path: string, system: string, glob?: boolean): boolean {
  return inSystem(path, system) && (/^(?:secrets|config|auth|push)\.json$/i.test(basename(path)) || !!glob && ["*", "*.json"].includes(basename(path)));
}

function forcePush(args: string[]): boolean {
  let i = 0;
  while (args[i]?.startsWith("-")) {
    if (["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"].includes(args[i++])) i++;
  }
  if (args[i++] !== "push") return false;
  for (; i < args.length && args[i] !== "--"; i++) {
    if (["-o", "--push-option", "--repo", "--receive-pack", "--exec"].includes(args[i])) { i++; continue; }
    if (args[i] === "--force" || /^-[vqufn46]*f[vqufn46]*$/.test(args[i])) return true;
  }
  return false;
}

/** Only curl options that consume a local file. A URL, header or --data-raw value is literal data. */
function curlReadsSystem(args: string[], cwd: string, system: string): boolean {
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    const opt = /^(--(?:data|data-binary|data-ascii|data-urlencode|upload-file|form|config))(?:=(.*))?$|^(-[dTFK])(.*)$/.exec(args[i]);
    if (!opt) continue;
    const name = opt[1] ?? opt[3];
    const value = opt[2] ?? (opt[4] || args[++i]) ?? "";
    let file: string | undefined;
    if (["-T", "-K", "--upload-file", "--config"].includes(name)) file = value;
    else if (name === "-F" || name === "--form") file = /^[^=]+=[@<]([^;]+)/.exec(value)?.[1];
    else if (name === "--data-urlencode") file = /^[^=@]*@(.+)/.exec(value)?.[1];
    else if (value.startsWith("@")) file = value.slice(1);
    if (file && sensitiveFile(actualPath(resolve(cwd, file)), system)) return true;
  }
  return false;
}

// cp's destination may be positional, a separate option argument, or attached to -t.
function copyWritesSystem(args: Word[], cwd: string, home: string, system: string): boolean {
  let destination: string | undefined;
  let options = true;
  const operands: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const value = args[i].value;
    if (options && value === "--") { options = false; continue; }
    if (options && value.startsWith("--")) {
      if (value === "--target-directory") destination = args[++i]?.value;
      else if (value.startsWith("--target-directory=")) destination = value.slice("--target-directory=".length);
      else if (value === "--suffix") i++;
      continue;
    }
    if (options && value.length > 1 && value.startsWith("-")) {
      const option = /^-[^St]*([St])(.*)$/s.exec(value);
      if (option) {
        const argument = option[2] || args[++i]?.value;
        if (option[1] === "t") destination = argument;
      }
      continue;
    }
    operands.push(value);
  }
  destination ??= operands.pop();
  if (!destination) return false;
  const path = resolve(cwd, destination);
  // A directory operand makes each source basename the effective write target (including symlinks).
  const protectedTarget = (target: string) => inSystem(target, resolve(home, "system")) || inSystem(actualPath(target), system);
  return protectedTarget(path) || operands.some(source => protectedTarget(resolve(path, basename(source))));
}

function checkWords(words: Word[], cwd: string, home: string, system: string): Rule | undefined {
  const [program, ...args] = commandWords(words);
  if (!program) return;
  const name = isWindowsPath(cwd) ? win32.basename(program.value).toLowerCase().replace(/\.exe$/, "") : basename(program.value);
  const values = args.map(arg => arg.value);
  const endOptions = values.indexOf("--");
  const flags = endOptions < 0 ? values : values.slice(0, endOptions);
  if (/^mkfs/.test(name) || name === "dd" && values.some(v => /^of=\/dev\/.+/.test(v))) return "disk-write";
  if (name === "git" && forcePush(values)) return "force-push";
  if (name === "cp" && copyWritesSystem(args, cwd, home, system)) return "hob-system";
  if (name === "curl" && curlReadsSystem(values, cwd, system)) return "hob-system";
  if (shells.has(name)) {
    const c = values.findIndex(v => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(v));
    if (c >= 0 && values[c + 1]) return inspect(tokenize(values[c + 1], home), cwd, home, system);
  }
  const recursive = flags.some(v => v === "--recursive" || /^-[^-]*[rR]/.test(v));
  const force = flags.some(v => v === "--force" || /^-[^-]*f/.test(v));
  const edits = writers.has(name) || name === "sed" && flags.some(v => /^--in-place(?:=|$)|^-[Enrz]*i/.test(v));
  const patternReader = ["grep", "rg", "sed", "awk", "jq"].includes(name);
  const reads = readers.has(name) || patternReader;
  if (!edits && !reads) return;
  const hasPatternFlag = flags.some(v => /^--(?:regexp|file|expression|from-file)(?:=|$)|^-[^-]*[ef]/.test(v));
  let needsPattern = patternReader && !hasPatternFlag;
  let skipValue = false;
  for (const [i, arg] of args.entries()) {
    const v = arg.value;
    if (skipValue) { skipValue = false; continue; }
    if ((endOptions < 0 || i <= endOptions) && v.startsWith("-")) {
      if (patternReader) {
        const fileFlag = /^(?:--(?:file|from-file)=|-f)(.+)/.exec(v)?.[1];
        if (fileFlag && reads && sensitiveFile(actualPath(resolve(cwd, fileFlag)), system)) return "hob-system";
        skipValue = /^--(?:regexp|expression)$|^-[^-]*e$/.test(v);
      }
      continue;
    }
    if (needsPattern) { needsPattern = false; continue; }
    const path = resolve(cwd, v);
    const target = arg.glob && basename(path) === "*" ? dirname(path) : path;
    if (name === "rm" && recursive && force && (systemDirectory(target) || (target !== path && systemDirectory(actualPath(target))))) return "recursive-delete";
    // Unlinking a symlink acts on the directory entry. Reads and output redirections follow it.
    const unlink = name === "rm" || name === "mv" && i < args.length - 1;
    const actual = actualPath(path, !unlink);
    if (edits && (inSystem(path, resolve(home, "system")) || inSystem(actual, system))) return "hob-system";
    if (name === "mv" || name === "rm" && recursive) {
      const directory = target === path ? actual : dirname(actual);
      if (inSystem(system, directory)) return "hob-system";
    }
    if (reads && sensitiveFile(actual, system, arg.glob)) return "hob-system";
  }
}

function inspect(tokens: Token[], cwd: string, home: string, system: string): Rule | undefined {
  let words: Word[] = [];
  let redirect = "";
  const dirs: string[] = [];
  for (let i = 0; i <= tokens.length; i++) {
    const token = tokens[i] ?? ";";
    if (typeof token !== "string") {
      for (const inner of token.substitutions ?? []) {
        const found = inspect(inner, cwd, home, system);
        if (found) return found;
      }
      if (redirect) {
        const path = actualPath(resolve(cwd, token.value));
        if ([">", ">>", ">|", "&>", "&>>", "<>", ">&"].includes(redirect) && inSystem(path, system)) return "hob-system";
        if (redirect === "<" && sensitiveFile(path, system, token.glob)) return "hob-system";
        const script = redirect === "<<<" ? token.value : token.hereDoc;
        if (script && shells.has(basename(commandWords(words)[0]?.value ?? ""))) {
          const found = inspect(tokenize(script, home), cwd, home, system);
          if (found) return found;
        }
        redirect = "";
      } else {
        if (!words.length && token.value === ":" && forkBomb.every((part, offset) => {
          const item = tokens[i + offset];
          return [":", "{", "}"].includes(part) ? typeof item === "object" && item.value === part : item === part;
        })) return "fork-bomb";
        words.push(token);
      }
    } else if (/[<>]/.test(token)) {
      redirect = token;
    } else {
      const found = checkWords(words, cwd, home, system);
      if (found) return found;
      if (words[0]?.value === "cd" && !["|", "|&", "||", "&"].includes(token)) {
        cwd = resolve(cwd, words.length === 1 ? homedir() : words.at(-1)!.value);
      }
      if (token === "(") dirs.push(cwd);
      if (token === ")") cwd = dirs.pop() ?? cwd;
      words = [];
      redirect = "";
    }
  }
}

export function checkDangerousBashCommand(command: string, options: { home: string; cwd?: string }): { blocked: true; reason: string; rule: string } | { blocked: false } {
  const home = resolve(options.home, ".");
  const rule = inspect(tokenize(command, home), options.cwd ?? home, home, actualPath(resolve(home, "system")));
  return rule ? { blocked: true, rule, reason: reasons[rule]() } : { blocked: false };
}
