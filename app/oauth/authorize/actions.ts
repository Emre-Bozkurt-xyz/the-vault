"use server";

import { redirect } from "next/navigation";

import { db } from "@/db";
import { mcpAuthCodes } from "@/db/schema";
import { parseAuthorizationParams } from "@/lib/mcp/authorize-request";
import {
  OAUTH_SCOPE,
  authCodeTtlSeconds,
  randomToken,
  sha256,
} from "@/lib/mcp/oauth";
import { checkOAuthRateLimit } from "@/lib/mcp/oauth-rate-limits";
import { requireActiveUser } from "@/server/authz";
import { resolveAuthorizingClient } from "@/server/mcp-oauth";

function formValue(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
}

/**
 * Finalizes an authorization request. Re-validates every posted field and the
 * client's redirect URI (never trusting the hidden fields), then either issues
 * a one-time PKCE authorization code and redirects back to the client, or
 * returns `access_denied`. A request that cannot be trusted to go back to the
 * client ends on `/oauth/error`, never on a redirect to it.
 *
 * `decision` is bound as a leading argument (via `.bind`) rather than a form
 * field: a submit button that carries `formAction` has its `name`/`value`
 * reserved by React for server-action dispatch, so it can't also carry data.
 */
export async function decideAuthorizationAction(
  decision: "approve" | "deny",
  formData: FormData,
) {
  const parsed = parseAuthorizationParams({
    response_type: "code",
    client_id: formValue(formData, "client_id"),
    redirect_uri: formValue(formData, "redirect_uri"),
    code_challenge: formValue(formData, "code_challenge"),
    code_challenge_method: formValue(formData, "code_challenge_method"),
    scope: formValue(formData, "scope"),
    state: formValue(formData, "state"),
    resource: formValue(formData, "resource"),
  });

  if (!parsed.ok) {
    redirect("/oauth/error?reason=invalid_request");
  }

  const { params } = parsed;
  const client = await resolveAuthorizingClient(params);

  // Refuse to redirect to an unregistered URI: this guards against open redirect.
  if (!client) {
    redirect("/oauth/error?reason=invalid_client");
  }

  // Requires a signed-in, non-banned account (redirects to /login otherwise).
  const user = await requireActiveUser();

  if (!checkOAuthRateLimit("authorize", user.id).ok) {
    redirect("/oauth/error?reason=rate_limited");
  }

  const target = new URL(params.redirectUri);

  if (params.state) {
    target.searchParams.set("state", params.state);
  }

  if (decision === "deny") {
    target.searchParams.set("error", "access_denied");
    redirect(target.toString());
  }

  const code = randomToken(24);

  await db.insert(mcpAuthCodes).values({
    codeHash: sha256(code),
    clientId: params.clientId,
    userId: user.id,
    redirectUri: params.redirectUri,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: params.codeChallengeMethod,
    scope: params.scope ?? OAUTH_SCOPE,
    resource: params.resource ?? null,
    expiresAt: new Date(Date.now() + authCodeTtlSeconds * 1000),
  });

  target.searchParams.set("code", code);
  redirect(target.toString());
}
