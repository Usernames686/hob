import { existsSync } from "node:fs";
import { chromium, type Browser, type LaunchOptions } from "playwright-core";

const CANDIDATE_PATHS: Record<string, string[]> = {
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ],
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
};

export function resolveChromeExecutable(): string | undefined {
  const fromEnv = process.env.HOB_TEST_CHROME || process.env.CHROME_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) return bundled;
  } catch {
    // Ignore when playwright-core cannot resolve a bundled binary on this host.
  }
  for (const candidate of CANDIDATE_PATHS[process.platform] ?? []) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function launchTestBrowser(options: LaunchOptions = {}): Promise<Browser> {
  const executablePath = options.executablePath ?? resolveChromeExecutable();
  const args = options.args ?? ["--no-sandbox"];
  return chromium.launch({
    ...options,
    ...(executablePath ? { executablePath } : {}),
    args,
  });
}
