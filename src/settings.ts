import type { PluginContext } from "@sharkord/plugin-sdk";
import { WebhookError } from "./errors";

export type Settings = Awaited<ReturnType<typeof registerSettings>>;

export async function registerSettings(ctx: PluginContext) {
  // SDK v3 provides a channel picker. Category choices are an enum captured
  // at load time, so the UI needs a reload after a category is added.
  const categories = await ctx.categories.list();
  return ctx.settings.register([
    {
      key: "webhookToken",
      name: "Webhook token",
      type: "secret",
      defaultValue: "",
      public: false,
    },
    {
      key: "allowTokenInUrl",
      name: "Allow token in URL",
      description:
        "Accept the webhook token in /send/<token> and /upload/<token>. Sharkord debug logs and proxy access logs may expose it. Prefer the Authorization header.",
      type: "boolean",
      defaultValue: false,
      public: false,
    },
    {
      key: "channelIds",
      name: "Allowed channels",
      description:
        "Allow these text channels even outside the selected categories.",
      type: "channel",
      multiple: true,
      noneLabel: "None",
      defaultValue: [],
      public: false,
    },
    {
      key: "categoryIds",
      name: "Allowed categories",
      description:
        "Allow every text channel in these categories, including private channels. Reload the plugin to refresh the choices.",
      type: "enum",
      multiple: true,
      noneLabel: "None",
      options: categories.map(({ id, name }) => ({
        value: String(id),
        label: name + " (ID " + id + ")",
      })),
      defaultValue: [],
      public: false,
    },
  ] as const);
}

/**
 * Check before resolving any attachments and again after asynchronous file I/O.
 * The channel picker returns numbers and the category enum returns strings.
 * A direct grant survives category moves but cannot authorize DMs or voice.
 */
export async function authorizeDestination(
  ctx: PluginContext,
  settings: Settings,
  id: number,
) {
  const direct = settings.get("channelIds").includes(id);
  const selected = new Set(settings.get("categoryIds"));
  if (!direct) {
    if (!selected.size) throw new WebhookError("destination_forbidden");
    // Distinguish an obsolete configuration from a forbidden destination.
    const current = await ctx.categories.list();
    const live = new Set(current.map((c) => String(c.id)));
    for (const grant of selected) if (!live.has(grant)) selected.delete(grant);
    if (!selected.size) throw new WebhookError("not_configured");
  }
  const channel = await ctx.channels.get(id);
  if (!channel || channel.isDm || channel.type !== "TEXT")
    throw new WebhookError("destination_forbidden");
  const category =
    channel.categoryId == null ? undefined : String(channel.categoryId);
  if (!direct && (!category || !selected.has(category)))
    throw new WebhookError("destination_forbidden");

  // The admin may have changed either list while the SDK lookup was pending.
  if (
    !settings.get("channelIds").includes(id) &&
    !(category && settings.get("categoryIds").includes(category))
  )
    throw new WebhookError("settings_changed");
}
