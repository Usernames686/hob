import { useState } from "react";
import { t } from "../../../shared/i18n.ts";
import type { PluginServiceStatus } from "../../../shared/types.ts";
import { BrandIcon } from "../brand-icons.tsx";
import type { Brand } from "../brand-recognition.ts";
import { Icon } from "../icons.tsx";
import { MOCK } from "../store.ts";
import { hobExtension } from "./plugin-meta.ts";

export function pluginName(manifest: Record<string, unknown>, id: string) {
  return typeof manifest.displayName === "string" ? manifest.displayName : typeof manifest.name === "string" ? manifest.name : id;
}

export function pluginDescription(manifest: Record<string, unknown>, id: string): string {
  return id === "vault" ? t("存网站的账号和密码。助手只看得到存了哪些账号，看不到密码；要登录、注册时，由 Hob 核对网址、请你批准后直接填进网页。") : String(manifest.description ?? "");
}

function pluginStatus(status: PluginServiceStatus) {
  return ({ pending_config: t("待配置"), connecting: t("连接中"), idle: t("已连接"), connected: t("已连接"), needs_login: t("需要登录"), needs_relogin: t("需要重新登录"), error: t("出错") })[status];
}

export function PluginStatus({ status }: { status: PluginServiceStatus }) {
  return <span className={`plugin-state ${status}`}><span className="plugin-state-dot" />{pluginStatus(status)}</span>;
}

/** Cards only carry the owner id. Their compact source line uses the installed icon endpoint. */
export function PluginIcon({ id, manifest, source }: { id: string; manifest?: Record<string, unknown>; source?: string }) {
  const [failedSrc, setFailedSrc] = useState("");
  const brand = manifest && MOCK ? manifest.mockBrand : undefined;
  const endpoint = `/api/plugins/${encodeURIComponent(id)}/icon${source ? `?source=${encodeURIComponent(source)}` : ""}`;
  const src = manifest && MOCK && typeof manifest.mockIcon === "string" ? manifest.mockIcon
    : !manifest || typeof hobExtension(manifest).icon === "string" ? endpoint : "";
  const size = manifest ? 22 : 16;
  let icon;
  if (brand === "github" || brand === "mem" || brand === "key") icon = <Icon name={brand} size={size} />;
  else if (typeof brand === "string" && brand) icon = <BrandIcon brand={brand as Brand} size={size} plain />;
  else if (src && failedSrc !== src) icon = <img alt="" src={src} width={manifest ? undefined : size} height={manifest ? undefined : size} onError={() => setFailedSrc(src)} />;
  else icon = <Icon name={manifest && id === "vault" ? "key" : "plugin"} size={size} />;
  return manifest ? <div className={brand ? "plugin-icon plugin-icon-brand" : "plugin-icon"}>{icon}</div> : icon;
}
