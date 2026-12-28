import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, readdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginContext } from "@sharkord/plugin-sdk";
import { openStore } from "./storage";

let dataPath: string;
let cleanup: () => Promise<void>;
let host: PluginContext;
beforeEach(async () => {
  dataPath = await mkdtemp(join(tmpdir(), "attachment-store-"));
  host = {
    dataPath,
    logger: { error: () => {} },
    tasks: {
      register: ({ executes }: { executes: () => Promise<void> }) => {
        cleanup = executes;
      },
    },
  } as unknown as PluginContext;
});
afterEach(async () => {
  await rm(dataPath, { recursive: true, force: true });
});
async function* body() {
  yield Buffer.from("abc");
}
const checkToken = () => {};

test("a failed unlink cannot revive a consumed ID after reload", async () => {
  const store = await openStore(host, {
    remove: async () => {
      throw new Error("busy");
    },
  });
  const consumed = await store.save("a", body(), checkToken);
  const waiting = await store.save("b", body(), checkToken);
  expect(await store.claim([consumed.fileId], async () => 42)).toBe(42);
  expect(await readdir(join(dataPath, "pending-uploads"))).toContain(
    consumed.fileId + ".sending",
  );
  const reloaded = await openStore(host);
  await expect(
    reloaded.claim([consumed.fileId], async () => 42),
  ).rejects.toMatchObject({ status: 410 });
  expect(
    await reloaded.claim([waiting.fileId], async (_, expiry) => expiry),
  ).toBe(waiting.expiresAt);
  expect(await readdir(join(dataPath, "pending-uploads"))).toEqual([]);
});

test("a failed upload keeps its reservation until cleanup succeeds", async () => {
  let locked = true;
  const store = await openStore(host, {
    maxBytes: 5,
    remove: async (path) => {
      if (locked) throw new Error("busy");
      await unlink(path);
    },
  });
  // The stored name and newline occupy two bytes in addition to the three payload bytes.
  await expect(
    store.save("a", body(), () => {
      throw Error("revoked");
    }),
  ).rejects.toThrow("revoked");
  await expect(store.save("a", body(), checkToken)).rejects.toMatchObject({
    status: 507,
  });
  locked = false;
  await cleanup();
  const { fileId } = await store.save("a", body(), checkToken);
  await expect(store.save("b", body(), checkToken)).rejects.toMatchObject({
    status: 507,
  });
  await store.claim([fileId], async () => 42);
  await expect(store.save("ab", body(), checkToken)).rejects.toMatchObject({
    status: 507,
  });
  expect(await readdir(join(dataPath, "pending-uploads"))).toEqual([]);
});

test("failed delivery restores every reserved file without resetting expiry", async () => {
  const store = await openStore(host);
  const a = await store.save("a", body(), checkToken);
  const b = await store.save("b", body(), checkToken);
  const ids = [a.fileId, b.fileId];
  await expect(
    store.claim(ids, async () => {
      throw new Error("rejected");
    }),
  ).rejects.toThrow("rejected");
  const reloaded = await openStore(host);
  expect(await reloaded.claim(ids, async (_, deadline) => deadline)).toBe(
    Math.min(a.expiresAt, b.expiresAt),
  );
});
