import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopUpdateState } from "../../web/src/desktop-bridge.ts";
import { getDesktopPrefs, normalizeDesktopPrefs, setDesktopPrefs } from "../src/prefs.ts";
import { canInstallInPlace, DesktopUpdater, isAllowedDownloadUrl, isNewerSemver, isSafeZipEntry, parseSemver,
  parseSha256Sums, resolveAppBundlePath, selectMacAsset } from "../src/updater.ts";

const { app, shell, net, proxySession } = vi.hoisted(() => ({
  app: { isPackaged: false, getPath: vi.fn(), getLoginItemSettings: vi.fn(), setLoginItemSettings: vi.fn() },
  shell: { openPath: vi.fn() },
  net: { request: vi.fn() }, proxySession: { setProxy: vi.fn() },
}));
vi.mock("electron", () => ({ app, shell, net, session: { fromPartition: () => proxySession } }));
vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

let dir: string;
beforeEach(() => {
  // Darwin's default tmpdir is under /var/folders, an intentionally ineligible install location.
  dir = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "hob-update-test-"));
  app.getPath.mockReturnValue(dir);
  app.isPackaged = false;
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

const repo = "Usernames686/hob";
const latest = `https://api.github.com/repos/${repo}/releases/latest`;
const releaseRoot = `https://github.com/${repo}/releases/download/v1.21.0/`;
const asset = (name: string) => ({ name, browser_download_url: releaseRoot + name });
const zip = asset("Hob-1.21.0-arm64-mac.zip"), dmg = asset("Hob-1.21.0-arm64.dmg");
const sums = asset("SHA256SUMS.txt");
const payload = Buffer.from("Hob update fixture");
const sha = createHash("sha256").update(payload).digest("hex");
const release = { tag_name: "v1.21.0", body: "Release notes", published_at: "2026-11-30T00:00:00Z", assets: [zip, dmg, sums] };

describe("stable versions and release files", () => {
  it("compares integer components and accepts an optional v", () => {
    expect(parseSemver("v0.10.2")).toEqual([0, 10, 2]);
    expect(isNewerSemver("v1.10.0", "1.9.99")).toBe(true);
    expect(isNewerSemver("2.0.0", "1.99.99")).toBe(true);
    expect(isNewerSemver("1.2.11", "v1.2.10")).toBe(true);
    expect(isNewerSemver("1.2.3", "v1.2.3")).toBe(false);
    expect(isNewerSemver("1.2.9", "1.2.11")).toBe(false);
  });
  it.each(["", "1.2", "01.2.3", "1.2.3.4", "v1.2.3-beta.1", "1.2.3+build", "v9007199254740992.0.0"])("rejects %j", raw => {
    expect(parseSemver(raw)).toBeNull();
    expect(isNewerSemver(raw, "0.0.0")).toBe(false);
    expect(isNewerSemver("9.9.9", raw)).toBe(false);
  });
  it("reads shasum and binary marker lines, CRLF and spaces in filenames", () => {
    expect(parseSha256Sums(`${sha.toUpperCase()}  Hob Desktop.zip\r\n${sha} *${dmg.name}\nwrong  bad\n`))
      .toEqual(new Map([["Hob Desktop.zip", sha], [dmg.name, sha]]));
    expect(() => parseSha256Sums(`${sha}  Hob.zip\n${sha}  Hob.zip`)).toThrow(/重复/);
  });
  it.each(["github.com", "api.github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com",
    "codeload.github.com", "other.githubusercontent.com"])("allows HTTPS on %s", host => {
    expect(isAllowedDownloadUrl(`https://${host}/file?a=1`)).toBe(true);
  });
  it.each(["http://github.com/a", "file:///tmp/a", "not a URL", "https://github.com.example.org/a", "https://githubusercontent.com/a",
    "https://evilgithubusercontent.com/a", "https://github.com@evil.org/a", "https://evil.org@github.com/a",
    "https://github.com:123/a", "https://localhost/a"])("rejects %s", url => {
    expect(isAllowedDownloadUrl(url)).toBe(false);
  });
  it("selects native assets by mode, preferring Hob's names", () => {
    const otherZip = asset("mac-arm64.zip"), otherDmg = asset("mac-arm64.dmg");
    const assets = [otherDmg, otherZip, dmg, sums, zip];
    expect(selectMacAsset(assets, "inplace")).toEqual({ asset: zip, installMode: "inplace", sums });
    expect(selectMacAsset(assets, "dmg")).toEqual({ asset: dmg, installMode: "dmg", sums });
    expect(selectMacAsset([otherDmg, sums], "inplace")).toMatchObject({ asset: otherDmg, installMode: "dmg" });
    expect(selectMacAsset([otherZip, sums], "inplace")?.asset).toBe(otherZip);
    expect(selectMacAsset([zip], "dmg")).toBeNull();
    expect(selectMacAsset([asset("Hob-x64.dmg"), asset("../Hob-arm64.dmg"), asset("Hob-arm64.dmg.blockmap")], "dmg")).toBeNull();
  });
});

