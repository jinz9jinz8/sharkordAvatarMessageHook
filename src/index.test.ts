import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RequestListener } from "node:http";
import {
  test,
  expect,
  beforeEach,
  afterAll,
  mock,
  setSystemTime,
} from "bun:test";
import { createServer, request } from "node:http";
import type { PluginContext } from "@sharkord/plugin-sdk";
import { onLoad } from "./index";
import { statusByCode } from "./errors";

const config = {
  allowTokenInUrl: false,
  channelIds: [] as number[],
  categoryIds: ["12"],
  webhookToken: "test-token",
};
const send = mock(async (..._args: unknown[]) => ({ messageId: 42 }));
const log = mock((entry: unknown) => {});
let channel:
  { categoryId: number | null; type: string; isDm: boolean } | undefined;
const get = mock(async () => channel);
const dataPath = await mkdtemp(join(tmpdir(), "avatar-test-"));
// Use a real loopback HTTP server for request parsing. The host APIs below
// are test doubles, so rendering and persistence still need a live check.
const routes = new Map<string, RequestListener>();
// Match exact paths before trailing wildcards. As in Sharkord, the handler
// receives the full original URL, including the plugin mount and query.
const pluginId = "avatar-message-hook";
const mount = "/plugins/" + pluginId;
const server = createServer((req, res) => {
  const path = new URL(req.url!, "http://localhost").pathname.slice(
    mount.length,
  );
  const handler =
    routes.get(path) ?? routes.get("/" + path.split("/")[1] + "/*");
  if (!handler) {
    res.writeHead(404).end();
    return;
  }
  handler(req, res);
});
let cleanup: () => Promise<void>;

