import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Who `getReadableAssetThroughAnyDocument` (MCP `read_asset`) lets at a file,
 * against a real Postgres. Skipped unless `TEST_DATABASE_URL` points at a
 * migrated database; rows are throwaway (three fresh users, removed
 * afterwards, assets and documents cascade).
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/<db> npx vitest run server/asset-read-access
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

vi.mock("@/auth", () => ({ auth: async () => null }));

describe.skipIf(!databaseUrl)("asset reads without a page (database)", () => {
  type Db = typeof import("@/db");
  type Schema = typeof import("@/db/schema");
  type Assets = typeof import("@/server/assets");
  type Orm = typeof import("drizzle-orm");

  let db: Db["db"];
  let client: Db["client"];
  let schema: Schema;
  let server: Assets;
  let orm: Orm;

  const ownerId = randomUUID();
  const viewerId = randomUUID();
  const strangerId = randomUUID();

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    server = await import("@/server/assets");
    orm = await import("drizzle-orm");

    await db.insert(schema.users).values([
      { id: ownerId, name: "Read test owner" },
      { id: viewerId, name: "Read test viewer" },
      { id: strangerId, name: "Read test stranger" },
    ]);
  });

  afterAll(async () => {
    if (!db) return;
    await db
      .delete(schema.users)
      .where(orm.inArray(schema.users.id, [ownerId, viewerId, strangerId]));
    await client.end();
  });

  async function seedAsset(extra: Partial<Schema["assets"]["$inferInsert"]> = {}) {
    const id = randomUUID();
    await db.insert(schema.assets).values({
      id,
      ownerId,
      uploaderId: ownerId,
      storageBucket: "test-bucket",
      storageKey: `users/${ownerId}/assets/${id}.png`,
      originalFilename: `${id}.png`,
      displayName: "Read test.png",
      altText: "alt",
      description: "note",
      mimeType: "image/png",
      detectedMimeType: "image/png",
      fileExtension: "png",
      sizeBytes: 100,
      width: 40,
      height: 30,
      kind: "image",
      status: "ready",
      ...extra,
    });
    return id;
  }

  /** A document of the owner's that embeds the asset, shared with the viewer. */
  async function seedSharedDocument(
    assetId: string,
    extra: Partial<Schema["documents"]["$inferInsert"]> = {},
  ) {
    const [document] = await db
      .insert(schema.documents)
      .values({ ownerId, title: "Read test doc", markdown: `![[asset:${assetId}]]`, ...extra })
      .returning({ id: schema.documents.id });
    await db.insert(schema.documentPermissions).values([
      { documentId: document.id, userId: ownerId, role: "owner" },
      { documentId: document.id, userId: viewerId, role: "viewer" },
    ]);
    await db.insert(schema.documentAssets).values({ documentId: document.id, assetId });
    return document.id;
  }

  const find = (assetId: string, userId: string) =>
    server.getReadableAssetThroughAnyDocument({ assetId, userId });

  it("gives the owner a private asset, with its details", async () => {
    const id = await seedAsset();

    expect(await find(id, ownerId)).toMatchObject({
      id,
      ownerId,
      altText: "alt",
      description: "note",
      width: 40,
      height: 30,
    });
    expect(await find(id, viewerId)).toBeNull();
    expect(await find(id, strangerId)).toBeNull();
  });

  it("answers nothing for an id that does not exist", async () => {
    expect(await find(randomUUID(), ownerId)).toBeNull();
  });

  it("gives a collaborator an asset embedded in a document they can open, and no one else", async () => {
    const id = await seedAsset();
    await seedSharedDocument(id);

    expect((await find(id, viewerId))?.id).toBe(id);
    expect(await find(id, strangerId)).toBeNull();
  });

  it("finds the readable document among several", async () => {
    const id = await seedAsset();
    const [hidden] = await db
      .insert(schema.documents)
      .values({ ownerId, title: "Not shared", markdown: `![[asset:${id}]]` })
      .returning({ id: schema.documents.id });
    await db.insert(schema.documentAssets).values({ documentId: hidden.id, assetId: id });
    await seedSharedDocument(id);

    expect((await find(id, viewerId))?.id).toBe(id);
  });

  it("does not follow a document that is in the Bin", async () => {
    const id = await seedAsset();
    await seedSharedDocument(id, { deletedAt: new Date() });

    expect(await find(id, viewerId)).toBeNull();
  });

  it("gives anyone a public asset", async () => {
    const id = await seedAsset({ visibility: "public" });

    expect((await find(id, strangerId))?.id).toBe(id);
  });

  it("gives nobody an asset in the Bin, not even its owner", async () => {
    const id = await seedAsset({ visibility: "public" });
    await seedSharedDocument(id);
    await db
      .update(schema.assets)
      .set({ status: "trashed", trashedAt: new Date() })
      .where(orm.eq(schema.assets.id, id));

    expect(await find(id, ownerId)).toBeNull();
    expect(await find(id, viewerId)).toBeNull();
    expect(await find(id, strangerId)).toBeNull();
  });

  it("gives nobody an upload that is not finished", async () => {
    const id = await seedAsset({ status: "pending" });
    await seedSharedDocument(id);

    expect(await find(id, ownerId)).toBeNull();
    expect(await find(id, viewerId)).toBeNull();
  });
});
