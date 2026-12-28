import type { PluginContext } from "@sharkord/plugin-sdk";
import type { IncomingMessage } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { WebhookError } from "./errors";
import {
  attachmentLimits,
  checkFilename,
  MAX_FILENAME_BYTES,
  MAX_MESSAGE_BYTES,
} from "./limits";
import type { Attachments } from "./message";
import { readBody, requireType } from "./payload";
import { openStore } from "./storage";

export type Uploads = Awaited<ReturnType<typeof createUploads>>;

/** Staging IDs belong to the webhook. Sharkord accepts the bytes of each
 * attachment in messages.send and manages its own copies after delivery.
 */
export async function createUploads(ctx: PluginContext) {
  const store = await openStore(ctx);
  async function upload(req: IncomingMessage, checkToken: () => void) {
    requireType(req, "application/octet-stream");
    const name = req.headers["x-file-name"];
    checkFilename(name);
    const limit = await attachmentLimits(ctx, 1);
    return store.save(name, readBody(req, limit), checkToken);
  }

  async function withFiles<T>(
    ids: string[],
    send: (files: Attachments, expiresAt: number) => Promise<T>,
  ) {
    if (!ids.length) return send([], Infinity);
    const limit = await attachmentLimits(ctx, ids.length);
    return store.claim(ids, async (paths, expiresAt) => {
      const files: Attachments = [];
      let remaining = MAX_MESSAGE_BYTES;
      for (const path of paths) {
        // A cached file may predate a smaller server limit. Bound reads
        // before allocation, allowing for one filename line per file.
        const allowed = Math.min(limit, remaining);
        if ((await stat(path)).size > allowed + MAX_FILENAME_BYTES + 1)
          throw new WebhookError("attachment_too_large");
        const bytes = await readFile(path);
        const split = bytes.indexOf(10);
        if (split < 1 || split === bytes.length - 1)
          throw new WebhookError("attachment_unavailable");
        const name = bytes.toString("utf8", 0, split);
        checkFilename(name);
        const data = bytes.subarray(split + 1);
        if (data.length > allowed)
          throw new WebhookError("attachment_too_large");
        remaining -= data.length;
        files.push({ name, data });
      }
      return send(files, expiresAt);
    });
  }
  return { upload, withFiles };
}
