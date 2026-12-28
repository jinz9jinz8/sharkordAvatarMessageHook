import type { TPluginMessageSendOptions } from "@sharkord/plugin-sdk";
import { WebhookError } from "./errors";
import { formatted } from "./html";
import {
  MAX_AUTHOR_LENGTH,
  MAX_AVATAR_LENGTH,
  MAX_CONTENT_LENGTH,
} from "./limits";

// The pinned upstream SDK defines previews and files. Keep the two fields
// added by PR #2 local to this plugin. Only a host with override support can
// apply them to a message.
type DisplayOptions = Pick<TPluginMessageSendOptions, "previews"> & {
  authorName?: string;
  authorAvatarUrl?: string;
};
export type Attachments = NonNullable<TPluginMessageSendOptions["files"]>;

const fields = new Set([
  "files",
  "format",
  "channelId",
  "content",
  "authorName",
  "authorAvatarUrl",
]);

function render(content: unknown, format: unknown) {
  if (typeof content !== "string" || !content.trim())
    throw new WebhookError("invalid_content");
  if (content.length > MAX_CONTENT_LENGTH)
    throw new WebhookError("content_too_long");
  if (format !== "text" && format !== "html")
    throw new WebhookError("invalid_format");
  // Markup is opt-in. Escaping user text can expand it beyond the input limit.
  const html =
    format === "html"
      ? formatted(content)
      : "<p>" + Bun.escapeHTML(content).replace(/\r\n?|\n/g, "<br>") + "</p>";
  if (html.length > MAX_CONTENT_LENGTH)
    throw new WebhookError("content_too_long");
  return html;
}

/**
 * PR #2 adds independent per-message display overrides. Start fresh on each
 * call and omit missing fields so the client falls back to the plugin name
 * and avatar independently. The plugin remains the author and keeps its badge.
 */
function displayOptions(name: unknown, avatar: unknown): DisplayOptions {
  const options: DisplayOptions = { previews: false };
  if (name !== undefined) {
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > MAX_AUTHOR_LENGTH ||
      /[\p{Cc}\p{Bidi_Control}]/u.test(name)
    )
      throw new WebhookError("invalid_author_name");
    options.authorName = name.trim();
  }
  if (avatar !== undefined) {
    if (
      typeof avatar !== "string" ||
      avatar.length > MAX_AVATAR_LENGTH ||
      !/^https:\/\//i.test(avatar) ||
      /[\s\\\p{Cc}]/u.test(avatar)
    )
      throw new WebhookError("invalid_avatar_url");
    const url = URL.parse(avatar);
    if (!url || url.username || url.password)
      throw new WebhookError("invalid_avatar_url");
    // Sharkord handles the media proxy. No local download or attachment is needed.
    options.authorAvatarUrl = avatar;
  }
  return options;
}

export function parseMessage(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !fields.has(k))
  )
    throw new WebhookError("invalid_payload");
  const {
    channelId,
    content,
    format = "text",
    authorName,
    authorAvatarUrl,
    files = [],
  } = value as Record<string, unknown>;
  if (
    typeof channelId !== "number" ||
    !Number.isSafeInteger(channelId) ||
    channelId < 1
  )
    throw new WebhookError("invalid_channel_id");
  if (
    !Array.isArray(files) ||
    !files.every(
      (id): id is string => typeof id === "string" && id.length > 0,
    ) ||
    new Set(files).size !== files.length
  )
    throw new WebhookError("invalid_attachments");
  return {
    channelId,
    html: render(content, format),
    options: displayOptions(authorName, authorAvatarUrl),
    ids: files,
  };
}
