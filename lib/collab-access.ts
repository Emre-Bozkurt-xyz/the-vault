/**
 * Browser side of collaboration access (docs/28_COLLAB_HARDENING_PLAN.md):
 * recognising "your edit access is gone" from the collab server, and the
 * timings for stepping out of presence while Vault is not in front of you.
 */

/** Must match `ACCESS_REVOKED` in scripts/collab-access.mjs. */
export const ACCESS_REVOKED_PREFIX = "access-revoked";

export type AccessRevokedKind = "forbidden" | "deleted" | "banned";

/**
 * The kind of revocation a refusal or close reason carries
 * (`access-revoked:<kind>`), or null for any other reason, which stays a
 * normal, retryable failure.
 */
export function parseAccessRevokedReason(reason: unknown): AccessRevokedKind | null {
  if (typeof reason !== "string") return null;
  const [prefix, kind] = reason.split(":");
  if (prefix !== ACCESS_REVOKED_PREFIX) return null;
  return kind === "deleted" || kind === "banned" ? kind : "forbidden";
}

export function accessRevokedMessage(kind: AccessRevokedKind): string {
  switch (kind) {
    case "deleted":
      return "This document was deleted, so it can no longer be edited.";
    case "banned":
      return "Your account can no longer edit documents.";
    default:
      return "Your edit access to this document was removed.";
  }
}

/** Hidden this long (tray, minimized, background tab): others stop seeing you. */
export const PRESENCE_HIDDEN_GRACE_MS = 30_000;
/** Hidden this long: the live connection closes too, unless edits are unsent. */
export const IDLE_DISCONNECT_MS = 5 * 60_000;
