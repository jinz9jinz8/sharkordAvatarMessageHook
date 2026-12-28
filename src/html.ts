import { decodeHTML } from "entities/decode";
import { WebhookError } from "./errors";

/**
 * Accept a limited subset of HTML for formatted webhook messages.
 * Callers must escape text and balance tags. Sharkord also sanitizes the result.
 */
export function formatted(input: string) {
  const stack: string[] = [];
  let output = "",
    visible = false;
  // The sticky flag requires a match at the current offset. Unknown tags cannot be skipped.
  const tokens =
    /[^<]+|<br\s*\/?>|<(\/?)(p|strong|a)>|<a href="([^"<>]+)"(?: target="_blank")?>/gy;
  let offset = 0;
  while (offset < input.length) {
    const match = tokens.exec(input);
    if (!match) throw new WebhookError("invalid_html");
    offset = tokens.lastIndex;
    const [token, close, tag, href] = match;
    if (!token.startsWith("<")) {
      output += token;
      // Judge visibility after decoding references, as Sharkord does.
      // Keep the original escaped token in the HTML sent to the SDK.
      if (!visible && decodeHTML(token).trim()) visible = true;
    } else if (token.startsWith("<br")) output += "<br>";
    else if (close) {
      if (stack.pop() !== tag) throw new WebhookError("invalid_html");
      output += token;
    } else if (href) {
      if (stack.includes("a") || /&(?!(?:amp|lt|gt|quot);)/.test(href))
        throw new WebhookError("invalid_html");
      // Validate the decoded URL and emit the original escaped attribute.
      const raw = decodeHTML(href);
      const url = URL.parse(raw);
      if (
        !url ||
        !/^https?:\/\//i.test(raw) ||
        url.username ||
        url.password ||
        /[\p{Cc}\\]/u.test(raw)
      )
        throw new WebhookError("invalid_html");
      stack.push("a");
      output += '<a href="' + href + '" target="_blank">';
    } else {
      if (
        !tag ||
        tag === "a" ||
        stack.includes(tag) ||
        (tag === "p" && stack.length)
      )
        throw new WebhookError("invalid_html");
      stack.push(tag);
      output += token;
    }
  }
  if (stack.length) throw new WebhookError("invalid_html");
  if (!visible) throw new WebhookError("invalid_content");
  return output;
}