const host = {
  pluginId,
  dataPath,
  tasks: {
    register: (task: { executes: () => Promise<void> }) => {
      cleanup = task.executes;
    },
  },
  settings: {
    register: async (
      definitions: { key: string; multiple?: boolean; defaultValue: unknown }[],
    ) => {
      expect(
        definitions.find((d) => d.key === "allowTokenInUrl"),
      ).toMatchObject({
        type: "boolean",
        defaultValue: false,
        public: false,
      });
      for (const key of ["channelIds", "categoryIds"])
        expect(definitions.find((d) => d.key === key)).toMatchObject({
          multiple: true,
          defaultValue: [],
        });
      return { get: (key: keyof typeof config) => config[key] };
    },
  },
  logger: { log },
  server: {
    getSettings: async () => ({
      storageUploadEnabled: true,
      storageMaxFilesPerMessage: 2,
      storageUploadMaxFileSize: 4,
    }),
  },
  categories: {
    list: async () => [
      { id: 12, name: "X" },
      { id: 13, name: "Other" },
    ],
  },
  channels: { get },
  messages: { send },
  http: {
    post: (path: string, handler: RequestListener) => {
      routes.set(path, handler);
    },
  },
} as unknown as PluginContext;
await onLoad(host);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string") throw Error();
const base = "http://127.0.0.1:" + address.port + mount;
const url = base + "/send";
afterAll(async () => {
  await rm(dataPath, { recursive: true, force: true });
  server.close();
});
beforeEach(() => {
  config.allowTokenInUrl = false;
  config.channelIds = [];
  config.categoryIds = ["12"];
  config.webhookToken = "test-token";
  channel = { categoryId: 12, type: "TEXT", isDm: false };
  send.mockClear();
  log.mockClear();
  get.mockClear();
});
const valid = { channelId: 7, content: "秘密" };
const auth = "Bearer test-token";
async function post(
  data: unknown,
  authorization = auth,
  type = "application/json",
) {
  const res = await fetch(url, {
    method: "POST",
    body: typeof data === "string" ? data : JSON.stringify(data),
    headers: {
      ...(authorization ? { authorization } : {}),
      "content-type": type,
    },
  });
  const body = await res.json();
  if (res.status === 201) expect(body).toEqual({ messageId: 42 });
  else {
    const { error } = body as { error: keyof typeof statusByCode };
    expect(body).toEqual({ error });
    expect(res.status).toBe(statusByCode[error]);
  }
  return res.status;
}
// Check the exact SDK options, including absent fields. Reusing an options
// object between sends could accidentally carry a previous author's avatar.
test("independent overrides and escaped multiline text", async () => {
  for (const options of [
    {},
    { authorName: "Alice" },
    { authorAvatarUrl: "https://example.org/a" },
    { authorName: "Bob", authorAvatarUrl: "https://example.org/b" },
  ]) {
    expect(
      await post({ ...valid, ...options, content: "日本語😀\r\n<b>&" }),
    ).toBe(201);
    expect(send).toHaveBeenLastCalledWith(
      7,
      "<p>日本語😀<br>&lt;b&gt;&amp;</p>",
      { previews: false, ...options },
    );
  }
});
test("configuration, authentication and rotation", async () => {
  for (const token of ["", "Basic test-token", "Bearer wrong"])
    expect(await post(valid, token)).toBe(401);
  config.webhookToken = "new";
  expect(await post(valid)).toBe(401);
  config.webhookToken = "";
  expect(await post(valid)).toBe(503);
  config.categoryIds = [];
  config.webhookToken = "test-token";
  expect(await post(valid)).toBe(503);
  expect(send).not.toHaveBeenCalled();
});
test("same token accepts multiple channels and follows category changes", async () => {
  for (const channelId of [7, 8]) {
    expect(await post({ ...valid, channelId })).toBe(201);
    expect(send).toHaveBeenLastCalledWith(channelId, "<p>秘密</p>", {
      previews: false,
    });
  }
  channel = { categoryId: 13, type: "TEXT", isDm: false };
  expect(await post(valid)).toBe(403);
  expect(send).toHaveBeenCalledTimes(2);
  config.categoryIds = ["13"];
  expect(await post(valid)).toBe(201);
});
test("deleted category and settings change during lookup", async () => {
  config.categoryIds = ["99"];
  expect(await post(valid)).toBe(503);
  config.categoryIds = ["12"];
  get.mockImplementationOnce(async () => {
    config.categoryIds = ["13"];
    return channel;
  });
  expect(await post(valid)).toBe(503);
  expect(send).not.toHaveBeenCalled();
});
test("channel only, including uncategorized text", async () => {
  config.channelIds = [7];
  config.categoryIds = [];
  channel = { categoryId: null, type: "TEXT", isDm: false };
  expect(await post(valid)).toBe(201);
  expect(await post({ ...valid, channelId: 8 })).toBe(403);
  expect(send).toHaveBeenCalledTimes(1);
});
test("channel OR category, without duplicate sends", async () => {
  config.channelIds = [7];
  expect(await post(valid)).toBe(201);
  expect(await post({ ...valid, channelId: 8 })).toBe(201);
  channel = { categoryId: 13, type: "TEXT", isDm: false };
  expect(await post(valid)).toBe(201);
  expect(await post({ ...valid, channelId: 8 })).toBe(403);
  config.categoryIds = ["99"];
  expect(await post(valid)).toBe(201);
  expect(send).toHaveBeenCalledTimes(4);
});
test("direct permission never bypasses channel type or revocation", async () => {
  config.channelIds = [7];
  config.categoryIds = [];
  for (channel of [
    undefined,
    { categoryId: 12, type: "VOICE", isDm: false },
    { categoryId: null, type: "TEXT", isDm: true },
  ])
    expect(await post(valid)).toBe(403);
  get.mockImplementationOnce(async () => {
    config.channelIds = [];
    return { categoryId: 12, type: "TEXT", isDm: false };
  });
  expect(await post(valid)).toBe(503);
  expect(send).not.toHaveBeenCalled();
});
test("restricted destination", async () => {
  for (channel of [
    undefined,
    { categoryId: 12, type: "TEXT", isDm: true },
    { categoryId: 12, type: "VOICE", isDm: false },
    { categoryId: null, type: "TEXT", isDm: false },
    { categoryId: 13, type: "TEXT", isDm: false },
  ])
    expect(await post(valid)).toBe(403);
  expect(send).not.toHaveBeenCalled();
});
test("reject malformed input", async () => {
  expect(await post(valid, auth, "text/plain")).toBe(415);
  for (const input of [
    "{",
    null,
    [],
    { channelId: 7 },
    { content: "a" },
    ...[
      { channelId: 0 },
      { channelId: 1.2 },
      { channelId: 2 ** 53 },
      { content: "  " },
      { content: null },
      { previews: true },
      ...[null, " ", "a\n", "a\u202e", "a".repeat(81)].map((authorName) => ({
        authorName,
      })),
      ...[
        null,
        "https://",
        "http://x",
        "https://a:b@x",
        "https://x/" + "a".repeat(2039),
      ].map((authorAvatarUrl) => ({ authorAvatarUrl })),
    ].map((extra) => ({ ...valid, ...extra })),
  ])
    expect(await post(input)).toBe(400);
  expect(send).not.toHaveBeenCalled();
});
test("length boundaries", async () => {
  for (const content of ["x".repeat(10001), "x".repeat(9994), "&".repeat(2000)])
    expect(await post({ ...valid, content })).toBe(413);
  expect(await post(" ".repeat(65537))).toBe(413);
  expect(send).not.toHaveBeenCalled();
  expect(
    await post({
      ...valid,
      content: "x".repeat(9993),
      authorName: "😀".repeat(40),
      authorAvatarUrl: "https://x/" + "a".repeat(2038),
    }),
  ).toBe(201);
  expect(
    await post(JSON.stringify({ ...valid, content: "a" }).padEnd(65536)),
  ).toBe(201);
});
test("chunked request without content length", async () => {
  const status = await new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers: {
          authorization: auth,
          "content-type": "application/json",
          "transfer-encoding": "chunked",
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.write(" ".repeat(32768));
    req.end(" ".repeat(32769));
  });
  expect(status).toBe(413);
  expect(send).not.toHaveBeenCalled();
});
test("redacts failures", async () => {
  send.mockRejectedValueOnce(Error("秘密 test-token"));
  expect(await post(valid)).toBe(500);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/秘密|test-token/);
});

