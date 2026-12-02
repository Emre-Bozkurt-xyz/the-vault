import { checkRateLimit, type RateLimitResult } from "@/lib/rate-limit";

/**
 * Rate limits for the OAuth authorization server (docs/15 Phase 4).
 *
 * Claude's connector calls `/oauth/register` and `/oauth/token` from
 * Anthropic's servers, so one address stands for every Vault user connecting
 * through Claude: the per-address budgets are generous and only stop floods.
 * A connector registers once and refreshes its token about once an hour.
 *
 * - `register`: per address. Each registration is a row in `mcp_clients`.
 * - `token`: per address, and per `client_id` so one client cannot spend a
 *   shared address's budget for everyone.
 * - `authorize`: per signed-in user, on the consent form's submission.
 */
export const OAUTH_RATE_LIMITS = {
  register: { limit: 20, windowMs: 60 * 60_000 },
  tokenPerAddress: { limit: 60, windowMs: 60_000 },
  tokenPerClient: { limit: 30, windowMs: 60_000 },
  authorize: { limit: 20, windowMs: 10 * 60_000 },
} as const;

export type OAuthRateLimitName = keyof typeof OAUTH_RATE_LIMITS;

/** Best-effort client address (behind Cloudflare and Caddy), as elsewhere. */
export function requestClientAddress(headers: Headers): string {
  return (
    headers.get("cf-connecting-ip") ??
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

export function checkOAuthRateLimit(
  name: OAuthRateLimitName,
  subject: string,
  now: number = Date.now(),
): RateLimitResult {
  const { limit, windowMs } = OAUTH_RATE_LIMITS[name];
  return checkRateLimit(`oauth-${name}:${subject}`, limit, windowMs, now);
}

export function retryAfterSeconds(result: RateLimitResult): number {
  return Math.max(1, Math.ceil(result.retryAfterMs / 1000));
}
