import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The asset cleanup's safeguards against a real Postgres, with an in-memory
 * bucket. Written after 2026-12-02, when a production build on a laptop ran
 * the scheduled cleanup against the live bucket with its own (test) database
 * and deleted every file. Each test here replays a variant of that and checks
 * that nothing is deleted unless this database and the bucket belong together.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/asset-maintenance
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

const bucket = vi.hoisted(() => ({
  objects: new Map<string, { body: string; lastModified: Date; size: number }>(),
  deleted: [] as string[],
}));

vi.mock("@/lib/storage/r2", () => ({
  listAssetObjects: async (prefix: string) =>
    [...bucket.objects.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, object]) => ({ key, lastModified: object.lastModified, size: object.size })),
  getAssetObject: async (key: string) => {
    const object = bucket.objects.get(key);
    if (!object) throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
    return { Body: { transformToString: async () => object.body } };
  },
  putAssetObject: async (input: { key: string; body: Buffer }) => {
    bucket.objects.set(input.key, {
      body: input.body.toString(),
      lastModified: new Date(),
      size: input.body.length,
    });
  },
  deleteAssetObject: async (key: string) => {
    bucket.deleted.push(key);
    bucket.objects.delete(key);
  },
  getR2Bucket: () => "test-bucket",
}));
// Keep the run from touching the rest of the shared dev database.
vi.mock("@/server/assets", () => ({ purgeExpiredBinAssets: async () => [] }));
vi.mock("@/server/asset-folders", () => ({ purgeExpiredBinFolders: async () => 0 }));
vi.mock("@/server/asset-renditions", () => ({ backfillRenditions: async () => 0 }));
vi.mock("@/auth", () => ({ auth: async () => null }));

