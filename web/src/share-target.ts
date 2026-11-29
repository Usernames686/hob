export const SHARE_CACHE = "hob-share-v1";
export const SHARE_META_URL = "/__hob_share__/meta";

export interface SharedInboxPayload {
  title?: string;
  text?: string;
  url?: string;
  files: File[];
}

type ShareText = Omit<SharedInboxPayload, "files">;

export function formatSharedText(payload: ShareText): string {
  const title = payload.title?.trim();
  const text = payload.text?.trim() ?? "";
  const url = payload.url?.trim();
  const parts: string[] = [];
  if (title && !text.includes(title)) parts.push(title);
  if (text) parts.push(text);
  if (url && !parts.some((part) => part.includes(url))) parts.push(url);
  return parts.join("\n");
}

function readPayload(source: FormData | URLSearchParams, files: File[] = []): SharedInboxPayload | null {
  const field = (key: string) => {
    const value = source.get(key);
    return typeof value === "string" ? value.trim() || undefined : undefined;
  };
  const title = field("title");
  const text = field("text");
  const url = field("url");
  return title || text || url || files.length ? { title, text, url, files } : null;
}

export function readShareFromSearch(search: string): SharedInboxPayload | null {
  return readPayload(new URLSearchParams(search));
}

export async function takeCachedShare(id: string): Promise<SharedInboxPayload | null> {
  if (typeof caches === "undefined") return null;
  const cacheName = `${SHARE_CACHE}-${id}`;
  const response = await caches.match(SHARE_META_URL, { cacheName });
  if (!response) return null;
  const form = await response.formData();
  const payload = readPayload(form, form.getAll("files").filter((entry) => typeof entry !== "string"));
  return await caches.delete(cacheName) ? payload : null;
}

export async function consumeIncomingShare(): Promise<SharedInboxPayload | null> {
  const params = new URLSearchParams(location.search);
  const fields = ["share", "title", "text", "url"];
  if (!fields.some((field) => params.has(field))) return null;
  const id = params.get("share");
  const cached = id ? await takeCachedShare(id) : null;
  const payload = cached ?? readPayload(params);
  for (const field of fields) params.delete(field);
  const path = location.pathname === "/share-target" ? "/" : location.pathname;
  history.replaceState(history.state, "", path + (params.size ? `?${params}` : "") + location.hash);
  return payload;
}