describe("installation location", () => {
  it("accepts bundle-relative ZIP entries and rejects absolute and parent paths", () => {
    expect(isSafeZipEntry("Hob.app/Contents/Frameworks/Electron Framework.framework/Versions/A")).toBe(true);
    for (const path of ["/folder", "C:/folder", "../folder", "folder/../file", "folder\\..\\file"]) expect(isSafeZipEntry(path)).toBe(false);
  });
  it("resolves an absolute path inside an app bundle", () => {
    expect(resolveAppBundlePath("/Applications/Hob.app/Contents/MacOS/Hob")).toBe("/Applications/Hob.app");
    expect(resolveAppBundlePath("/usr/local/bin/Hob")).toBeNull();
    expect(resolveAppBundlePath("/Applications/Hob.app-copy/Hob")).toBeNull();
    expect(resolveAppBundlePath("Hob.app/Contents/MacOS/Hob")).toBeNull();
  });
  it("requires a packaged, writable app and parent outside mounted and translocated locations", () => {
    const path = join(dir, "Hob.app");
    mkdirSync(path);
    expect(canInstallInPlace(path, true)).toBe(true);
    expect(canInstallInPlace(path, false)).toBe(false);
    for (const bad of [null, dir, join(dir, "missing.app"), "/Volumes/Hob/Hob.app", "/private/var/folders/a/AppTranslocation/Hob.app", "/var/folders/a/Hob.app"]) {
      expect(canInstallInPlace(bad, true)).toBe(false);
    }
    symlinkSync(path, join(dir, "Alias.app"));
    expect(canInstallInPlace(join(dir, "Alias.app"), true)).toBe(false);
    if (process.getuid?.() !== 0) {
      for (const location of [path, dir]) {
        chmodSync(location, 0o555);
        try { expect(canInstallInPlace(path, true)).toBe(false); }
        finally { chmodSync(location, 0o700); }
      }
    }
  });
});

describe("desktop preferences", () => {
  const defaults = { onboardingDone: false, openAtLogin: false, closeToTray: true };
  it("accepts only known own boolean fields", () => {
    expect(normalizeDesktopPrefs(undefined)).toEqual(defaults);
    expect(normalizeDesktopPrefs(null)).toEqual(defaults);
    expect(normalizeDesktopPrefs(Object.create({ openAtLogin: true }))).toEqual(defaults);
    expect(normalizeDesktopPrefs({ onboardingDone: true, openAtLogin: 1, closeToTray: false, unknown: true }))
      .toEqual({ ...defaults, onboardingDone: true, closeToTray: false });
  });
  it("persists partial patches atomically and ignores invalid values", () => {
    expect(getDesktopPrefs()).toEqual(defaults);
    writeFileSync(join(dir, "desktop-prefs.json.tmp"), "stale");
    setDesktopPrefs({ openAtLogin: true, closeToTray: false });
    const result = setDesktopPrefs({ onboardingDone: true, closeToTray: "true", extra: true });
    expect(result).toEqual({ openAtLogin: true, closeToTray: false, onboardingDone: true });
    expect(getDesktopPrefs()).toEqual(result);
    expect(JSON.parse(readFileSync(join(dir, "desktop-prefs.json"), "utf8"))).toEqual(result);
    expect(readdirSync(dir)).toEqual(["desktop-prefs.json"]);
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });
  it.runIf(process.platform === "darwin")("uses the current packaged app's macOS login item setting", () => {
    app.isPackaged = true;
    app.getLoginItemSettings.mockReturnValue({ openAtLogin: true });
    expect(getDesktopPrefs().openAtLogin).toBe(true);
    app.setLoginItemSettings.mockImplementation(({ openAtLogin }) => app.getLoginItemSettings.mockReturnValue({ openAtLogin }));
    expect(setDesktopPrefs({ openAtLogin: false }).openAtLogin).toBe(false);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: false });
  });
});

