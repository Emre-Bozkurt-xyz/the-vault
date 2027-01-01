import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Tokens for media share links (`asset_share_links`) and media folder join
 * links (`asset_folder_join_links`), each signed under its own context so one
 * is never accepted as the other. 44 URL-safe characters,
 * the link's uuid (16 bytes) followed by the first 16 bytes of an HMAC-SHA256
 * of it, both base64url. Nothing secret is stored — the token is recomputed
 * from the id whenever the owner wants to copy the link again — and without
 * the server secret a database dump can't produce a working link.
 *
 * Rotating `AUTH_SECRET` therefore invalidates every media share link.
 * Server-only (uses the secret); the format checks are pure for tests.
 */

const VIEW_CONTEXT = "vault-asset-share:v1:";
const JOIN_CONTEXT = "vault-asset-join:v1:";
const PART = 22; // base64url length of 16 bytes, unpadded
const tokenPattern = /^[A-Za-z0-9_-]{44}$/;

function uuidToBytes(id: string) {
  const hex = id.replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error("Not a uuid.");
  return Buffer.from(hex, "hex");
}

function bytesToUuid(bytes: Buffer) {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function mac(id: string, secret: string, context: string) {
  return createHmac("sha256", secret).update(`${context}${id.toLowerCase()}`).digest().subarray(0, 16);
}

function encode(linkId: string, secret: string, context: string) {
  if (!secret) throw new Error("A secret is required to sign share links.");
  return `${uuidToBytes(linkId).toString("base64url")}${mac(linkId, secret, context).toString("base64url")}`;
}

function decode(token: unknown, secret: string, context: string): string | null {
  if (!secret || typeof token !== "string" || !tokenPattern.test(token)) return null;

  const idBytes = Buffer.from(token.slice(0, PART), "base64url");
  const given = Buffer.from(token.slice(PART), "base64url");
  if (idBytes.length !== 16 || given.length !== 16) return null;

  const id = bytesToUuid(idBytes);
  // Compare the whole canonical token, not just the decoded bytes: the last
  // base64url character of each half carries unused padding bits, and a
  // byte-level check would accept several spellings of one link.
  const expected = Buffer.from(encode(id, secret, context));
  return timingSafeEqual(Buffer.from(token), expected) ? id : null;
}

/** A view link's token (`/s/<token>`). */
export function encodeShareToken(linkId: string, secret: string) {
  return encode(linkId, secret, VIEW_CONTEXT);
}

/** The link id a token names, or null if it is malformed or not signed by `secret`. */
export function decodeShareToken(token: unknown, secret: string): string | null {
  return decode(token, secret, VIEW_CONTEXT);
}

/** A join link's token (`/join/<token>`). */
export function encodeJoinToken(linkId: string, secret: string) {
  return encode(linkId, secret, JOIN_CONTEXT);
}

/** Like {@link decodeShareToken}, for join links. */
export function decodeJoinToken(token: unknown, secret: string): string | null {
  return decode(token, secret, JOIN_CONTEXT);
}

/** The secret share tokens are signed with; throws if the deployment has none. */
export function shareTokenSecret() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set.");
  return secret;
}
