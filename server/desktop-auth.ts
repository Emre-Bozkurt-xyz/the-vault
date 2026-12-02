import "server-only";

import { randomUUID } from "node:crypto";

import { and, eq, gt, lt } from "drizzle-orm";

import { db } from "@/db";
import { desktopLoginCodeUses, sessions, users } from "@/db/schema";
import {
  createDesktopLoginCode,
  isPkceValue,
  verifyDesktopLoginCode,
  verifyPkce,
} from "@/lib/desktop/login-code";
import { isUserBanActive } from "@/server/authz";

/**
 * Desktop app sign-in (docs/04_AUTH_AND_PERMISSIONS.md "Desktop app sign-in",
 * docs/27_DESKTOP_APP_PLAN.md §5). Server-only helpers with explicit inputs;
 * the callers (the `/desktop/connect` action and `/api/desktop/session`) own
 * the session checks, rate limits and HTTP shape.
 */

/**
 * Auth.js's database-session lifetime. `auth.ts` sets no `session.maxAge`, so
 * Auth.js uses its default of 30 days (`@auth/core` `lib/init.js`). Keep this in
 * step if `auth.ts` ever configures one.
 */
export const AUTH_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export type DesktopExchangeResult =
  | { ok: true; userId: string; sessionToken: string; expires: Date }
  | { ok: false };

const failure: DesktopExchangeResult = { ok: false };

/**
 * Mints a sign-in code for `userId`, bound to the shell's PKCE `challenge`.
 * The caller must already have established that `userId` is the signed-in,
 * non-banned user (the consent action does); this function does not.
 */
export function mintDesktopLoginCode(input: { userId: string; challenge: string }): string {
  if (!isPkceValue(input.challenge)) {
    throw new Error("mintDesktopLoginCode: invalid challenge");
  }
  return createDesktopLoginCode({ userId: input.userId, challenge: input.challenge });
}

/**
 * Redeems a sign-in code: signature and expiry, PKCE (S256 of `verifier` must
 * equal the code's challenge), single use (the `jti` is recorded atomically; a
 * replay conflicts), then the user must exist and not be banned. On success it
 * creates an Auth.js database session the way Auth.js does
 * (`crypto.randomUUID()` token, `now + maxAge` expiry) and returns it.
 *
 * `currentSessionToken` is the Auth.js session cookie the request already
 * carries, if any. When it is a live session of a *different* user the
 * exchange refuses: a code never swaps one signed-in account for another (login
 * CSRF with an attacker's own code). A live session of the same user, or a
 * stale or unknown token, does not stop it.
 *
 * Every failure is the same `{ ok: false }`, and nothing about the inputs is
 * logged. PKCE and the existing-session check run before the `jti` is spent,
 * so a request that fails them cannot burn the code for the real shell.
 */
export async function exchangeDesktopLoginCode(input: {
  code: unknown;
  verifier: unknown;
  currentSessionToken?: string | null;
}): Promise<DesktopExchangeResult> {
  const payload = verifyDesktopLoginCode(input.code);
  if (!payload) return failure;
  if (!verifyPkce(input.verifier, payload.challenge)) return failure;

  try {
    if (input.currentSessionToken) {
      const [current] = await db
        .select({ userId: sessions.userId })
        .from(sessions)
        .where(
          and(
            eq(sessions.sessionToken, input.currentSessionToken),
            gt(sessions.expires, new Date()),
          ),
        )
        .limit(1);
      if (current && current.userId !== payload.userId) return failure;
    }

    await db
      .delete(desktopLoginCodeUses)
      .where(lt(desktopLoginCodeUses.expiresAt, new Date()))
      .catch(() => {
        // Best-effort hygiene; a failed prune must never block a redemption.
      });

    const consumed = await db
      .insert(desktopLoginCodeUses)
      .values({ jti: payload.jti, expiresAt: new Date(payload.expiresAt * 1000) })
      .onConflictDoNothing({ target: desktopLoginCodeUses.jti })
      .returning({ jti: desktopLoginCodeUses.jti });

    if (consumed.length === 0) return failure;

    const [user] = await db
      .select({ id: users.id, bannedAt: users.bannedAt, bannedUntil: users.bannedUntil })
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1);

    if (!user || isUserBanActive(user)) return failure;

    const sessionToken = randomUUID();
    const expires = new Date(Date.now() + AUTH_SESSION_MAX_AGE_SECONDS * 1000);
    await db.insert(sessions).values({ sessionToken, userId: user.id, expires });

    return { ok: true, userId: user.id, sessionToken, expires };
  } catch {
    // A fixed message only: the error could carry query values.
    console.error("[desktop-auth] code exchange failed unexpectedly");
    return failure;
  }
}

/**
 * The Auth.js session cookie this deployment reads, chosen the way next-auth
 * chooses it for `auth()`: `AUTH_URL`/`NEXTAUTH_URL` decides the protocol when
 * set, else `x-forwarded-proto` (default `https`); https gets the `__Secure-`
 * prefix and `Secure`. See `@auth/core` `createActionURL` and `defaultCookies`.
 */
export function authSessionCookie(
  requestHeaders: { get(name: string): string | null },
  env: Record<string, string | undefined> = process.env,
): { name: string; secure: boolean } {
  const secure = authUsesSecureCookies(requestHeaders, env);
  return {
    name: `${secure ? "__Secure-" : ""}authjs.session-token`,
    secure,
  };
}

function authUsesSecureCookies(
  requestHeaders: { get(name: string): string | null },
  env: Record<string, string | undefined>,
): boolean {
  const envUrl = env.AUTH_URL ?? env.NEXTAUTH_URL;
  if (envUrl) {
    try {
      return new URL(envUrl).protocol === "https:";
    } catch {
      // Unparseable env URL: next-auth would throw; fall through to headers.
    }
  }
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "https";
  return protocol.replace(/:$/, "") === "https";
}