type Reply = (url: string, init: RequestInit) => Response | Promise<Response>;
function releaseFiles(bytes: Buffer): Reply {
  const digest = createHash("sha256").update(bytes).digest("hex");
  return url => {
    if (url === latest) return Response.json(release);
    if (url === sums.browser_download_url) return new Response(`${digest}  ${zip.name}\n${digest}  ${dmg.name}`);
    return new Response(bytes);
  };
}

function setup(reply?: Reply, packaged = true) {
  const appBundlePath = join(dir, "Hob.app");
  mkdirSync(appBundlePath);
  const states: DesktopUpdateState[] = [];
  const fetchImpl = vi.fn(reply);
  const onBeforeRestart = vi.fn();
  const updater = new DesktopUpdater({
    currentVersion: "1.20.0", repo, home: dir, userData: dir, isPackaged: packaged, appBundlePath,
    onState: state => states.push(state), onBeforeRestart, fetchImpl: reply && fetchImpl,
  });
  return { updater, states, fetchImpl, onBeforeRestart };
}

describe("DesktopUpdater", () => {
  it.each(["v1.20.0", "v1.19.9", "v2.0.0-beta.1"])("checks %s without offering an update", async tag_name => {
    const { updater, states, fetchImpl } = setup(() => Response.json({ ...release, tag_name }));
    expect(updater.getUpdateState()).toEqual({ status: "idle", currentVersion: "1.20.0", repo });
    expect(await updater.checkForUpdates()).toMatchObject({ status: "up-to-date", checkedAt: expect.any(String) });
    expect(states.map(s => s.status)).toEqual(["checking", "up-to-date"]);
    expect(fetchImpl).toHaveBeenCalledWith(latest, expect.objectContaining({ headers: { Accept: "application/vnd.github+json", "User-Agent": "Hob-Desktop/1.20.0" } }));
  });
  it("streams a redirected ZIP, emits byte progress and verifies the selected checksum", async () => {
    const cdn = "https://release-assets.githubusercontent.com/file";
    const { updater, states } = setup(url => {
      if (url === latest) return Response.json({ ...release, assets: [{ ...zip, size: payload.length }, sums] });
      if (url === zip.browser_download_url) return Response.redirect(cdn);
      if (url === cdn) return new Response(payload);
      if (url === sums.browser_download_url) return new Response(`${"0".repeat(64)}  ${dmg.name}\n${sha.toUpperCase()}  ${zip.name}\n`);
      throw Error(url);
    });
    const available = await updater.checkForUpdates();
    expect(available).toMatchObject({ status: "available", latestVersion: "1.21.0", installMode: "inplace", assetName: zip.name,
      assetSize: payload.length, releaseNotes: release.body, publishedAt: release.published_at, releaseUrl: `https://github.com/${repo}/releases/tag/v1.21.0` });
    const download = updater.downloadUpdate();
    expect(updater.downloadUpdate()).toBe(download);
    const path = join(dir, "updates", zip.name);
    expect(await download).toMatchObject({ status: "ready", downloadedPath: path, installMode: "inplace" });
    expect([...new Set(states.map(s => s.status))]).toEqual(["checking", "available", "downloading", "verifying", "ready"]);
    expect(states).toContainEqual(expect.objectContaining({ status: "downloading", receivedBytes: payload.length, totalBytes: payload.length, percent: 100, bytesPerSecond: expect.any(Number) }));
    expect(readFileSync(path)).toEqual(payload);
    expect(readdirSync(join(dir, "updates"))).toEqual([zip.name]);
  });
  it.each(["wrong digest", "missing entry", "malformed digest"])("removes unverified files on %s", async failure => {
    const { updater } = setup(url => {
      if (url === latest) return Response.json(release);
      if (url === zip.browser_download_url) return new Response(payload);
      return new Response(failure === "wrong digest" ? `${"0".repeat(64)}  ${zip.name}` : failure === "missing entry" ? `${sha}  ${dmg.name}` : `bad  ${zip.name}`);
    });
    await updater.checkForUpdates();
    expect(await updater.downloadUpdate()).toMatchObject({ status: "error", error: expect.stringContaining("SHA-256 校验失败") });
    expect(readdirSync(join(dir, "updates"))).toEqual([]);
    expect((await updater.installUpdate()).ok).toBe(false);
  });
  it("cancels a live response, removes the part, then retries successfully", async () => {
    let retried = false;
    const cancelBody = vi.fn();
    const { updater } = setup(url => {
      if (url === latest) return Response.json(release);
      if (url === sums.browser_download_url) return new Response(`${sha}  ${zip.name}`);
      if (retried) return new Response(payload);
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(payload); }, cancel: cancelBody }));
    });
    const available = await updater.checkForUpdates();
    const active = updater.downloadUpdate();
    const partial = join(dir, "updates", zip.name + ".part");
    await vi.waitFor(() => expect(existsSync(partial) && readFileSync(partial).length).toBe(payload.length));
    expect(await updater.checkForUpdates()).toMatchObject({ status: "downloading" });
    expect(await updater.cancelUpdateDownload()).toEqual(available);
    expect(await active).toEqual(available);
    expect(cancelBody).toHaveBeenCalledOnce();
    expect(readdirSync(join(dir, "updates"))).toEqual([]);
    retried = true;
    expect(await updater.downloadUpdate()).toMatchObject({ status: "ready" });
  });
  it("rejects a release with no checksum manifest before downloading", async () => {
    const { updater, fetchImpl } = setup(() => Response.json({ ...release, assets: [zip] }));
    await updater.checkForUpdates();
    expect(await updater.downloadUpdate()).toMatchObject({ status: "error", error: expect.stringContaining("SHA256SUMS.txt") });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await updater.installUpdate()).ok).toBe(false);
  });
  it.each([true, false])("rechecks the cached package before installation (in place: %s)", async inplace => {
    const { updater, onBeforeRestart } = setup(releaseFiles(payload), inplace);
    await updater.checkForUpdates();
    const ready = await updater.downloadUpdate();
    if (ready.status !== "ready") throw Error(ready.status);
    writeFileSync(ready.downloadedPath, "changed since download");
    expect(await updater.installUpdate()).toEqual({ ok: false, error: expect.stringContaining("SHA-256") });
    expect(updater.getUpdateState().status).toBe("error");
    expect(shell.openPath).not.toHaveBeenCalled();
    expect(onBeforeRestart).not.toHaveBeenCalled();
  });
  it("times out a stalled transfer and removes its partial file", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const started = Promise.withResolvers<void>();
    const { updater } = setup(url => {
      if (url === latest) return Response.json(release);
      started.resolve();
      return new Response(new ReadableStream());
    });
    await updater.checkForUpdates();
    const pending = updater.downloadUpdate();
    await started.promise;
    await vi.advanceTimersByTimeAsync(60_001);
    expect(await pending).toMatchObject({ status: "error", error: expect.stringContaining("无进展") });
    expect(readdirSync(join(dir, "updates"))).toEqual([]);
  });
  it("applies the proxy bypass list and limits native redirect events", async () => {
    mkdirSync(join(dir, "system"));
    writeFileSync(join(dir, "system/settings.json"), JSON.stringify({ settings: { general: {
      proxy: "http://localhost:3128", noProxy: "localhost, api.github.com",
    } } }));
    const hop = () => request.emit("redirect", 302, "GET", "https://github.com/redirect");
    const request = Object.assign(new EventEmitter(), { setHeader: vi.fn(), abort: vi.fn(), end: hop, followRedirect: vi.fn(hop) });
    net.request.mockReturnValueOnce(request);
    const { updater } = setup();
    expect(await updater.checkForUpdates()).toMatchObject({ status: "error", error: expect.stringContaining("重定向") });
    expect(proxySession.setProxy).toHaveBeenCalledWith({ mode: "fixed_servers", proxyRules: "http://localhost:3128", proxyBypassRules: "localhost;api.github.com" });
    expect(request.followRedirect).toHaveBeenCalledTimes(8);
    expect(request.abort).toHaveBeenCalledOnce();
  });
  it("blocks an untrusted redirect before making another request", async () => {
    const { updater, fetchImpl } = setup(url => url === latest ? Response.json(release) : Response.redirect("https://bad.example/file"));
    await updater.checkForUpdates();
    expect(await updater.downloadUpdate()).toMatchObject({ status: "error", error: expect.stringContaining("GitHub HTTPS") });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(readdirSync(join(dir, "updates"))).toEqual([]);
  });
  it("reports failed release checks and allows another check", async () => {
    let attempt = 0;
    const { updater } = setup(() => ++attempt === 1 ? new Response(null, { status: 403 }) : Response.json(release));
    expect(await updater.checkForUpdates()).toMatchObject({ status: "error", error: expect.stringContaining("403") });
    expect(await updater.checkForUpdates()).toMatchObject({ status: "available" });
  });
  it("opens a downloaded DMG, reports Finder errors and leaves Hob running", async () => {
    const { updater, onBeforeRestart } = setup(releaseFiles(payload), false);
    expect(await updater.checkForUpdates()).toMatchObject({ status: "available", installMode: "dmg" });
    await updater.downloadUpdate();
    shell.openPath.mockResolvedValueOnce("打开失败").mockResolvedValueOnce("");
    expect(await updater.installUpdate()).toEqual({ ok: false, error: "打开失败" });
    expect(await updater.installUpdate()).toEqual({ ok: true });
    expect(shell.openPath).toHaveBeenCalledWith(join(dir, "updates", dmg.name));
    expect(onBeforeRestart).not.toHaveBeenCalled();
  });
});

