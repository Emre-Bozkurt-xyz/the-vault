import { createHash, randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Desktop app sign-in code exchange against a real Postgres (docs/04 "Desktop
 * app sign-in"). Skipped unless `TEST_DATABASE_URL` points at a migrated
 * database. Rows are throwaway: three fresh users (one banned), their sessions
 * cascade with them, and the spent `jti`s are deleted afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/desktop-auth
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

vi.mock("@/auth", () => ({ auth: async () => null }));

describe.skipIf(!databaseUrl)("desktop sign-in exchange (database)", () => {
  type Db = typeof import("@/db");
  type Schema = typeof import("@/db/schema");
  type DesktopAuth = typeof import("@/server/desktop-auth");
  type LoginCode = typeof import("@/lib/desktop/login-code");
  type Orm = typeof import("drizzle-orm");

  let db: Db["db"];
  let client: Db["client"];
  let schema: Schema;
  let desktopAuth: DesktopAuth;
  let loginCode: LoginCode;
  let orm: Orm;

  const userId = randomUUID();
  const bannedUserId = randomUUID();
  const otherUserId = randomUUID();
  const spentJtis: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    desktopAuth = await import("@/server/desktop-auth");
    loginCode = await import("@/lib/desktop/login-code");
    orm = await import("drizzle-orm");

    await db.insert(schema.users).values([
      { id: userId, name: "Desktop sign-in test user" },
      { id: bannedUserId, name: "Desktop sign-in banned user", bannedAt: new Date() },
      { id: otherUserId, name: "Desktop sign-in other user" },
    ]);
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.inArray(schema.users.id, [userId, bannedUserId, otherUserId]));
    if (spentJtis.length > 0) {
      await db
        .delete(schema.desktopLoginCodeUses)
        .where(orm.inArray(schema.desktopLoginCodeUses.jti, spentJtis));
    }
    await client.end();
  });

  function pkcePair() {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    return { verifier, challenge };
  }

  function mint(forUser: string, challenge: string) {
    const code = desktopAuth.mintDesktopLoginCode({ userId: forUser, challenge });
    const payload = loginCode.verifyDesktopLoginCode(code);
    if (payload) spentJtis.push(payload.jti);
    return code;
  }

  it("exchanges a fresh code for an Auth.js database session", async () => {
    const { verifier, challenge } = pkcePair();
    const result = await desktopAuth.exchangeDesktopLoginCode({ code: mint(userId, challenge), verifier });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.userId).toBe(userId);
    expect(result.sessionToken).toMatch(/^[0-9a-f-]{36}$/);
    const lifetime = result.expires.getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(29 * 24 * 3600 * 1000);
    expect(lifetime).toBeLessThanOrEqual(30 * 24 * 3600 * 1000);

    const [row] = await db
      .select()
      .from(schema.sessions)
      .where(orm.eq(schema.sessions.sessionToken, result.sessionToken));
    expect(row?.userId).toBe(userId);
    expect(row?.expires.getTime()).toBe(result.expires.getTime());
  });

  it("refuses a replay of the same code", async () => {
    const { verifier, challenge } = pkcePair();
    const code = mint(userId, challenge);
    expect((await desktopAuth.exchangeDesktopLoginCode({ code, verifier })).ok).toBe(true);
    expect(await desktopAuth.exchangeDesktopLoginCode({ code, verifier })).toEqual({ ok: false });
  });

  it("lets exactly one of two concurrent redemptions win", async () => {
    const { verifier, challenge } = pkcePair();
    const code = mint(userId, challenge);
    const results = await Promise.all([
      desktopAuth.exchangeDesktopLoginCode({ code, verifier }),
      desktopAuth.exchangeDesktopLoginCode({ code, verifier }),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });

  it("refuses an expired code", async () => {
    const { verifier, challenge } = pkcePair();
    const code = loginCode.createDesktopLoginCode({
      userId,
      challenge,
      ttlSeconds: 1,
      now: Date.now() - 120_000,
    });
    expect(await desktopAuth.exchangeDesktopLoginCode({ code, verifier })).toEqual({ ok: false });
  });

  it("refuses a wrong verifier, and the right one still works afterwards", async () => {
    const { verifier, challenge } = pkcePair();
    const code = mint(userId, challenge);
    expect(
      await desktopAuth.exchangeDesktopLoginCode({ code, verifier: pkcePair().verifier }),
    ).toEqual({ ok: false });
    expect((await desktopAuth.exchangeDesktopLoginCode({ code, verifier })).ok).toBe(true);
  });

  it("refuses a tampered code", async () => {
    const { verifier, challenge } = pkcePair();
    const [version, payload, signature] = mint(userId, challenge).split(".");
    const forged = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<string, unknown>;
    forged.jti = randomUUID();
    const tampered = `${version}.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${signature}`;
    expect(await desktopAuth.exchangeDesktopLoginCode({ code: tampered, verifier })).toEqual({ ok: false });
  });

  it("refuses a banned user without creating a session", async () => {
    const { verifier, challenge } = pkcePair();
    const result = await desktopAuth.exchangeDesktopLoginCode({ code: mint(bannedUserId, challenge), verifier });
    expect(result).toEqual({ ok: false });
    const rows = await db
      .select()
      .from(schema.sessions)
      .where(orm.eq(schema.sessions.userId, bannedUserId));
    expect(rows).toHaveLength(0);
  });

  it("refuses a code for an unknown user", async () => {
    const { verifier, challenge } = pkcePair();
    const result = await desktopAuth.exchangeDesktopLoginCode({ code: mint(randomUUID(), challenge), verifier });
    expect(result).toEqual({ ok: false });
  });

  async function sessionFor(forUser: string, expires = new Date(Date.now() + 3_600_000)) {
    const sessionToken = randomUUID();
    await db.insert(schema.sessions).values({ sessionToken, userId: forUser, expires });
    return sessionToken;
  }

  it("refuses to replace another user's live session, without spending the code", async () => {
    const otherUserSession = await sessionFor(otherUserId);
    const { verifier, challenge } = pkcePair();
    const code = mint(userId, challenge);

    expect(
      await desktopAuth.exchangeDesktopLoginCode({ code, verifier, currentSessionToken: otherUserSession }),
    ).toEqual({ ok: false });
    // The code was not spent: without the other session it still works.
    expect((await desktopAuth.exchangeDesktopLoginCode({ code, verifier })).ok).toBe(true);
  });

  it("proceeds when the request already has the same user's session", async () => {
    const ownSession = await sessionFor(userId);
    const { verifier, challenge } = pkcePair();
    const result = await desktopAuth.exchangeDesktopLoginCode({
      code: mint(userId, challenge),
      verifier,
      currentSessionToken: ownSession,
    });
    expect(result.ok).toBe(true);
  });

  it("ignores an expired or unknown session token", async () => {
    const staleOther = await sessionFor(otherUserId, new Date(Date.now() - 60_000));
    for (const currentSessionToken of [staleOther, randomUUID()]) {
      const { verifier, challenge } = pkcePair();
      const result = await desktopAuth.exchangeDesktopLoginCode({
        code: mint(userId, challenge),
        verifier,
        currentSessionToken,
      });
      expect(result.ok).toBe(true);
    }
  });

  it("prunes expired code records", async () => {
    const staleJti = randomUUID();
    spentJtis.push(staleJti);
    await db
      .insert(schema.desktopLoginCodeUses)
      .values({ jti: staleJti, expiresAt: new Date(Date.now() - 3_600_000) });
    const { verifier, challenge } = pkcePair();
    await desktopAuth.exchangeDesktopLoginCode({ code: mint(userId, challenge), verifier });
    const rows = await db
      .select()
      .from(schema.desktopLoginCodeUses)
      .where(orm.eq(schema.desktopLoginCodeUses.jti, staleJti));
    expect(rows).toHaveLength(0);
  });
});
