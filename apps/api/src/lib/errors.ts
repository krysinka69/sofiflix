import type { ErrorCode } from '@sofiflix/shared';

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  invalid_input: 400,
  not_found: 404,
  rate_limited: 429,
  not_configured: 409,
  provider_auth: 424,
  provider_error: 502,
  upstream_error: 502,
  upstream_timeout: 504,
  link_expired: 410,
  not_ready: 409,
  unsupported_media: 415,
  profile_changed: 409,
  internal: 500,
};

/** An error whose message is safe and useful to show to the person using the app. */
export class AppError extends Error {
  readonly status: number;

  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
}

export const isAppError = (error: unknown): error is AppError => error instanceof AppError;

export function messageOf(error: unknown): string {
  return isAppError(error) ? error.message : 'Something went wrong.';
}
