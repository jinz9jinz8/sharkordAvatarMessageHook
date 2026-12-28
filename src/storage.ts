import type { PluginContext } from "@sharkord/plugin-sdk";
import { mkdir, open, readdir, rename, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { WebhookError } from "./errors";
import {
  CLEANUP_INTERVAL_MS,
  MAX_STORAGE_BYTES,
  UPLOAD_TTL_MS,
} from "./limits";

type Entry = {
  id: string;
  path: string;
  bytes: number;
  expiresAt: number;
  busy: boolean;
};

/**
 * One plugin instance owns this directory. Only <id>.<deadline> is reusable.
 * A .part file was never published. A .sending file may already have been
 * delivered, so recovery must never expose it as an available upload.
 */
export async function openStore(
  ctx: PluginContext,
  { maxBytes = MAX_STORAGE_BYTES, remove = unlink } = {},
) {
  const dir = join(ctx.dataPath, "pending-uploads");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const entries = new Map<string, Entry>();
  const garbage = new Map<string, number>();
  let used = 0;

  // Count both published files and unfinished writes. Release a reservation
  // only after deletion, including when cleanup has to retry a failed unlink.
  function reserve(bytes: number) {
    if (used + bytes > maxBytes)
      throw new WebhookError("temporary_storage_full");
    used += bytes;
  }
  async function discard(path: string, bytes: number) {
    try {
      await remove(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        garbage.set(path, bytes);
        ctx.logger.error("Temporary file cleanup failed");
        return;
      }
    }
    garbage.delete(path);
    used -= bytes;
  }

  for (const file of await readdir(dir)) {
    const match = /^([0-9a-f-]{36})\.(\d+|part|sending)$/.exec(file);
    if (!match) continue;
    const id = match[1]!;
    const path = join(dir, file);
    const bytes = (await stat(path)).size;
    used += bytes;
    const expiresAt = Number(match[2]);
    if (Number.isSafeInteger(expiresAt))
      entries.set(id, { id, path, bytes, expiresAt, busy: false });
    else garbage.set(path, bytes);
  }

  async function cleanup() {
    for (const [path, bytes] of garbage) await discard(path, bytes);
    for (const [id, entry] of entries) {
      if (!entry.busy && entry.expiresAt <= Date.now()) {
        entries.delete(id);
        await discard(entry.path, entry.bytes);
      }
    }
  }
  await cleanup();
  ctx.tasks.register({
    name: "expire-uploads",
    intervalMs: CLEANUP_INTERVAL_MS,
    executes: cleanup,
  });

  async function save(
    name: string,
    body: AsyncIterable<Buffer>,
    checkToken: () => void,
  ) {
    const id = crypto.randomUUID();
    const path = join(dir, id + ".part");
    const handle = await open(path, "wx", 0o600);
    let bytes = 0;
    // The original filename is metadata, never part of the path.
    async function write(chunk: Buffer) {
      reserve(chunk.length);
      bytes += chunk.length;
      await handle.writeFile(chunk);
    }
    try {
      const header = Buffer.from(name + "\n");
      try {
        await write(header);
        for await (const chunk of body) await write(chunk);
        if (bytes === header.length)
          throw new WebhookError("invalid_attachments");
      } finally {
        await handle.close();
      }
      checkToken();
      const expiresAt = Date.now() + UPLOAD_TTL_MS;
      const ready = join(dir, id + "." + expiresAt);
      await rename(path, ready);
      entries.set(id, { id, path: ready, bytes, expiresAt, busy: false });
      return { fileId: id, expiresAt };
    } catch (error) {
      await discard(path, bytes);
      throw error;
    }
  }

  /** Reserve the full batch before any await. Rename each file before handing
   * it to the SDK. A rejected send restores the original absolute deadlines.
   * A crash mid-send leaves only .sending files, never reusable IDs.
   */
  async function claim<T>(
    ids: string[],
    send: (paths: string[], expiresAt: number) => Promise<T>,
  ) {
    const batch = ids.map((id) => {
      const entry = entries.get(id);
      if (!entry || entry.expiresAt <= Date.now())
        throw new WebhookError("attachment_unavailable");
      if (entry.busy) throw new WebhookError("attachment_busy");
      return entry;
    });
    for (const entry of batch) entry.busy = true;
    const claimed = new Map<Entry, string>();
    let result: T;
    try {
      for (const entry of batch) {
        const path = join(dir, entry.id + ".sending");
        await rename(entry.path, path);
        claimed.set(entry, path);
      }
      result = await send(
        [...claimed.values()],
        Math.min(...batch.map((e) => e.expiresAt)),
      );
    } catch (error) {
      for (const [entry, path] of claimed) {
        try {
          await rename(path, entry.path);
        } catch {
          // Fail closed when rollback is impossible. Never return a stale ID.
          entries.delete(entry.id);
          await discard(path, entry.bytes);
          ctx.logger.error("Could not restore temporary attachment");
        }
      }
      for (const entry of batch) entry.busy = false;
      throw error;
    }
    // Once the SDK accepts the message, a cleanup failure must never roll
    // these files back to the ready state. Invalidate all IDs before I/O.
    for (const entry of batch) entries.delete(entry.id);
    for (const [entry, path] of claimed) await discard(path, entry.bytes);
    return result;
  }
  return { save, claim };
}
