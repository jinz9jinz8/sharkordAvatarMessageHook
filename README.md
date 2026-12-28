# Avatar Message Hook

English | [日本語](README.ja.md)

Sharkord WebHook Plugin w/ overriding avatar name and icon.
This plugin allows yout to post message and attachments to Sharkord Server from an external bot over HTTPS.
Each message can have its own display name and avatar.
Sharkord keeps the plugin as the author and shows its BOT badge.

## Prerequisites

Use a Sharkord server and clients that support per-message display names and avatars, such as [sharkordJa at 2586f40a](https://github.com/jinz9jinz8/sharkordJa/tree/2586f40a).

## License

[MIT](LICENSE). The archive includes the BSD-2-Clause notice for the bundled `entities` decoder in `LICENSE.entities`.

## Installation

1. Upload `avatar-message-hook-v<version>.tar.gz` through the server admin panel and enable the plugin. To build the archive from source, see [Development](#development).
2. Open **Token Generator**, click **Generate Token**, then **Copy** before leaving the tab. Store the token in your bot's secret manager. Paste it into **Settings → Webhook token** and save. Saving invalidates the previous token. You can also generate a token with `openssl rand -hex 32`.
3. Select **Allowed channels**, **Allowed categories**, or both. Each accepts multiple selections.
4. Serve both routes over HTTPS. If you use a reverse proxy, forward the path and `Authorization` header. Enable Sharkord's media proxy to keep viewers from contacting external avatar hosts directly.

A text channel is allowed if you select it **or** it belongs to a selected category. A match on both rules sends one message. An explicit grant follows a channel when it moves. A category grant covers **all text channels in that category, including private ones**. New channels and moves take effect immediately. Reload the plugin to refresh the category picker.

The **Token Generator** admin tab uses the browser’s Web Crypto API to generate 32 random bytes as 64 hexadecimal characters. It neither reads nor updates the saved token. If clipboard access is unavailable, copy the selected text manually.

Both routes require a token and at least one configured destination. Direct messages and voice channels are always excluded.

## Webhook API

### Authentication

Both endpoints use the same **Webhook token**. No Sharkord login or persistent connection is required. Choose one method per request.

| Method | Message URL | Upload URL | Header |
| --- | --- | --- | --- |
| Bearer (default) | `/plugins/avatar-message-hook/send` | `/plugins/avatar-message-hook/upload` | `Authorization: Bearer <token>` |
| URL (opt-in) | `/plugins/avatar-message-hook/send/<token>` | `/plugins/avatar-message-hook/upload/<token>` | Omit `Authorization` |

For senders that cannot set an authorization header, enable **Allow token in URL** in the plugin settings. Bearer authentication remains available. Use a URL-safe token such as the hex value suggested above. The token must occupy a single path segment without spaces, slashes, backslashes or control characters. Query parameters cannot authenticate a request. The request bodies, upload filename header and destination rules are the same for both methods.

> **Treat the entire URL as a secret.** The plugin logs only the route name, but Sharkord can log the full path in debug mode before the plugin runs. Disable HTTP debug logging and redact token paths in proxy access logs before using URL authentication. If a URL leaks, rotate **Webhook token**. Disabling URL authentication alone leaves the token valid for Bearer requests.

### Send a message

`POST /plugins/avatar-message-hook/send` accepts a UTF-8 JSON object with `Content-Type: application/json`. The entire body must fit in 64 KiB.

```json
{
  "channelId": 123,
  "content": "Hello!\nSecond line",
  "authorName": "Alice",
  "authorAvatarUrl": "https://example.org/alice.png"
}
```

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `channelId` | number | Yes | A positive safe integer identifying one allowed text channel. |
| `content` | string | Yes | Nonblank, including for posts with files. Input and rendered HTML must each fit in 10,000 UTF-16 code units. |
| `format` | string | No | `text` (default) or `html`. |
| `authorName` | string | No | 1–80 UTF-16 code units before trimming. No blank names, control characters or bidirectional controls. |
| `authorAvatarUrl` | string | No | HTTPS URL up to 2,048 UTF-16 code units. No credentials, whitespace, control characters or backslashes. |
| `files` | string[] | No | Distinct IDs returned by `/upload`, in display order. |

Omit unused fields. Unknown keys and explicit `null` values are rejected. Plain text is escaped, wrapped in a paragraph and rendered with line breaks. The plugin disables link previews.

With `format: "html"`, use balanced `<p>`, `<strong>`, `<br>` and links of the form `<a href="https://example.org">label</a>`. Use HTTP(S) URLs without credentials and double quotes around the URL. The parser also accepts `target="_blank"` after `href` and adds it when omitted. Escape special characters in text and write `&amp;` for ampersands in URLs.

Success returns HTTP 201 with `{"messageId":45678}`. Store the ID alongside the original post ID. **A timeout or HTTP 500 can occur after delivery.** Check the channel before retrying to avoid duplicate posts.

### Attach files

1. Send each nonempty file as raw bytes to `POST /plugins/avatar-message-hook/upload`. Set `Content-Type: application/octet-stream` and `X-File-Name: photo.jpg`. Use a filename of at most 255 UTF-8 bytes. Blank names, `.`, `..`, path separators, control characters and bidirectional controls are rejected.
2. HTTP 201 returns `fileId` and `expiresAt` (Unix milliseconds). Copy each ID into the JSON body of `/send`.

```json
{
  "channelId": 123,
  "format": "html",
  "content": "<p><strong>Alice</strong><br>Photo from today's walk</p>",
  "files": ["<fileId>"]
}
```

Each message allows up to 20 files totaling 64 MiB. Sharkord's upload policy, file count and individual file size limits also apply. The plugin reserves up to 512 MiB for temporary files, including their filename headers.

IDs expire **30 minutes after upload**. A failed send normally releases the IDs with their original deadlines. A successful send consumes them and Sharkord manages the stored copies. ID expiry is immediate. Cleanup runs at startup and every minute. After an interrupted send, the plugin discards files marked as in flight to prevent reuse. Check delivery before uploading replacements.

### Errors

Plugin errors return a fixed code such as `{"error":"invalid_author_name"}`. The host or proxy can return its own response, including HTTP 429. Respect `Retry-After` when present.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_json`, `invalid_payload` | Invalid UTF-8, JSON, object shape or field names. |
| 400 | `invalid_channel_id`, `invalid_content`, `invalid_format`, `invalid_html` | Invalid destination ID, empty text, unsupported format or markup. |
| 400 | `invalid_author_name`, `invalid_avatar_url` | Invalid display override. |
| 400 | `invalid_filename`, `invalid_attachments` | Invalid filename, empty upload, malformed ID list or duplicate ID. |
| 401 | `unauthorized` | Missing or invalid token, disabled URL authentication, or both methods used together. |
| 403 | `destination_forbidden`, `uploads_disabled` | Unavailable or unauthorized channel, or uploads are disabled. |
| 409 | `attachment_busy` | Another send is using this ID. |
| 410 | `attachment_unavailable` | Unknown, expired, consumed or unavailable ID. |
| 413 | `request_too_large`, `content_too_long` | Request byte limit or message length exceeded. |
| 413 | `too_many_attachments`, `attachment_too_large` | File count, individual size or total size exceeded. |
| 415 | `unsupported_media_type` | Use JSON for messages and raw bytes for uploads. |
| 500 | `internal_error` | Unexpected failure. Delivery may have occurred. |
| 503 | `not_configured`, `settings_changed` | Missing settings, all selected categories deleted without a direct grant, or authorization changed during the request. |
| 507 | `temporary_storage_full` | Temporary storage quota exhausted. |

## Development

Build from the project root with Bun 1.5.0 and GNU tar installed as `tar`.

```sh
bun install --frozen-lockfile
bun run package
```

The build reads the version from `manifest.json` and writes the archive to `dist/avatar-message-hook-v<version>.tar.gz`. The build bundles the HTML entity decoder. Installing the plugin requires no additional packages.

The build and `bun test` work without the SDK submodule. Tests use a loopback HTTP server and a mock SDK.

For type checking and editor support, run these commands after cloning the repository or updating its SDK revision.

```sh
bun run setup:sdk
bun run check
```

`setup:sdk` checks out the pinned commit of [Sharkord](https://github.com/Sharkord/sharkord) in `sharkord-sdk/` and installs the SDK and server workspace dependencies. [tsconfig.json](tsconfig.json) uses their types.

To try the display combinations with [smoke.ts](smoke.ts), set `WEBHOOK_URL` (the full HTTPS send URL without a token in the path), `WEBHOOK_TOKEN`, `CHANNEL_ID` and `AVATAR_URL` (an HTTPS image). **Running `bun smoke.ts` sends four real messages to the selected channel.**

## Appendix: Usage of the Sharkord SDK from this plugin

### Set a display name and avatar for one message

When Sharkord enables the plugin, it passes a `PluginContext` to `onLoad(ctx)` in [index.ts](src/index.ts). The example below uses `ctx.messages.send` to post one message. It assumes `channelId` identifies a channel the plugin has permission to post to.

```ts
const options = {
  previews: false,
  authorName: "Alice",
  authorAvatarUrl: "https://example.org/alice.png",
};
const { messageId } = await ctx.messages.send(channelId, "<p>Hello!</p>", options);
```

You can omit either `authorName` or `authorAvatarUrl` independently. Each omitted field falls back to the plugin's own value. Remove `authorAvatarUrl` from the example to keep the name Alice and use the plugin avatar.

| `authorName` | `authorAvatarUrl` | Display name | Avatar |
| --- | --- | --- | --- |
| Omitted | Omitted | Plugin name | Plugin avatar |
| Alice | Omitted | Alice | Plugin avatar |
| Omitted | Image URL | Plugin name | Supplied image |
| Alice | Image URL | Alice | Supplied image |

The overrides apply to one message. You do not need a user account for each author. The `previews: false` option disables link previews in the message.

### Trace a webhook request to the SDK call

1. In [webhook.ts](src/webhook.ts), `registerWebhooks` registers `/send` with `ctx.http.post`. After authentication, `sendMessage` handles the request.
2. In [message.ts](src/message.ts), `displayOptions` builds fresh options for each message and adds only the display name and avatar URL that passed validation. The local `DisplayOptions` type declares the two fields introduced in [sharkordJa PR #2](https://github.com/jinz9jinz8/sharkordJa/pull/2).
3. In [settings.ts](src/settings.ts), `authorizeDestination` fetches the channel with `ctx.channels.get` and checks whether the plugin may post to that channel or its category.
4. For attachments, `withFiles` in [uploads.ts](src/uploads.ts) converts the plugin's temporary IDs into an array of `{ name, data }` objects. After reading the files, `sendMessage` checks the destination again and includes the array in the `files` option.
5. `sendMessage` calls `ctx.messages.send`. On success, the plugin returns the SDK's `messageId` to the webhook sender in an HTTP 201 response.
