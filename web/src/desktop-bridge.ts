import type { Theme } from "../../shared/types.ts";

export type NotificationTarget =
  | { kind: "approval"; id: string }
  | { kind: "assistant"; id: string; topicId?: string }
  | { kind: "group"; id: string };

export interface HobDesktop {
  pickDirectory(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  revealPath(path: string): Promise<void>;
  notify(title: string, body: string, target: NotificationTarget): Promise<void>;
  setTheme(theme: Theme): Promise<void>;
  onOpenSettings(callback: () => void): () => void;
  onNotificationClick(callback: (target: NotificationTarget) => void): () => void;
}

declare global {
  interface Window { hobDesktop?: HobDesktop }
}

export function desktopBridge(): HobDesktop | undefined {
  return typeof window === "undefined" ? undefined : window.hobDesktop;
}
