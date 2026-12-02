/**
 * Parsing of an OAuth authorization request (`/oauth/authorize`, RFC 6749
 * §4.1.1 with PKCE, RFC 7636). Pure, so the consent page and its server action
 * apply exactly the same rules; the client lookup happens in
 * `server/mcp-oauth.ts`.
 */

export type AuthorizationParams = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  scope?: string;
  state?: string;
  resource?: string;
};

export type AuthorizationParamsResult =
  | { ok: true; params: AuthorizationParams }
  | { ok: false; message: string };

type RawParams = Record<string, string | string[] | undefined | null>;

const MAX_PARAM_LENGTH = 2048;
// S256 challenges are 43 base64url characters; RFC 7636 allows up to 128.
const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;

function single(value: string | string[] | undefined | null): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" && first.length > 0 ? first : undefined;
}

export function parseAuthorizationParams(raw: RawParams): AuthorizationParamsResult {
  const responseType = single(raw.response_type);
  const clientId = single(raw.client_id);
  const redirectUri = single(raw.redirect_uri);
  const codeChallenge = single(raw.code_challenge);
  const codeChallengeMethod = single(raw.code_challenge_method);
  const scope = single(raw.scope);
  const state = single(raw.state);
  const resource = single(raw.resource);

  if (responseType !== "code" || !clientId || !redirectUri || !codeChallenge) {
    return {
      ok: false,
      message: "This authorization request is missing required parameters.",
    };
  }

  if (codeChallengeMethod !== "S256" || !CODE_CHALLENGE.test(codeChallenge)) {
    return {
      ok: false,
      message: "This authorization request must use PKCE with S256.",
    };
  }

  const tooLong = [clientId, redirectUri, scope, state, resource].some(
    (value) => value !== undefined && value.length > MAX_PARAM_LENGTH,
  );

  if (tooLong) {
    return { ok: false, message: "This authorization request is malformed." };
  }

  return {
    ok: true,
    params: {
      clientId,
      redirectUri,
      codeChallenge,
      codeChallengeMethod: "S256",
      ...(scope ? { scope } : {}),
      ...(state ? { state } : {}),
      ...(resource ? { resource } : {}),
    },
  };
}
