import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { WebhookError } from "./errors";
import type { Settings } from "./settings";

// timingSafeEqual requires equal-length buffers even for a wrong-length token.
const digest = (value: string) => createHash("sha256").update(value).digest();

// Sharkord forwards the raw request URL. A wildcard also matches nested
// paths, so accept exactly one segment and never read credentials from a query.
function pathToken(req: IncomingMessage, prefix: string) {
  const path = req.url?.split("?", 1)[0];
  if (!path?.startsWith(prefix) || req.headers.authorization !== undefined)
    return;
  try {
    const value = decodeURIComponent(path.slice(prefix.length));
    if (!/[\s/\\\p{Cc}]/u.test(value)) return value;
  } catch {
    // Invalid percent encoding is an authentication failure.
    return;
  }
}

/** Exact routes require Bearer credentials. Wildcard routes require explicit
 * opt-in and reject requests that also supply an Authorization header.
 */
export function authenticate(
  req: IncomingMessage,
  settings: Settings,
  tokenPrefix?: string,
) {
  const token = settings.get("webhookToken");
  if (
    !token.trim() ||
    (!settings.get("channelIds").length && !settings.get("categoryIds").length)
  )
    throw new WebhookError("not_configured");
  const usesPath = tokenPrefix !== undefined;
  if (usesPath && !settings.get("allowTokenInUrl"))
    throw new WebhookError("unauthorized");
  const supplied = usesPath
    ? pathToken(req, tokenPrefix)
    : /^Bearer +([^\s]+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!supplied || !timingSafeEqual(digest(token), digest(supplied)))
    throw new WebhookError("unauthorized");

  // Reject a request whose credential was rotated during a slow upload.
  return function checkToken() {
    if (
      settings.get("webhookToken") !== token ||
      (usesPath && !settings.get("allowTokenInUrl"))
    )
      throw new WebhookError("settings_changed");
  };
}
