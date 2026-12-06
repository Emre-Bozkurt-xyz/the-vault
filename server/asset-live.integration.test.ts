import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Live asset notices against a real Postgres (docs/29_LIVE_UPDATES_PLAN.md,
 * step 4): an asset write reaches its owner's subscribers through a real
 * LISTEN and nobody else's, and making an asset public or private also tells
 * the gallery (`public`, everyone connected). Throwaway users, cascaded away.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/asset-live
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

vi.mock("@/lib/storage/r2", () => ({
  deleteAssetObject: async () => undefined,
  getR2Bucket: () => "test-bucket",
  putAssetObject: async () => undefined,
  getAssetObject: async () => {
    throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
  },
  listAssetObjects: async () => [],
}));
vi.mock("@/auth", () => ({ auth: async () => null }));

// Several notices per test, each a round trip through Postgres: allow for a busy run.
describe.skipIf(!databaseUrl)("live asset notices (database)", { timeout: 30_000 }, () => {
  type Db = typeof import("@/db");
  type Notice = import("@/server/live-events").LiveNotice;
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let events: typeof import("@/server/live-events");
  let folders: typeof import("@/server/asset-folders");
  let assetsServer: typeof import("@/server/assets");

  const ownerId = randomUUID();
  const strangerId = randomUUID();
  const received = new Map<string, Notice[]>();
  const offs: (() => void)[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    events = await import("@/server/live-events");
    folders = await import("@/server/asset-folders");
    assetsServer = await import("@/server/assets");

    await db.insert(schema.users).values([
      { id: ownerId, name: "Live assets owner", storageQuotaOverrideBytes: 1e9 },
      { id: strangerId, name: "Live assets stranger", storageQuotaOverrideBytes: 1e9 },
    ]);

    for (const userId of [ownerId, strangerId]) {
      offs.push(
        events.subscribeToLiveEvents(userId, (notice) => {
          received.set(userId, [...(received.get(userId) ?? []), notice]);
        }),
      );
    }
    // Wait until the LISTEN is in place before anything publishes.
    await (globalThis as { __vaultLiveEvents?: { listening: Promise<unknown> } }).__vaultLiveEvents?.listening;
  });

  afterAll(async () => {
    for (const off of offs) off();
    if (!db) return;
    // Assets and asset folders cascade with their owner.
    await db.delete(schema.users).where(orm.inArray(schema.users.id, [ownerId, strangerId]));
    await client.end();
  });

  const noticesFor = (userId: string, topic: Notice["topic"]) =>
    (received.get(userId) ?? []).filter((notice) => notice.topic === topic);
  // `public` goes to everyone connected, so other test files running against
  // the same database are heard too: count only this test's asset.
  const galleryNoticesFor = (userId: string, assetId: string) =>
    noticesFor(userId, "public").filter((notice) => notice.ids?.includes(assetId));

  it("an asset folder write reaches its owner, not another user", async () => {
    received.clear();
    const folder = await folders.createAssetFolder({ userId: ownerId, name: "Live folder", parentId: null });

    await expect.poll(() => noticesFor(ownerId, "assets").length, { timeout: 10_000 }).toBe(1);
    expect(noticesFor(ownerId, "assets")[0]).toEqual({ topic: "assets", ids: [folder.id] });

    // The stranger's own write arrives after the owner's; by then they would
    // have heard the owner's too, had it been sent to them.
    await folders.createAssetFolder({ userId: strangerId, name: "Theirs", parentId: null });
    await expect.poll(() => noticesFor(strangerId, "assets").length, { timeout: 10_000 }).toBe(1);
    expect(noticesFor(strangerId, "assets")[0].ids).not.toContain(folder.id);
    expect(noticesFor(ownerId, "assets")).toHaveLength(1);
  });

  it("publishing an asset tells its owner, and the gallery for everyone", async () => {
    const assetId = randomUUID();
    await db.insert(schema.assets).values({
      id: assetId,
      ownerId,
      uploaderId: ownerId,
      storageBucket: "test-bucket",
      storageKey: `users/${ownerId}/assets/${assetId}.png`,
      originalFilename: "live.png",
      displayName: "live.png",
      mimeType: "image/png",
      detectedMimeType: "image/png",
      fileExtension: "png",
      sizeBytes: 10,
      kind: "image",
      status: "ready",
    });
    received.clear();

    await assetsServer.updateAssetForUser({
      userId: ownerId,
      assetId,
      displayName: "live.png",
      visibility: "public",
    });

    await expect.poll(() => galleryNoticesFor(strangerId, assetId).length, { timeout: 10_000 }).toBe(1);
    await expect.poll(() => galleryNoticesFor(ownerId, assetId).length, { timeout: 10_000 }).toBe(1);
    // An `assets` notice with ids resolves its audience first, so it may land after `public`.
    await expect.poll(() => noticesFor(ownerId, "assets").length, { timeout: 10_000 }).toBe(1);
    expect(noticesFor(ownerId, "assets")).toEqual([{ topic: "assets", ids: [assetId] }]);
    expect(galleryNoticesFor(strangerId, assetId)[0]).toEqual({ topic: "public", ids: [assetId] });
    expect(noticesFor(strangerId, "assets")).toEqual([]);

    // Making it private again must also reach the gallery.
    received.clear();
    await assetsServer.updateAssetForUser({
      userId: ownerId,
      assetId,
      displayName: "live.png",
      visibility: "private",
    });
    await expect.poll(() => galleryNoticesFor(strangerId, assetId).length, { timeout: 10_000 }).toBe(1);

    // A private asset's edits stay between the owner's tabs.
    received.clear();
    await assetsServer.updateAssetForUser({
      userId: ownerId,
      assetId,
      displayName: "renamed.png",
      visibility: "private",
    });
    await expect.poll(() => noticesFor(ownerId, "assets").length, { timeout: 10_000 }).toBe(1);
    expect(galleryNoticesFor(ownerId, assetId)).toEqual([]);
    expect(galleryNoticesFor(strangerId, assetId)).toEqual([]);
  });
});
