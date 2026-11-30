import { describe, expect, it } from "vitest";

import { createCollabToken } from "@/lib/collab-token";
import { collabTokenExpiresAtMs, collabTokenNeedsRefresh } from "@/lib/collab-token-expiry";

process.env.AUTH_SECRET ??= "collab-token-expiry-test-secret-0123456789";

const token = (ttlSeconds: number) =>
  createCollabToken({
    documentId: "0b0e2a3c-1111-4222-8333-944455556666",
    userId: "1b0e2a3c-1111-4222-8333-944455556666",
    role: "owner",
    name: "Zoë ✓", // non-ASCII survives the base64url round trip
    email: null,
    image: null,
    shareLinkId: null,
    ttlSeconds,
  });

describe("collab token expiry (client side)", () => {
  it("reads the expiry the server wrote", () => {
    const now = Date.now();
    const expiresAt = collabTokenExpiresAtMs(token(3600))!;
    expect(Math.abs(expiresAt - (now + 3600 * 1000))).toBeLessThan(2000);
  });

  it("asks for a new token only near expiry", () => {
    expect(collabTokenNeedsRefresh(token(3600))).toBe(false);
    expect(collabTokenNeedsRefresh(token(60))).toBe(true);
    expect(collabTokenNeedsRefresh(token(-10))).toBe(true);
  });

  it("treats an unreadable token as needing a refresh", () => {
    expect(collabTokenExpiresAtMs("nonsense")).toBeNull();
    expect(collabTokenNeedsRefresh("v1.%%%.sig")).toBe(true);
  });
});
