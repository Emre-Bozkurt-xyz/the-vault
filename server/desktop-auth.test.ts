import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: async () => null }));

import { authSessionCookie, exchangeDesktopLoginCode } from "@/server/desktop-auth";

function headers(values: Record<string, string>) {
  return new Headers(values);
}

describe("authSessionCookie", () => {
  it("uses the plain name for an http AUTH_URL / NEXTAUTH_URL", () => {
    expect(authSessionCookie(headers({}), { NEXTAUTH_URL: "http://localhost:3000" })).toEqual({
      name: "authjs.session-token",
      secure: false,
    });
    expect(authSessionCookie(headers({ "x-forwarded-proto": "https" }), { AUTH_URL: "http://localhost:3000" }).secure).toBe(false);
  });

  it("uses the __Secure- name for an https env URL", () => {
    expect(authSessionCookie(headers({ "x-forwarded-proto": "http" }), { NEXTAUTH_URL: "https://vault.example" })).toEqual({
      name: "__Secure-authjs.session-token",
      secure: true,
    });
  });

  it("prefers AUTH_URL over NEXTAUTH_URL, like next-auth", () => {
    expect(
      authSessionCookie(headers({}), { AUTH_URL: "https://vault.example", NEXTAUTH_URL: "http://localhost:3000" }).secure,
    ).toBe(true);
  });

  it("falls back to x-forwarded-proto, defaulting to https", () => {
    expect(authSessionCookie(headers({ "x-forwarded-proto": "http" }), {}).secure).toBe(false);
    expect(authSessionCookie(headers({ "x-forwarded-proto": "https" }), {}).secure).toBe(true);
    expect(authSessionCookie(headers({}), {}).name).toBe("__Secure-authjs.session-token");
  });
});

describe("exchangeDesktopLoginCode without a database", () => {
  it("fails closed on malformed input before touching the database", async () => {
    expect(await exchangeDesktopLoginCode({ code: "nope", verifier: "x" })).toEqual({ ok: false });
    expect(await exchangeDesktopLoginCode({ code: undefined, verifier: undefined })).toEqual({ ok: false });
  });
});
