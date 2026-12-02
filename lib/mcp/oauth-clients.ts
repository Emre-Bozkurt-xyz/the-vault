/**
 * Pure checks and display helpers for dynamically registered OAuth clients
 * (`/oauth/register`, the `/oauth/authorize` consent screen, and Settings →
 * Connected apps). Everything a client registers is self-reported, so these
 * decide what is safe to redirect to and how to show it without letting the
 * client dress itself up as something else.
 */

export const MAX_REDIRECT_URIS = 10;
export const MAX_REDIRECT_URI_LENGTH = 2048;

// Schemes that must never receive an authorization code: they run script,
// read local files or are not addressable.
const FORBIDDEN_SCHEMES = new Set([
  "javascript:",
  "data:",
  "vbscript:",
  "file:",
  "blob:",
  "about:",
  "filesystem:",
  "ftp:",
  "ws:",
  "wss:",
]);

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  );
}

export type RedirectUriCheck =
  | { ok: true; url: URL }
  | { ok: false; reason: string };

/**
 * Whether a redirect URI may be registered and redirected to. Follows OAuth
 * 2.1 and RFC 8252: `https` anywhere; `http` only to a loopback address (CLI
 * and desktop clients listening locally); a private-use scheme for native apps
 * (e.g. `cursor://…`). Never a fragment, credentials in the URL, or a scheme
 * that executes or reads locally.
 */
export function checkRedirectUri(value: string): RedirectUriCheck {
  if (value.length === 0 || value.length > MAX_REDIRECT_URI_LENGTH) {
    return { ok: false, reason: "The redirect URI is empty or too long." };
  }

  if (value.includes("#")) {
    return { ok: false, reason: "A redirect URI must not contain a fragment." };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "The redirect URI is not a valid URL." };
  }

  if (FORBIDDEN_SCHEMES.has(url.protocol)) {
    return { ok: false, reason: `The ${url.protocol} scheme is not allowed.` };
  }

  if (url.username || url.password) {
    return { ok: false, reason: "A redirect URI must not contain credentials." };
  }

  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    return {
      ok: false,
      reason: "Plain http is only allowed for loopback addresses; use https.",
    };
  }

  if ((url.protocol === "https:" || url.protocol === "http:") && !url.hostname) {
    return { ok: false, reason: "The redirect URI has no host." };
  }

  return { ok: true, url };
}

export type RedirectTarget = {
  /** What to show: a host (with port), or the app scheme. */
  label: string;
  kind: "web" | "loopback" | "app";
};

/** How the consent screen and Connected apps name where a client redirects. */
export function describeRedirectTarget(url: URL): RedirectTarget {
  if (url.protocol === "https:") {
    return { label: url.host, kind: "web" };
  }

  if (url.protocol === "http:") {
    return { label: url.host, kind: "loopback" };
  }

  return { label: `${url.protocol}//`, kind: "app" };
}

/** `describeRedirectTarget` for a stored URI string; null if it no longer passes. */
export function describeRedirectUri(value: string): RedirectTarget | null {
  const checked = checkRedirectUri(value);
  return checked.ok ? describeRedirectTarget(checked.url) : null;
}

export const MAX_DISPLAY_NAME_LENGTH = 80;

/**
 * A client's self-reported name, made safe to show: control and bidirectional
 * formatting characters removed (they can reorder or hide text), whitespace
 * collapsed, and length capped. Null when nothing is left.
 */
export function displayClientName(name: string | null | undefined): string | null {
  if (!name) return null;

  const cleaned = name
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();

  if (!cleaned) return null;

  return cleaned.length > MAX_DISPLAY_NAME_LENGTH
    ? `${cleaned.slice(0, MAX_DISPLAY_NAME_LENGTH - 1)}…`
    : cleaned;
}
