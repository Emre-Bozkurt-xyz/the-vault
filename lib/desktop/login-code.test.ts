import { createHash, createHmac, randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  buildDesktopDeepLink,
  createDesktopLoginCode,
  isBrowserInitiatedNavigation,
  isDesktopState,
  isPkceValue,
  parseDesktopScheme,
  verifyDesktopLoginCode,
  verifyPkce,
} from "@/lib/desktop/login-code";

const userId = "3f0c8a52-6a0b-4c55-9d7e-1f2a3b4c5d6e";

function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function parts(code: string) {
  const [version, payload, signature] = code.split(".");
  return { version: version!, payload: payload!, signature: signature! };
}

function decode(payload: string) {
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
}

function encode(value: unknown) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

describe("desktop login code", () => {
  it("round-trips its payload", () => {
    const { challenge } = pkcePair();
    const now = Date.UTC(2026, 11, 1, 12);
    const code = createDesktopLoginCode({ userId, challenge, now });
    const payload = verifyDesktopLoginCode(code, now);
    expect(payload).toMatchObject({ userId, challenge, expiresAt: now / 1000 + 60 });
    expect(payload?.jti).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("gives every code a fresh jti", () => {
    const { challenge } = pkcePair();
    const a = verifyDesktopLoginCode(createDesktopLoginCode({ userId, challenge }));
    const b = verifyDesktopLoginCode(createDesktopLoginCode({ userId, challenge }));
    expect(a?.jti).not.toBe(b?.jti);
  });

  it("caps the TTL at 60 seconds", () => {
    const { challenge } = pkcePair();
    const now = Date.UTC(2026, 11, 1, 12);
    const code = createDesktopLoginCode({ userId, challenge, ttlSeconds: 3600, now });
    expect(verifyDesktopLoginCode(code, now)?.expiresAt).toBe(now / 1000 + 60);
  });

  it("rejects an expired code", () => {
    const { challenge } = pkcePair();
    const now = Date.UTC(2026, 11, 1, 12);
    const code = createDesktopLoginCode({ userId, challenge, ttlSeconds: 30, now });
    expect(verifyDesktopLoginCode(code, now + 29_000)).not.toBeNull();
    expect(verifyDesktopLoginCode(code, now + 30_000)).toBeNull();
    expect(verifyDesktopLoginCode(code, now + 3_600_000)).toBeNull();
  });

  it("rejects a tampered payload", () => {
    const { challenge } = pkcePair();
    const code = createDesktopLoginCode({ userId, challenge });
    const { version, payload, signature } = parts(code);
    const other = encode({ ...decode(payload), userId: "00000000-0000-4000-8000-000000000000" });
    expect(verifyDesktopLoginCode(`${version}.${other}.${signature}`)).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const { challenge } = pkcePair();
    const { version, payload, signature } = parts(createDesktopLoginCode({ userId, challenge }));
    const flipped = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    expect(verifyDesktopLoginCode(`${version}.${payload}.${flipped}`)).toBeNull();
  });

  it("rejects a wrong version", () => {
    const { challenge } = pkcePair();
    const { payload, signature } = parts(createDesktopLoginCode({ userId, challenge }));
    expect(verifyDesktopLoginCode(`v2.${payload}.${signature}`)).toBeNull();
  });

  it("does not accept a token signed without the purpose label", () => {
    // Same secret, same shape, but signed the way the embed boot token signs.
    const { challenge } = pkcePair();
    const payload = encode({
      jti: "11111111-1111-4111-8111-111111111111",
      userId,
      challenge,
      expiresAt: Math.floor(Date.now() / 1000) + 30,
    });
    const signature = createHmac("sha256", process.env.AUTH_SECRET ?? "vault-development-only-auth-secret")
      .update(payload)
      .digest("base64url");
    expect(verifyDesktopLoginCode(`v1.${payload}.${signature}`)).toBeNull();
  });

  it.each([
    ["undefined", undefined],
    ["a number", 42],
    ["empty", ""],
    ["two parts", "v1.abc"],
    ["four parts", "v1.a.b.c"],
    ["bad characters", "v1.a+b.c/d"],
    ["too long", `v1.${"a".repeat(2000)}.${"b".repeat(43)}`],
  ])("rejects malformed input: %s", (_label, input) => {
    expect(verifyDesktopLoginCode(input)).toBeNull();
  });

  it("refuses to mint for a bad user id or challenge", () => {
    const { challenge } = pkcePair();
    expect(() => createDesktopLoginCode({ userId: "not-a-uuid", challenge })).toThrow();
    expect(() => createDesktopLoginCode({ userId, challenge: "short" })).toThrow();
  });
});

describe("verifyPkce", () => {
  it("accepts the matching verifier", () => {
    const { verifier, challenge } = pkcePair();
    expect(verifyPkce(verifier, challenge)).toBe(true);
  });

  it("matches the RFC 7636 appendix B example", () => {
    expect(
      verifyPkce(
        "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      ),
    ).toBe(true);
  });

  it("rejects a different verifier", () => {
    const { challenge } = pkcePair();
    expect(verifyPkce(pkcePair().verifier, challenge)).toBe(false);
  });

  it("rejects the challenge used as its own verifier", () => {
    const { challenge } = pkcePair();
    expect(verifyPkce(challenge, challenge)).toBe(false);
  });

  it.each([
    ["too short", "abc"],
    ["too long", "a".repeat(44)],
    ["padding", `${"a".repeat(42)}=`],
    ["standard base64", `${"a".repeat(42)}+`],
    ["not a string", 12345],
  ])("rejects a malformed verifier: %s", (_label, verifier) => {
    const { challenge } = pkcePair();
    expect(verifyPkce(verifier, challenge)).toBe(false);
  });

  it("rejects a malformed challenge", () => {
    const { verifier } = pkcePair();
    expect(verifyPkce(verifier, "")).toBe(false);
    expect(verifyPkce(verifier, undefined)).toBe(false);
  });
});

describe("input formats", () => {
  it("checks PKCE values and state", () => {
    expect(isPkceValue(pkcePair().challenge)).toBe(true);
    expect(isPkceValue("a".repeat(42))).toBe(false);
    expect(isDesktopState("a".repeat(16))).toBe(true);
    expect(isDesktopState("a".repeat(128))).toBe(true);
    expect(isDesktopState("a".repeat(15))).toBe(false);
    expect(isDesktopState("a".repeat(129))).toBe(false);
    expect(isDesktopState(`${"a".repeat(20)}&x=1`)).toBe(false);
    expect(isDesktopState(["a".repeat(20)])).toBe(false);
  });

  it("allow-lists the scheme", () => {
    expect(parseDesktopScheme("vault", "production")).toBe("vault");
    expect(parseDesktopScheme("vault-dev", "development")).toBe("vault-dev");
    expect(parseDesktopScheme("vault-dev", "production")).toBeNull();
    expect(parseDesktopScheme("evil", "development")).toBeNull();
    expect(parseDesktopScheme("javascript", "development")).toBeNull();
    expect(parseDesktopScheme("VAULT", "development")).toBeNull();
    expect(parseDesktopScheme(undefined, "development")).toBeNull();
  });

  it("accepts only a browser-initiated top-level navigation", () => {
    const shell = { "sec-fetch-site": "none", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
    expect(isBrowserInitiatedNavigation(new Headers(shell))).toBe(true);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-site": "same-origin" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-site": "same-site" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-mode": "cors" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-mode": "no-cors" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-dest": "iframe" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-dest": "empty" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-site": "None" }))).toBe(false);
    expect(isBrowserInitiatedNavigation(new Headers({ ...shell, "sec-fetch-site": "none, none" }))).toBe(false);
    for (const missing of Object.keys(shell)) {
      const partial = new Headers(shell);
      partial.delete(missing);
      expect(isBrowserInitiatedNavigation(partial)).toBe(false);
    }
    expect(isBrowserInitiatedNavigation(new Headers())).toBe(false);
  });

  it("builds the deep link", () => {
    expect(buildDesktopDeepLink("vault", "v1.abc.def", "s".repeat(16))).toBe(
      `vault://auth?code=v1.abc.def&state=${"s".repeat(16)}`,
    );
  });
});
