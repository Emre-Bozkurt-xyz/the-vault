"use server";

import { buildDesktopDeepLink } from "@/lib/desktop/login-code";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireActiveUser } from "@/server/authz";
import { mintDesktopLoginCode } from "@/server/desktop-auth";

import { parseDesktopConnectParams } from "./params";

export type ApproveDesktopSignInResult =
  | { ok: true; deepLink: string }
  | { ok: false; reason: "invalid" | "busy" };

/**
 * "Continue" on `/desktop/connect`. Server actions are POSTs that Next checks
 * against the page's origin, so another site cannot trigger this. Everything
 * is re-checked here: the session and ban (`requireActiveUser`), the
 * parameters (they come back from the client), and a per-user rate limit.
 *
 * Returns the deep link for the client to open; it is never put in an
 * http(s) URL or logged.
 */
export async function approveDesktopSignInAction(input: {
  challenge: unknown;
  state: unknown;
  scheme: unknown;
}): Promise<ApproveDesktopSignInResult> {
  const user = await requireActiveUser();

  const params = parseDesktopConnectParams(input ?? {});
  if (!params) return { ok: false, reason: "invalid" };

  if (!checkRateLimit(`desktop-login-mint:${user.id}`, 10, 10 * 60_000).ok) {
    return { ok: false, reason: "busy" };
  }

  const code = mintDesktopLoginCode({ userId: user.id, challenge: params.challenge });
  return { ok: true, deepLink: buildDesktopDeepLink(params.scheme, code, params.state) };
}
