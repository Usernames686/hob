import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function signature(secret: string, token: string): string {
  return createHmac("sha256", secret).update(token).digest("hex");
}

export function issueCookie(config: { cookieSecret: string }): string {
  const token = randomBytes(24).toString("hex");
  return `${token}.${signature(config.cookieSecret, token)}`;
}

export function validCookie(config: { cookieSecret: string }, value: string | undefined): boolean {
  if (!value) return false;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return false;
  const token = value.slice(0, dot);
  const given = value.slice(dot + 1);
  const expected = signature(config.cookieSecret, token);
  if (given.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(given, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}