describe.skipIf(!databaseUrl)("asset cleanup safeguards (database)", () => {
  type Db = typeof import("@/db");
  type Schema = typeof import("@/db/schema");
  type Maintenance = typeof import("@/server/asset-maintenance");
  type Orm = typeof import("drizzle-orm");

  let db: Db["db"];
  let client: Db["client"];
  let schema: Schema;
  let maintenance: Maintenance;
  let orm: Orm;
  let deploymentId: string;
  let savedSettings: Record<string, unknown> | undefined;

  const ownerId = randomUUID();
  const MARKER = "system/vault-deployment.json";
  const old = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    maintenance = await import("@/server/asset-maintenance");
    orm = await import("drizzle-orm");

    await db.insert(schema.deploymentSettings).values({ id: true }).onConflictDoNothing();
    const [settings] = await db.select().from(schema.deploymentSettings).limit(1);
    savedSettings = settings;
    deploymentId = settings.deploymentId;
    await db.insert(schema.users).values({ id: ownerId, name: "Cleanup safeguard test" });
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.eq(schema.users.id, ownerId));
    if (savedSettings) {
      await db
        .update(schema.deploymentSettings)
        .set({
          assetMaintenanceStartedAt: null,
          assetMaintenanceRanAt: savedSettings.assetMaintenanceRanAt as Date | null,
          assetMaintenanceResult: savedSettings.assetMaintenanceResult as never,
        })
        .where(orm.sql`${schema.deploymentSettings.id}`);
    }
    await client.end();
  });

  beforeEach(async () => {
    delete process.env.ASSET_MAINTENANCE;
    bucket.objects.clear();
    bucket.deleted.length = 0;
    await db.delete(schema.assets).where(orm.eq(schema.assets.ownerId, ownerId));
    await db
      .update(schema.deploymentSettings)
      .set({ assetMaintenanceStartedAt: null })
      .where(orm.sql`${schema.deploymentSettings.id}`);
  });

  function putObject(key: string, body = "bytes") {
    bucket.objects.set(key, { body, lastModified: old, size: body.length });
  }

  function mark(id: string | null) {
    if (id) putObject(MARKER, JSON.stringify({ deploymentId: id }));
  }

  /** Ready assets in this database, with their objects in the bucket. */
  async function seedAssets(count: number) {
    const rows = Array.from({ length: count }, () => {
      const id = randomUUID();
      return {
        id,
        ownerId,
        uploaderId: ownerId,
        storageBucket: "test-bucket",
        storageKey: `users/${ownerId}/assets/${id}.png`,
        originalFilename: `${id}.png`,
        displayName: `Safeguard ${id.slice(0, 6)}.png`,
        mimeType: "image/png",
        detectedMimeType: "image/png",
        fileExtension: "png",
        sizeBytes: 5,
        kind: "image" as const,
        status: "ready" as const,
      };
    });
    await db.insert(schema.assets).values(rows);
    for (const row of rows) putObject(row.storageKey);
    return rows;
  }

  /** Objects some other deployment owns: no row here refers to them. */
  function seedForeignObjects(count: number) {
    const keys = Array.from({ length: count }, () => `users/${randomUUID()}/assets/${randomUUID()}.jpg`);
    for (const key of keys) putObject(key);
    return keys;
  }

  it("the incident: a database that matches nothing in the bucket deletes nothing", async () => {
    const live = seedForeignObjects(287);
    process.env.ASSET_MAINTENANCE = "on"; // even with the opt-in set

    mark("some-other-deployment");
    const result = await maintenance.runAssetMaintenance({ trigger: "manual" });
    expect(bucket.deleted).toEqual([]);
    expect(result?.error).toMatch(/different Vault deployment/);
    for (const key of live) expect(bucket.objects.has(key)).toBe(true);

    const manual = await maintenance.deleteOrphanedAssetObjects({ expectedCount: 287 });
    expect(manual.ok).toBe(false);
    expect(bucket.deleted).toEqual([]);
  });

  it("an unmarked bucket is never claimed or cleaned without the production opt-in", async () => {
    seedForeignObjects(10);

    const result = await maintenance.runAssetMaintenance({ trigger: "manual" });
    expect(result?.error).toMatch(/no Vault deployment marker/);
    expect(bucket.objects.has(MARKER)).toBe(false);
    expect(bucket.deleted).toEqual([]);
  });

  it("the daily run reports orphans but never deletes them, even in its own bucket", async () => {
    process.env.ASSET_MAINTENANCE = "on";
    await seedAssets(3);
    const orphans = seedForeignObjects(2);

    const result = await maintenance.runAssetMaintenance({ trigger: "manual" });
    // First run on an unmarked bucket claims it for this database.
    expect(JSON.parse(bucket.objects.get(MARKER)!.body).deploymentId).toBe(deploymentId);
    expect(result?.error).toBeUndefined();
    expect(result?.orphanObjects).toBe(2);
    expect(result?.deletedObjects).toBe(0);
    expect(bucket.deleted).toEqual([]);
    for (const key of orphans) expect(bucket.objects.has(key)).toBe(true);
  });

  it("an admin can delete a small, reviewed set of orphans, and only those", async () => {
    mark(deploymentId);
    const rows = await seedAssets(30);
    const orphans = seedForeignObjects(3);

    expect((await maintenance.deleteOrphanedAssetObjects({ expectedCount: 2 })).ok).toBe(false);
    expect(bucket.deleted).toEqual([]);

    const outcome = await maintenance.deleteOrphanedAssetObjects({ expectedCount: 3 });
    expect(outcome).toEqual({ ok: true, deleted: 3, failed: 0 });
    expect(bucket.deleted.sort()).toEqual([...orphans].sort());
    for (const row of rows) expect(bucket.objects.has(row.storageKey)).toBe(true);
    expect(bucket.objects.has(MARKER)).toBe(true);
  });

  it("refuses to delete more than a small share of the bucket", async () => {
    mark(deploymentId);
    await seedAssets(5);
    seedForeignObjects(25);

    const outcome = await maintenance.deleteOrphanedAssetObjects({ expectedCount: 25 });
    expect(outcome.ok).toBe(false);
    expect(bucket.deleted).toEqual([]);
  });

  it("a row in any status protects its bytes", async () => {
    mark(deploymentId);
    const [row] = await seedAssets(1);
    await db
      .update(schema.assets)
      .set({ status: "failed" })
      .where(orm.eq(schema.assets.id, row.id));

    const outcome = await maintenance.deleteOrphanedAssetObjects({ expectedCount: 0 });
    expect(outcome).toEqual({ ok: true, deleted: 0, failed: 0 });
    expect(bucket.objects.has(row.storageKey)).toBe(true);
  });
});
