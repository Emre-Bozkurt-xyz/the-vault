/**
 * Client-side reading of a collaboration token's expiry (`lib/collab-token.ts`
 * format `v1.<base64url JSON>.<signature>`), without verifying it: the
 * editor only uses this to decide when to ask for a fresh one. The collab
 * server verifies every token it is given.
 */

/** When the token stops working, in ms since the epoch, or null if unreadable. */
export function collabTokenExpiresAtMs(token: string): number | null {
  const encoded = token.split(".")[1];

  if (!encoded) {
    return null;
  }

  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = new TextDecoder().decode(Uint8Array.from(atob(padded), (char) => char.charCodeAt(0)));
    const expiresAt = (JSON.parse(json) as { expiresAt?: unknown }).expiresAt;
    return typeof expiresAt === "number" && Number.isFinite(expiresAt) ? expiresAt * 1000 : null;
  } catch {
    return null;
  }
}

/** Ask for a new token when this one has under `marginMs` left (or can't be read). */
export function collabTokenNeedsRefresh(token: string, nowMs = Date.now(), marginMs = 5 * 60 * 1000) {
  const expiresAt = collabTokenExpiresAtMs(token);
  return expiresAt === null || expiresAt - nowMs < marginMs;
}
