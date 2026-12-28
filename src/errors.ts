// Only these fixed codes cross the HTTP boundary. Never expose SDK exceptions,
// authorization headers, destination names or message contents.
export const statusByCode = {
  invalid_json: 400,
  invalid_payload: 400,
  invalid_channel_id: 400,
  invalid_content: 400,
  invalid_format: 400,
  invalid_html: 400,
  invalid_author_name: 400,
  invalid_avatar_url: 400,
  invalid_attachments: 400,
  invalid_filename: 400,
  unauthorized: 401,
  destination_forbidden: 403,
  uploads_disabled: 403,
  attachment_busy: 409,
  attachment_unavailable: 410,
  request_too_large: 413,
  content_too_long: 413,
  too_many_attachments: 413,
  attachment_too_large: 413,
  unsupported_media_type: 415,
  internal_error: 500,
  not_configured: 503,
  settings_changed: 503,
  temporary_storage_full: 507,
} as const;

export class WebhookError extends Error {
  constructor(readonly code: keyof typeof statusByCode) {
    super(code);
  }
  get status() {
    return statusByCode[this.code];
  }
}
