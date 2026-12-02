import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * Desktop app sign-in codes (docs/27_DESKTOP_APP_PLAN.md §5,
 * docs/04_AUTH_AND_PERMISSIONS.md "Desktop app sign-in").
 *
 * The browser consent page (`/desktop/connect`) mints a code bound to the
 * shell's PKCE challenge and hands it to the shell through a `vault://` deep
 * link; the shell redeems it with its verifier at `/api/desktop/session`.
 *
 * Same `v1.<payload>.<sig>` HMAC-off-`AUTH_SECRET` shape as
 * `lib/embed-boot-token.ts`, with one addition: the HMAC input is prefixed with
 * a purpose label, so a code can never verify as any other token signed with
 * the same secret (or the other way round). Pure: no DB access. Single use
 * (the `jti`) is enforced by `server/desktop-auth.ts`, which has the database.
 */

const codeVersion = "v1";
const signingPurpose = "vault.desktop-login-code";
/** Plan §13: a desktop sign-in code expires within 60 seconds. */
export const DESKTOP_LOGIN_CODE_MAX_TTL_SECONDS = 60;
/** Generous upper bound; a real code is ~250 chars. Checked before any work. */
const maxCodeLength = 1024;

/** base64url without padding of 32 bytes: a PKCE verifier or S256 challenge. */
const pkceValuePattern = /^[A-Za-z0-9_-]{43}$/;
/** The shell's anti-CSRF `state`: opaque base64url, 16–128 chars. */
const statePattern = /^[A-Za-z0-9_-]{16,128}$/;
const codePattern = /^v1\.[A-Za-z0-9_-]{1,900}\.[A-Za-z0-9_-]{43}$/;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DesktopLoginCodePayload = {
  jti: string;
  userId: string;
  challenge: string;
  /** Unix seconds. */
  expiresAt: number;
};

export type DesktopScheme = "vault" | "vault-dev";

export function isPkceValue(value: unknown): value is string {
  return typeof value === "string" && pkceValuePattern.test(value);
}

export function isDesktopState(value: unknown): value is string {
  return typeof value === "string" && statePattern.test(value);
}

/**
 * The deep-link scheme allow-list. `vault` always; `vault-dev` (debug builds of
 * the shell) only outside production. Anything else is null and must never be
 * echoed into a URL.
 */
export function parseDesktopScheme(
  value: unknown,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): DesktopScheme | null {
  if (value === "vault") return "vault";
  if (value === "vault-dev" && nodeEnv !== "production") return "vault-dev";
  return null;
}

/**
 * Only a top-level navigation the browser itself started may redeem a code:
 * `Sec-Fetch-Site: none`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest:
 * document`, all present and exact. The shell's native webview navigation
 * reports `none`; a link in a Vault document is `same-origin`, a lure from
 * another site `cross-site`, and fetches or subresources are not
 * `navigate`/`document`. Pages cannot set `Sec-Fetch-*` (forbidden headers),
 * so this stops login CSRF with an attacker's own code and verifier.
 */
export function isBrowserInitiatedNavigation(headers: {
  get(name: string): string | null;
}): boolean {
  return (
    headers.get("sec-fetch-site") === "none" &&
    headers.get("sec-fetch-mode") === "navigate" &&
    headers.get("sec-fetch-dest") === "document"
  );
}

/** `{scheme}://auth?code=…&state=…`; inputs must already be validated. */
export function buildDesktopDeepLink(
  scheme: DesktopScheme,
  code: string,
  state: string,
): string {
  const query = new URLSearchParams({ code, state });
  return `${scheme}://auth?${query.toString()}`;
}

export function createDesktopLoginCode(input: {
  userId: string;
  challenge: string;
  ttlSeconds?: number;
  now?: number;
}): string {
  if (!uuidPattern.test(input.userId)) {
    throw new Error("createDesktopLoginCode: userId must be a UUID");
  }
  if (!isPkceValue(input.challenge)) {
    throw new Error("createDesktopLoginCode: invalid challenge");
  }

  const ttlSeconds = Math.min(
    Math.max(Math.floor(input.ttlSeconds ?? DESKTOP_LOGIN_CODE_MAX_TTL_SECONDS), 1),
    DESKTOP_LOGIN_CODE_MAX_TTL_SECONDS,
  );
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);

  const payload: DesktopLoginCodePayload = {
    jti: randomUUID(),
    userId: input.userId,
    challenge: input.challenge,
    expiresAt: nowSeconds + ttlSeconds,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${codeVersion}.${encodedPayload}.${sign(encodedPayload)}`;
}

/**
 * Checks the code's format, signature and expiry. Does NOT check PKCE or
 * single use; `exchangeDesktopLoginCode` in `server/desktop-auth.ts` does.
 * Every failure is the same `null`.
 */
export function verifyDesktopLoginCode(
  code: unknown,
  now: number = Date.now(),
): DesktopLoginCodePayload | null {
  if (typeof code !== "string" || code.length > maxCodeLength || !codePattern.test(code)) {
    return null;
  }

  const [version, encodedPayload, signature] = code.split(".");
  if (version !== codeVersion || !encodedPayload || !signature) return null;
  if (!safeEqual(signature, sign(encodedPayload))) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!isPayload(parsed)) return null;

  const nowSeconds = Math.floor(now / 1000);
  if (parsed.expiresAt <= nowSeconds) return null;
  // Defence in depth: a code we signed can never live longer than the max TTL.
  if (parsed.expiresAt - nowSeconds > DESKTOP_LOGIN_CODE_MAX_TTL_SECONDS) return null;

  return parsed;
}

/**
 * PKCE S256 (RFC 7636 §4.6): `challenge === base64url(SHA-256(verifier))`.
 * Both must be 43-char base64url; the comparison is constant time.
 */
export function verifyPkce(verifier: unknown, challenge: unknown): boolean {
  if (!isPkceValue(verifier) || !isPkceValue(challenge)) return false;
  const computed = createHash("sha256").update(verifier, "ascii").digest("base64url");
  return safeEqual(computed, challenge);
}

function isPayload(value: unknown): value is DesktopLoginCodePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 4 &&
    typeof record.jti === "string" &&
    uuidPattern.test(record.jti) &&
    typeof record.userId === "string" &&
    uuidPattern.test(record.userId) &&
    isPkceValue(record.challenge) &&
    typeof record.expiresAt === "number" &&
    Number.isSafeInteger(record.expiresAt)
  );
}

function sign(encodedPayload: string) {
  return createHmac("sha256", getSecret())
    .update(`${signingPurpose}.${encodedPayload}`)
    .digest("base64url");
}

function safeEqual(a: string, b: string) {
  const aBuffer = Buffer.from(a);
  const bBuffer = Buffer.from(b);
  return aBuffer.length === bBuffer.length && timingSafeEqual(aBuffer, bBuffer);
}

function getSecret() {
  const secret =
    process.env.AUTH_SECRET ??
    (process.env.NODE_ENV === "production"
      ? undefined
      : "vault-development-only-auth-secret");

  if (!secret) {
    throw new Error("AUTH_SECRET is required for desktop sign-in codes");
  }

  return secret;
}
