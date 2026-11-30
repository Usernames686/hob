/** 演示模式里的云桌面状态，地址栏 ?desktop=none（缺省）/ ready / deployed / failed。 */
export type DesktopScene = "none" | "ready" | "deployed" | "failed";

export function desktopMockScene(): DesktopScene {
  const value = new URLSearchParams(globalThis.location?.search ?? "").get("desktop");
  return value === "ready" || value === "deployed" || value === "failed" ? value : "none";
}