const rich =
  '<p>🟩🟩</p><p><strong>引用元</strong> · <a href="https://x.com/user?a=1&amp;b=2" target="_blank">@user</a><br>翻訳 &lt;test&gt;</p>';
test("HTML formatting is opt-in", async () => {
  expect(await post({ ...valid, content: rich, format: "html" })).toBe(201);
  expect(send).toHaveBeenLastCalledWith(7, rich, { previews: false });
  expect(await post({ ...valid, content: "<strong>X</strong>" })).toBe(201);
  expect(send).toHaveBeenLastCalledWith(
    7,
    "<p>&lt;strong&gt;X&lt;/strong&gt;</p>",
    { previews: false },
  );
});
test("reject unrecognized markup and unsafe links", async () => {
  for (const content of [
    "<p><br></p>",
    '<img src="x">',
    '<p onclick="x">X</p>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="&#104;ttps://x">x</a>',
    "<strong>X</p>",
    "<script>x</script>",
  ])
    expect(await post({ ...valid, format: "html", content })).toBe(400);
  expect(await post({ ...valid, format: null })).toBe(400);
  expect(send).not.toHaveBeenCalled();
});
async function upload(body: string, name = "sample.bin", authorization = auth) {
  return fetch(base + "/upload", {
    method: "POST",
    headers: {
      authorization,
      "x-file-name": name,
      "content-type": "application/octet-stream",
    },
    body,
  });
}
async function stage(body = "test", name = "sample.bin") {
  const res = await upload(body, name);
  expect(res.status).toBe(201);
  return (await res.json()) as { fileId: string; expiresAt: number };
}

test("upload first, then send HTML with IDs in caller order", async () => {
  const a = await stage("a\0bc", "a.bin"),
    b = await stage("xyz", "b.bin");
  expect(
    await post({
      ...valid,
      content: rich,
      format: "html",
      files: [b.fileId, a.fileId],
    }),
  ).toBe(201);
  expect(send).toHaveBeenCalledWith(7, rich, {
    previews: false,
    files: [
      { name: "b.bin", data: Buffer.from("xyz") },
      { name: "a.bin", data: Buffer.from("a\0bc") },
    ],
  });
});

