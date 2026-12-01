/**
 * Desktop-shell detection (docs/27_DESKTOP_APP_PLAN.md D9, §4.4).
 *
 * The Windows shell identifies itself two ways: it appends
 * ` VaultDesktop/<semver>` to the User-Agent (for server code that is already
 * dynamic) and sets `data-desktop="<semver>"` on `<html>` before page scripts
 * run (for client code and CSS, so the root layout can stay static).
 *
 * Both are client-controlled strings. They only switch UI and must never feed
 * an authorization or security decision (plan §13).
 */

export const DESKTOP_UA_TOKEN = "VaultDesktop";

// A whole product token: start of string or whitespace before, `/version`
// after, and whitespace or end of string following the version.
const DESKTOP_UA_PATTERN = new RegExp(
  `(?:^|\\s)${DESKTOP_UA_TOKEN}/([0-9][^\\s/]*)(?=\\s|$)`,
);

export function parseDesktopUserAgent(
  userAgent: string | null | undefined,
): { version: string } | null {
  if (!userAgent) return null;
  const match = DESKTOP_UA_PATTERN.exec(userAgent);
  return match ? { version: match[1]! } : null;
}

/**
 * For server components and route handlers that are already dynamic. UI
 * switching only; never use this to authorize anything.
 */
export function isDesktopRequest(headers: {
  get(name: string): string | null;
}): boolean {
  return parseDesktopUserAgent(headers.get("user-agent")) !== null;
}

/** Client only: the shell's version, or null on the server or in a browser. */
export function desktopVersion(): string | null {
  if (typeof document === "undefined") return null;
  return document.documentElement.dataset.desktop || null;
}

/** Client only: true inside the desktop shell. */
export function isDesktop(): boolean {
  return desktopVersion() !== null;
}
