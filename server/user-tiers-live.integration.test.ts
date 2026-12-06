import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Who a tier change tells (docs/29_LIVE_UPDATES_PLAN.md §5): the users on the
 * tier, and, while it is the default, everyone with no tier of their own.
 * Throwaway users and tier, removed afterwards; the database's own default
 * tier is read, never changed.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/user-tiers-live
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("tier change audience (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let tiers: typeof import("@/server/user-tiers");

  const onTier = randomUUID();
  const followsDefault = randomUUID();
  let tierId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    tiers = await import("@/server/user-tiers");

    [{ id: tierId }] = await db
      .insert(schema.userTiers)
      .values({ name: `Live tier test ${randomUUID()}`, storageQuotaBytes: 1, unrestrictedUploadsAllowed: false })
      .returning({ id: schema.userTiers.id });
    await db.insert(schema.users).values([
      { id: onTier, name: "Tier member", tierId },
      { id: followsDefault, name: "Default follower" },
    ]);
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.inArray(schema.users.id, [onTier, followsDefault]));
    await db.delete(schema.userTiers).where(orm.eq(schema.userTiers.id, tierId));
    await client.end();
  });

  it("a tier that is not the default reaches only its members", async () => {
    expect(await tiers.listTierMemberIds(tierId)).toEqual([onTier]);
  });

  it("the default tier also reaches users without a tier; changing the default reaches them all", async () => {
    const followers = await tiers.listDefaultTierFollowerIds();
    expect(followers).toContain(followsDefault);
    expect(followers).not.toContain(onTier);

    const [defaultTier] = await db
      .select({ id: schema.userTiers.id })
      .from(schema.userTiers)
      .where(orm.eq(schema.userTiers.isDefault, true));
    if (!defaultTier) return;
    const members = await tiers.listTierMemberIds(defaultTier.id);
    expect(members).toContain(followsDefault);
    expect(members).not.toContain(onTier);
  });

  it("an unknown tier reaches nobody", async () => {
    expect(await tiers.listTierMemberIds(randomUUID())).toEqual([]);
  });
});
