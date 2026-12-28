import type { IncomingMessage } from "node:http";
import { WebhookError } from "./errors";
import { MAX_JSON_BYTES } from "./limits";

export function requireType(req: IncomingMessage, type: string) {
  const actual = req.headers["content-type"]
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (actual !== type) throw new WebhookError("unsupported_media_type");
}

/**
 * Bound the actual byte stream even when Content-Length is absent. Leaving
 * the socket open on an early return lets the route send an error response.
 */
export async function* readBody(
  req: IncomingMessage,
  limit: number,
): AsyncGenerator<Buffer> {
  if (Number(req.headers["content-length"]) > limit)
    throw new WebhookError("request_too_large");
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new WebhookError("request_too_large");
    yield chunk;
  }
}

export async function readJson(req: IncomingMessage): Promise<unknown> {
  requireType(req, "application/json");
  const chunks: Buffer[] = [];
  for await (const chunk of readBody(req, MAX_JSON_BYTES)) chunks.push(chunk);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks),
    );
    return JSON.parse(text);
  } catch {
    throw new WebhookError("invalid_json");
  }
}