test("reject invalid uploads and unsupported transport", async () => {
  for (const [response, status, code] of [
    [await upload(""), 400, "invalid_attachments"],
    [await upload("a", ".."), 400, "invalid_filename"],
    [await upload("abcde"), 413, "request_too_large"],
    [await upload("a", "file", "Bearer wrong"), 401, "unauthorized"],
  ] as const) {
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: code });
  }
  expect(await post(valid, auth, "multipart/form-data")).toBe(415);
  expect(await post({ ...valid, files: ["a", "b", "c"] })).toBe(413);
  expect(await readdir(join(dataPath, "pending-uploads"))).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

test("forbidden destinations are rejected before looking up IDs", async () => {
  channel = { type: "TEXT", isDm: false, categoryId: 99 };
  expect(await post({ ...valid, files: ["unknown"] })).toBe(403);
  expect(send).not.toHaveBeenCalled();
});

test("a move during file I/O prevents sending and releases the ID", async () => {
  const { fileId } = await stage();
  const input = { ...valid, files: [fileId] };
  get
    .mockResolvedValueOnce(channel)
    .mockResolvedValueOnce({ type: "TEXT", isDm: false, categoryId: 99 });
  expect(await post(input)).toBe(403);
  expect(send).not.toHaveBeenCalled();
  expect(await post(input)).toBe(201);
});

test("empty HTML references and invalid overrides return stable error codes", async () => {
  for (const [extra, code] of [
    [
      { format: "html", content: "<p>&nbsp;&#x20;&#9;&ThinSpace;</p>" },
      "invalid_content",
    ],
    [{ authorName: "  " }, "invalid_author_name"],
    [{ authorAvatarUrl: "http://example.org" }, "invalid_avatar_url"],
    [{ content: "x".repeat(10001) }, "content_too_long"],
  ] as const) {
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: auth, "content-type": "application/json" },
      body: JSON.stringify({ ...valid, ...extra }),
    });
    expect(response.status).toBe(code === "content_too_long" ? 413 : 400);
    expect(await response.json()).toEqual({ error: code });
  }
  expect(send).not.toHaveBeenCalled();
  expect(
    await post({ ...valid, content: "<p>&amp;nbsp;</p>", format: "html" }),
  ).toBe(201);
});
// Advance the clock without running the sweep to test expiry independently of deletion.
test("30 minute lifetime, including the exact boundary and cleanup", async () => {
  const start = Date.now();
  setSystemTime(start);
  try {
    const a = await stage(),
      b = await stage();
    expect(a.expiresAt).toBe(start + 1800000);
    setSystemTime(start + 1799999);
    expect(await post({ ...valid, files: [a.fileId] })).toBe(201);
    expect(send).toHaveBeenLastCalledWith(7, "<p>秘密</p>", {
      previews: false,
      files: [{ name: "sample.bin", data: Buffer.from("test") }],
    });
    expect(await post({ ...valid, files: [a.fileId] })).toBe(410);
    setSystemTime(start + 1800000);
    expect(await post({ ...valid, files: [b.fileId] })).toBe(410);
    expect(send).toHaveBeenCalledTimes(1);
    await cleanup();
    expect(await readdir(join(dataPath, "pending-uploads"))).toEqual([]);
  } finally {
    setSystemTime();
  }
});
test("failed send releases the file without resetting expiry", async () => {
  const { fileId, expiresAt } = await stage();
  const data = { ...valid, files: [fileId] };
  expect(await post({ ...valid, files: [fileId, fileId] })).toBe(400);
  send.mockRejectedValueOnce(Error("failed"));
  expect(await post(data)).toBe(500);
  try {
    setSystemTime(expiresAt - 1);
    expect(await post(data)).toBe(201);
  } finally {
    setSystemTime();
  }
});
test("expires during channel lookup", async () => {
  const { fileId, expiresAt } = await stage();
  try {
    get.mockResolvedValueOnce(channel).mockImplementationOnce(async () => {
      setSystemTime(expiresAt);
      return channel;
    });
    expect(await post({ ...valid, files: [fileId] })).toBe(410);
    expect(send).not.toHaveBeenCalled();
    await cleanup();
  } finally {
    setSystemTime();
  }
});
test("parallel requests cannot share an upload", async () => {
  const { fileId } = await stage();
  const data = { ...valid, files: [fileId] };
  const statuses = await Promise.all([post(data), post(data)]);
  expect(statuses).toContain(201);
  expect(statuses.some((status) => status === 409 || status === 410)).toBe(
    true,
  );
  expect(send).toHaveBeenCalledTimes(1);
});

