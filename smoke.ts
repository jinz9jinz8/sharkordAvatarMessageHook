/**
 * Live PR smoke test. This sends four real messages to the configured channel.
 * Compare the printed IDs with the web and desktop clients. Check the BOT
 * badge, name and avatar on each post, including adjacent messages.
 */
export {};
const { WEBHOOK_URL, WEBHOOK_TOKEN, CHANNEL_ID, AVATAR_URL } = process.env;
const channelId = Number(CHANNEL_ID);
if (
  !WEBHOOK_URL?.startsWith("https://") ||
  !WEBHOOK_TOKEN ||
  !Number.isSafeInteger(channelId) ||
  channelId < 1 ||
  !AVATAR_URL?.startsWith("https://")
)
  throw Error("Set WEBHOOK_URL, WEBHOOK_TOKEN, CHANNEL_ID and AVATAR_URL");
// Omission exercises each plugin fallback. Alice should have the plugin
// avatar even though the preceding post used an external image.
for (const [label, overrides] of Object.entries({
  default: {},
  avatar: { authorAvatarUrl: AVATAR_URL },
  name: { authorName: "Alice" },
  both: { authorName: "Bob", authorAvatarUrl: AVATAR_URL },
})) {
  const result = await fetch(WEBHOOK_URL, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      authorization: "Bearer " + WEBHOOK_TOKEN,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      channelId,
      content: "Webhook test " + label + "\n日本語😀 <test>",
      ...overrides,
    }),
  });
  if (result.status !== 201) throw Error(label + " HTTP " + result.status);
  const { messageId } = (await result.json()) as { messageId: number };
  if (!Number.isSafeInteger(messageId)) throw Error("Missing messageId");
  console.log(label, messageId);
}
