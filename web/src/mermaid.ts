type Mermaid = typeof import("mermaid").default;

let instance: Mermaid | undefined;
let loading: Promise<Mermaid> | undefined;
let configuredTheme: "dark" | "default" | undefined;

function isDarkTheme(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

function configure(mermaid: Mermaid, isDark = isDarkTheme()): Mermaid {
  const theme = isDark ? "dark" : "default";
  if (configuredTheme !== theme) {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme });
    configuredTheme = theme;
  }
  return mermaid;
}

export function loadMermaid(isDark = isDarkTheme()): Promise<Mermaid> {
  if (instance) return Promise.resolve(configure(instance, isDark));
  return loading ??= import("mermaid").then(({ default: mermaid }) => {
    instance = mermaid;
    return configure(mermaid, typeof document === "undefined" ? isDark : isDarkTheme());
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
}

export function preloadMermaid(): void {
  void loadMermaid().catch(() => {});
}