test("multiple grants include every selected channel and category", async () => {
  config.channelIds = [7, 8];
  config.categoryIds = ["99", "12", "13"];
  channel = { categoryId: 99, type: "TEXT", isDm: false };
  expect(await post({ ...valid, channelId: 9 })).toBe(403);
  channel = { categoryId: 14, type: "TEXT", isDm: false };
  for (const channelId of [7, 8])
    expect(await post({ ...valid, channelId })).toBe(201);
  expect(await post({ ...valid, channelId: 9 })).toBe(403);
  for (const categoryId of [12, 13]) {
    channel.categoryId = categoryId;
    expect(await post({ ...valid, channelId: 9 })).toBe(201);
  }
  expect(await post(valid)).toBe(201);
  expect(send).toHaveBeenCalledTimes(5);
});

async function pathRequest(path: string, authorization?: string) {
  const isUpload = path.startsWith("/upload");
  const res = await fetch(base + path, {
    method: "POST",
    headers: {
      ...(isUpload
        ? {
            "content-type": "application/octet-stream",
            "x-file-name": "url.bin",
          }
        : { "content-type": "application/json" }),
      ...(authorization ? { authorization } : {}),
    },
    body: isUpload ? "test" : JSON.stringify(valid),
  });
  const body = (await res.json()) as {
    error?: string;
    fileId?: string;
    messageId?: number;
  };
  if (res.status === 401) expect(body).toEqual({ error: "unauthorized" });
  return { status: res.status, body };
}

test("URL authentication requires opt-in for both endpoints and keeps Bearer available", async () => {
  expect([...routes.keys()].sort()).toEqual([
    "/send",
    "/send/*",
    "/upload",
    "/upload/*",
  ]);
  for (const path of ["/send/test-token", "/upload/test-token"])
    expect((await pathRequest(path)).status).toBe(401);
  expect(send).not.toHaveBeenCalled();
  expect(await readdir(join(dataPath, "pending-uploads"))).toEqual([]);
  config.allowTokenInUrl = true;
  const uploaded = await pathRequest("/upload/test-token");
  expect(uploaded.status).toBe(201);
  expect(await post({ ...valid, files: [uploaded.body.fileId] })).toBe(201);
  expect(await pathRequest("/send/test-token")).toEqual({
    status: 201,
    body: { messageId: 42 },
  });
  config.allowTokenInUrl = false;
  expect((await pathRequest("/send/test-token")).status).toBe(401);
  expect(await post(valid)).toBe(201);
  expect(JSON.stringify(log.mock.calls)).not.toContain("test-token");
});

test("URL credentials must occupy one segment without a second authentication method", async () => {
  config.allowTokenInUrl = true;
  for (const path of [
    "/send/wrong",
    "/send/test-token/extra",
    "/send/extra/test-token",
    "/send?token=test-token",
    "/upload/wrong",
    "/upload?token=test-token",
  ]) {
    expect((await pathRequest(path)).status).toBe(401);
  }
  for (const header of [auth, "Bearer wrong", "Basic test-token"]) {
    expect((await pathRequest("/send/test-token", header)).status).toBe(401);
  }
  expect((await pathRequest("/send/wrong", auth)).status).toBe(401);
  expect(send).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/test-token|wrong/);
});

test("URL tokens follow rotation, current destination permissions and in-flight revocation", async () => {
  config.allowTokenInUrl = true;
  config.webhookToken = "new+value=";
  expect((await pathRequest("/send/test-token")).status).toBe(401);
  const path = "/send/new%2Bvalue%3D";
  expect((await pathRequest(path)).status).toBe(201);
  channel = { categoryId: 99, type: "TEXT", isDm: false };
  expect((await pathRequest(path)).status).toBe(403);
  get.mockImplementationOnce(async () => {
    config.allowTokenInUrl = false;
    return { categoryId: 12, type: "TEXT", isDm: false };
  });
  expect(await pathRequest(path)).toEqual({
    status: 503,
    body: { error: "settings_changed" },
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(
    /test-token|new%2Bvalue|new\+value/,
  );
});
