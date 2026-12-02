import {
  isDesktopState,
  isPkceValue,
  parseDesktopScheme,
  type DesktopScheme,
} from "@/lib/desktop/login-code";

export type DesktopConnectParams = {
  challenge: string;
  state: string;
  scheme: DesktopScheme;
};

/**
 * Validates the shell's `/desktop/connect` parameters (and the same values
 * when the consent action receives them back): a 43-char base64url S256
 * challenge, a 16–128-char base64url state and an allow-listed scheme. A
 * repeated parameter arrives as an array and is rejected.
 */
export function parseDesktopConnectParams(input: {
  challenge?: unknown;
  state?: unknown;
  scheme?: unknown;
}): DesktopConnectParams | null {
  const scheme = parseDesktopScheme(input.scheme);
  if (!scheme || !isPkceValue(input.challenge) || !isDesktopState(input.state)) return null;
  return { challenge: input.challenge, state: input.state, scheme };
}

/** This page's own path for the validated parameters (the login return URL). */
export function desktopConnectPath(params: DesktopConnectParams): string {
  const query = new URLSearchParams({
    challenge: params.challenge,
    state: params.state,
    scheme: params.scheme,
  });
  return `/desktop/connect?${query.toString()}`;
}
