import { authenticate } from "./auth";
import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  PluginContext,
  TPluginHttpRouteHandler,
} from "@sharkord/plugin-sdk";
import { WebhookError } from "./errors";
import { parseMessage } from "./message";
import { readJson } from "./payload";
import { authorizeDestination, type Settings } from "./settings";
import type { Uploads } from "./uploads";

type Result =
  | { messageId: number }
  | { fileId: string; expiresAt: number }
  | { error: string };

function reply(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: Result,
) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
    ...(!req.complete ? { Connection: "close" } : {}),
  });
  res.end(JSON.stringify(body));
}

async function sendMessage(
  ctx: PluginContext,
  settings: Settings,
  uploads: Uploads,
  req: IncomingMessage,
  checkToken: () => void,
) {
  const { channelId, html, options, ids } = parseMessage(await readJson(req));
  // Authorize before claiming IDs or reading potentially large files.
  await authorizeDestination(ctx, settings, channelId);
  checkToken();

  const result = await uploads.withFiles(ids, async (files, expiresAt) => {
    // A moderator may have moved the channel or revoked a grant during I/O.
    if (files.length) await authorizeDestination(ctx, settings, channelId);
    checkToken();
    if (Date.now() >= expiresAt)
      throw new WebhookError("attachment_unavailable");

    // PR #2: options contains only the validated per-message overrides and
    // the preview policy. Sharkord takes ownership of its own copy of files.
    return ctx.messages.send(
      channelId,
      html,
      files.length ? { ...options, files } : options,
    );
  });
  return { channelId, result };
}

/** Sharkord mounts both anonymous routes under /plugins/avatar-message-hook.
 * Authenticate before reading either body. Log only authorized destinations.
 */
export function registerWebhooks(
  ctx: PluginContext,
  settings: Settings,
  uploads: Uploads,
) {
  for (const path of ["/upload", "/send"]) {
    // Register patterns only. The host logs registered routes, and our own
    // logs must use the fixed endpoint name even on authentication failure.
    const handler =
      (tokenPrefix?: string): TPluginHttpRouteHandler =>
      async (req, res) => {
        try {
          const checkToken = authenticate(req, settings, tokenPrefix);
          if (path === "/upload") {
            const uploaded = await uploads.upload(req, checkToken);
            reply(req, res, 201, uploaded);
            ctx.logger.log({ path, status: 201 });
            return;
          }
          const { channelId, result } = await sendMessage(
            ctx,
            settings,
            uploads,
            req,
            checkToken,
          );
          reply(req, res, 201, { messageId: result.messageId });
          ctx.logger.log({
            path,
            status: 201,
            channelId,
            messageId: result.messageId,
          });
        } catch (error) {
          const failure =
            error instanceof WebhookError
              ? error
              : new WebhookError("internal_error");
          if (!res.headersSent)
            reply(req, res, failure.status, { error: failure.code });
          ctx.logger.log({ path, status: failure.status, error: failure.code });
        }
      };
    ctx.http.post(path, handler());
    ctx.http.post(
      path + "/*",
      handler("/plugins/" + ctx.pluginId + path + "/"),
    );
  }
}