describe.runIf(process.platform === "darwin")("native macOS installer", () => {
  function archivedApp(id: string, signed: boolean, version = "1.21.0", arch = "arm64") {
    const bundle = join(dir, "Publisher's files", "Hob Desktop.app");
    const contents = join(bundle, "Contents");
    mkdirSync(join(contents, "MacOS"), { recursive: true });
    execFileSync("/usr/bin/clang", ["-arch", arch, "-x", "c", "-", "-o", join(contents, "MacOS/Hob")], { input: "int main(void) { return 0; }" });
    writeFileSync(join(contents, "Info.plist"), `<?xml version="1.0"?><plist version="1.0"><dict>
      <key>CFBundleIdentifier</key><string>${id}</string>
      <key>CFBundleShortVersionString</key><string>${version}</string>
      <key>CFBundleExecutable</key><string>Hob</string>
      <key>CFBundlePackageType</key><string>APPL</string>
    </dict></plist>`);
    if (signed) execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", bundle], { stdio: "pipe" });
    const archive = join(dir, "update.zip");
    execFileSync("/usr/bin/ditto", ["-ck", "--keepParent", bundle, archive]);
    return readFileSync(archive);
  }

  it.each([
    ["com.example.other", true, "1.21.0", "arm64", "应用标识"], ["com.hob.desktop", false, "1.21.0", "arm64", "codesign"],
    ["com.hob.desktop", true, "1.20.0", "arm64", "版本"], ["com.hob.desktop", true, "1.21.0", "x86_64", "arm64"],
  ] as const)(
    "rejects an invalid bundle before restart (%s, signed %s, %s, %s)", async (id, signed, version, arch, error) => {
      const { updater, onBeforeRestart } = setup(releaseFiles(archivedApp(id, signed, version, arch)));
      await updater.checkForUpdates();
      await updater.downloadUpdate();
      expect(await updater.installUpdate()).toMatchObject({ ok: false, error: expect.stringContaining(error) });
      expect(readdirSync(join(dir, "updates"))).toEqual([zip.name]);
      expect(spawn).not.toHaveBeenCalled();
      expect(onBeforeRestart).not.toHaveBeenCalled();
    });

  it.each(["move", "launch"])("restores the original ad-hoc bundle on a failed %s", async failure => {
    const bytes = archivedApp("com.hob.desktop", true);
    const { updater, onBeforeRestart } = setup(releaseFiles(bytes));
    await updater.checkForUpdates();
    await updater.downloadUpdate();
    // Capture the handoff without quitting Vitest or opening an application.
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    vi.mocked(spawn).mockImplementationOnce(() => actual.spawn("/usr/bin/true"));
    expect(await updater.installUpdate()).toEqual({ ok: true });
    expect(onBeforeRestart).toHaveBeenCalledOnce();
    expect((await updater.installUpdate()).ok).toBe(false);
    expect(spawn).toHaveBeenCalledOnce();
    const [command, args, options] = vi.mocked(spawn).mock.calls[0];
    expect(command).toBe("/bin/sh");
    expect(options).toMatchObject({ detached: true, stdio: "ignore" });
    const [flag, script, name, parent, target, backup, extracted, staging, sibling] = args as readonly string[];
    expect(parent).toBe(String(process.pid));
    expect(target).toBe(join(dir, "Hob.app"));
    expect(existsSync(join(extracted, "Contents/Info.plist"))).toBe(true);
    writeFileSync(join(target, "original"), "old app");
    if (failure === "move") rmSync(extracted, { recursive: true });
    const exited = spawnSync("/usr/bin/true");
    // Simulate a LaunchServices refusal without opening a test application.
    const rollback = spawnSync(command, [flag, script.replace("/usr/bin/open", "/usr/bin/false"), name, String(exited.pid), target, backup, extracted, staging, sibling]);
    expect(rollback.status).toBe(1);
    expect(readFileSync(join(target, "original"), "utf8")).toBe("old app");
    expect(existsSync(backup)).toBe(false);
    expect(existsSync(staging)).toBe(false);
  });
});
