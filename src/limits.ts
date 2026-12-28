import type { PluginContext } from "@sharkord/plugin-sdk";
import { WebhookError } from "./errors";

const MiB = 1024 * 1024;

// Display fields use UTF-16 code units. HTTP and storage limits use bytes.
// Only the temporary storage quota includes the stored filename header.
export const MAX_CONTENT_LENGTH = 10_000;
export const MAX_AUTHOR_LENGTH = 80;
export const MAX_AVATAR_LENGTH = 2_048;
export const MAX_JSON_BYTES = 64 * 1024;
export const MAX_ATTACHMENTS = 20;
export const MAX_MESSAGE_BYTES = 64 * MiB;
export const MAX_FILENAME_BYTES = 255;
export const MAX_STORAGE_BYTES = 512 * MiB;
export const UPLOAD_TTL_MS = 30 * 60 * 1000;
export const CLEANUP_INTERVAL_MS = 60_000;

/** Re-read the host policy at upload and send time, including after a restart. */
export async function attachmentLimits(ctx: PluginContext, count: number) {
  const settings = await ctx.server.getSettings();
  if (!settings.storageUploadEnabled || settings.storageMaxFilesPerMessage < 1)
    throw new WebhookError("uploads_disabled");
  if (count > Math.min(MAX_ATTACHMENTS, settings.storageMaxFilesPerMessage))
    throw new WebhookError("too_many_attachments");
  return Math.min(settings.storageUploadMaxFileSize, MAX_MESSAGE_BYTES);
}

// The original filename occupies a single UTF-8 line. Never use it as a path.
export function checkFilename(name: unknown): asserts name is string {
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name === "." ||
    name === ".." ||
    /[\/\\\p{Cc}\p{Bidi_Control}]/u.test(name) ||
    Buffer.byteLength(name) > MAX_FILENAME_BYTES
  )
    throw new WebhookError("invalid_filename");
}
