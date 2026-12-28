/**
 * Server plugin for https://github.com/jinz9jinz8/sharkordJa/pull/2.
 * See message.ts for the author fields and webhook.ts for ctx.messages.send.
 * Other plugins can use the same SDK options without the HTTP or upload code.
 */
import type { PluginContext } from "@sharkord/plugin-sdk";
import { registerSettings } from "./settings";
import { createUploads } from "./uploads";
import { registerWebhooks } from "./webhook";

/** Sharkord calls this named export when it enables the server plugin. */
export async function onLoad(ctx: PluginContext) {
  const settings = await registerSettings(ctx);
  const uploads = await createUploads(ctx);
  registerWebhooks(ctx, settings, uploads);
}
