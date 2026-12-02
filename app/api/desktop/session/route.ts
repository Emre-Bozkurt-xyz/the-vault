import { NextResponse, type NextRequest } from "next/server";

import { isBrowserInitiatedNavigation } from "@/lib/desktop/login-code";
import { checkRateLimit } from "@/lib/rate-limit";
import { authSessionCookie, exchangeDesktopLoginCode } from "@/server/desktop-auth";

/**
 * `GET /api/desktop/session?code=…&verifier=…`: the desktop shell redeems a
 * sign-in code (docs/04 "Desktop app sign-in"). It navigates its own webview
 * here, so this must work with no session cookie and answer with a redirect.
 *
 * Login-CSRF defences (an attacker can mint a code for their own account and
 * lure a victim here): only a browser-initiated top-level navigation is
 * accepted (`Sec-Fetch-Site: none`, `Mode: navigate`, `Dest: document`; a
 * link or redirect from any page, Vault's own included, fails), and a request
 * already signed in as a different user is refused rather than switched.
 * Both run before the code is spent.
 *
 * Success: the Auth.js session cookie, then 303 to /workspace. Any failure
 * (bad or spent code, wrong verifier, wrong request kind, another user's
 * session, banned user, rate limit, error): 303 to /login?error=desktop with
 * no cookie and no detail.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const address =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";

  if (!checkRateLimit(`desktop-session:${address}`, 30, 10 * 60_000).ok) {
    return redirectTo("/login?error=desktop");
  }

  if (!isBrowserInitiatedNavigation(request.headers)) {
    return redirectTo("/login?error=desktop");
  }

  const cookie = authSessionCookie(request.headers);
  const params = request.nextUrl.searchParams;
  // Exactly one of each; a repeated parameter is malformed.
  const codes = params.getAll("code");
  const verifiers = params.getAll("verifier");
  const result =
    codes.length === 1 && verifiers.length === 1
      ? await exchangeDesktopLoginCode({
          code: codes[0],
          verifier: verifiers[0],
          currentSessionToken: request.cookies.get(cookie.name)?.value ?? null,
        })
      : ({ ok: false } as const);

  if (!result.ok) {
    return redirectTo("/login?error=desktop");
  }

  const response = redirectTo("/workspace");
  response.cookies.set(cookie.name, result.sessionToken, {
    expires: result.expires,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: cookie.secure,
  });
  return response;
}

/** A relative 303 (fixed paths only), so the origin Next sees behind the proxy never matters. */
function redirectTo(path: "/workspace" | "/login?error=desktop") {
  return new NextResponse(null, {
    status: 303,
    headers: {
      Location: path,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
