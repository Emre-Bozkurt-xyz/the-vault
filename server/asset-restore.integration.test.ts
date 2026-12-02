import { createHash, randomUUID } from "node:crypto";

import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Restore missing files" against a real Postgres: owner-only access, never
 * overwriting an existing object, refusing other users' assets and tokens,
 * deleting only the object a failed restore just wrote, and the rendition /
 * poster reset. Skipped unless `TEST_DATABASE_URL` points at a migrated
 * database. The bucket is an in-memory stand-in for
 * `server/asset-restore-storage.ts` (multipart uploads included); rows are
 * throwaway (two fresh users, cascaded away after).
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/asset-restore
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

type StoredObject = { body: Buffer; etag: string };

const bucket = vi.hoisted(() => ({
  objects: new Map<string, { body: Buffer; etag: string }>(),
  uploads: new Map<string, { key: string; parts: Map<number, Buffer> }>(),
  writes: [] as string[],
  deletes: [] as string[],
  aborts: [] as string[],
  lists: [] as string[],
  /** Changes what a completion stores (a corrupted or wrong file). */
  tamper: null as null | ((body: Buffer) => Buffer),
  /** Runs right after a completion stored its object. */
  afterComplete: null as null | ((key: string) => void),
  /** The completion stores its object, then its response fails. */
  completeResponseFails: false,
}));

vi.mock("@/server/asset-restore-storage", async () => {
  const { createHash: hash, randomUUID: uuid } = await import("node:crypto");
  const etagOf = (body: Buffer) => `"${hash("md5").update(body).digest("hex")}"`;
  return {
    getObjectState: async (key: string) => {
      const object = bucket.objects.get(key);
      return object ? { exists: true, sizeBytes: object.body.byteLength, etag: object.etag } : { exists: false };
    },
    listObjectKeys: async (prefix: string) => {
      bucket.lists.push(prefix);
      return new Set([...bucket.objects.keys()].filter((key) => key.startsWith(prefix)));
    },
    startMultipart: async (key: string) => {
      const id = uuid();
      bucket.uploads.set(id, { key, parts: new Map() });
      return id;
    },
    presignPart: async (input: { key: string; uploadId: string; partNumber: number }) =>
      `https://bucket.test/${input.key}?uploadId=${input.uploadId}&partNumber=${input.partNumber}`,
    listParts: async (input: { key: string; uploadId: string }) => {
      const upload = bucket.uploads.get(input.uploadId);
      if (!upload || upload.key !== input.key) {
        throw Object.assign(new Error("NoSuchUpload"), { name: "NoSuchUpload" });
      }
      return [...upload.parts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([partNumber, body]) => ({ partNumber, etag: `"part-${partNumber}"`, sizeBytes: body.byteLength }));
    },
    completeMultipart: async (input: { key: string; uploadId: string }) => {
      const upload = bucket.uploads.get(input.uploadId);
      if (!upload || upload.key !== input.key) throw new Error("NoSuchUpload");
      let body: Buffer = Buffer.concat([...upload.parts.entries()].sort(([a], [b]) => a - b).map(([, part]) => part));
      if (bucket.tamper) body = bucket.tamper(body);
      const etag = `${etagOf(body).slice(0, -1)}-${upload.parts.size}"`;
      bucket.objects.set(input.key, { body, etag });
      bucket.writes.push(input.key);
      bucket.uploads.delete(input.uploadId);
      bucket.afterComplete?.(input.key);
      if (bucket.completeResponseFails) throw new Error("socket hang up");
      return etag;
    },
    abortMultipart: async (input: { key: string; uploadId: string }) => {
      bucket.aborts.push(input.key);
      bucket.uploads.delete(input.uploadId);
    },
    readObjectHead: async (key: string, bytes: number) => {
      const object = bucket.objects.get(key);
      if (!object) throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
      return object.body.subarray(0, bytes);
    },
    hashObject: async (key: string) => {
      const object = bucket.objects.get(key);
      if (!object) throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
      return hash("sha256").update(object.body).digest("hex");
    },
    deleteObject: async (key: string) => {
      bucket.deletes.push(key);
      bucket.objects.delete(key);
    },
  };
});

// Nothing in these paths may reach the real storage client.
vi.mock("@/lib/storage/r2", () => {
  const unexpected = (name: string) => async () => {
    throw new Error(`unexpected storage call: ${name}`);
  };
  return {
    getR2Bucket: () => "test-bucket",
    getR2Client: unexpected("getR2Client"),
    getR2PublicOrigin: () => null,
    putAssetObject: unexpected("putAssetObject"),
    getAssetObject: unexpected("getAssetObject"),
    headAssetObject: unexpected("headAssetObject"),
    deleteAssetObject: unexpected("deleteAssetObject"),
    createAssetMultipartUpload: unexpected("createAssetMultipartUpload"),
    presignAssetDownloadForServer: unexpected("presignAssetDownloadForServer"),
    presignAssetUploadPart: unexpected("presignAssetUploadPart"),
    listAssetUploadParts: unexpected("listAssetUploadParts"),
    completeAssetMultipartUpload: unexpected("completeAssetMultipartUpload"),
    abortAssetMultipartUpload: unexpected("abortAssetMultipartUpload"),
    readAssetObjectHead: unexpected("readAssetObjectHead"),
    listAssetObjects: unexpected("listAssetObjects"),
  };
});

const scheduled = vi.hoisted(() => ({ renditions: [] as string[] }));
vi.mock("@/server/asset-renditions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/asset-renditions")>();
  return {
    ...actual,
    scheduleRenditionsAfterUpload: (assetId: string) => {
      scheduled.renditions.push(assetId);
    },
  };
});

vi.mock("@/auth", () => ({ auth: async () => null }));

// The bucket's deployment marker (server/bucket-identity.ts): null = no marker.
const marker = vi.hoisted(() => ({ bucket: null as string | null, database: "this-deployment" }));
vi.mock("@/server/bucket-identity", () => ({
  readBucketDeploymentId: async () => marker.bucket,
  getDeploymentId: async () => marker.database,
}));

describe.skipIf(!databaseUrl)("restore missing files (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let restore: typeof import("@/server/asset-restore");

  const ownerId = randomUUID();
  const strangerId = randomUUID();
  const USED_BYTES = 987_654;
  let png: Buffer;
  let otherPng: Buffer;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    process.env.AUTH_SECRET ??= "restore-integration-test-secret";
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    restore = await import("@/server/asset-restore");

    png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#336699" } }).png().toBuffer();
    otherPng = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#993366" } }).png().toBuffer();

    await db.insert(schema.users).values([
      { id: ownerId, name: "Restore test owner", storageQuotaOverrideBytes: 1e9, storageUsedBytes: USED_BYTES },
      { id: strangerId, name: "Restore test stranger", storageQuotaOverrideBytes: 1e9 },
    ]);
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.inArray(schema.users.id, [ownerId, strangerId]));
    await client.end();
  });

  beforeEach(async () => {
    bucket.objects.clear();
    bucket.uploads.clear();
    bucket.writes.length = 0;
    bucket.deletes.length = 0;
    bucket.aborts.length = 0;
    bucket.lists.length = 0;
    bucket.tamper = null;
    bucket.afterComplete = null;
    bucket.completeResponseFails = false;
    scheduled.renditions.length = 0;
    await db.delete(schema.assets).where(orm.inArray(schema.assets.ownerId, [ownerId, strangerId]));
    await db.delete(schema.assetFolders).where(orm.inArray(schema.assetFolders.ownerId, [ownerId, strangerId]));
  });

  type Seed = {
    owner?: string;
    body?: Buffer;
    kind?: "image" | "pdf" | "video" | "file";
    mimeType?: string;
    ext?: string;
    status?: "ready" | "trashed" | "pending" | "failed" | "deleted";
    stored?: boolean;
    extra?: Record<string, unknown>;
  };

  async function seed(options: Seed = {}) {
    const owner = options.owner ?? ownerId;
    const body = options.body ?? png;
    const id = randomUUID();
    const storageKey = `users/${owner}/assets/${id}.${options.ext ?? "png"}`;
    if (options.stored) bucket.objects.set(storageKey, { body, etag: '"original"' });
    await db.insert(schema.assets).values({
      id,
      ownerId: owner,
      uploaderId: owner,
      storageBucket: "test-bucket",
      storageKey,
      originalFilename: "IMG_0001.PNG",
      displayName: "Holiday.png",
      mimeType: options.mimeType ?? "image/png",
      detectedMimeType: options.mimeType ?? "image/png",
      fileExtension: options.ext ?? "png",
      sizeBytes: body.byteLength,
      kind: options.kind ?? "image",
      status: options.status ?? "ready",
      ...options.extra,
    });
    return { id, storageKey, body };
  }

  async function readAsset(id: string) {
    const [row] = await db.select().from(schema.assets).where(orm.eq(schema.assets.id, id));
    return row;
  }

  async function usedBytes() {
    const [row] = await db
      .select({ used: schema.users.storageUsedBytes })
      .from(schema.users)
      .where(orm.eq(schema.users.id, ownerId));
    return row.used;
  }

  /** What the browser does with the presigned URLs: PUT each part. */
  function putParts(token: string, body: Buffer, partSizeBytes: number) {
    const uploadId = Buffer.from(token.split(".")[0], "base64url").toString("utf8");
    const upload = bucket.uploads.get(uploadId);
    if (!upload) throw new Error("no such upload in the fake bucket");
    for (let offset = 0, part = 1; offset < body.byteLength; offset += partSizeBytes, part += 1) {
      upload.parts.set(part, body.subarray(offset, offset + partSizeBytes));
    }
  }

  async function start(userId: string, assetId: string, body: Buffer) {
    return restore.startAssetRestore({
      userId,
      assetId,
      sizeBytes: body.byteLength,
      head: body.subarray(0, Math.min(64 * 1024, body.byteLength)),
    });
  }

  async function fullRestore(userId: string, assetId: string, body: Buffer) {
    const plan = await start(userId, assetId, body);
    putParts(plan.token, body, plan.partSizeBytes);
    return restore.completeAssetRestore({ userId, assetId, token: plan.token });
  }

  async function rejection(promise: Promise<unknown>) {
    try {
      await promise;
    } catch (error) {
      return error as { status?: number; code?: string; message: string };
    }
    throw new Error("expected a rejection");
  }

  describe("listMissingAssetsForUser", () => {
    it("lists the owner's ready and binned assets with no object, from one listing", async () => {
      const [folder] = await db
        .insert(schema.assetFolders)
        .values({ ownerId, name: "Trips" })
        .returning({ id: schema.assetFolders.id });
      const [child] = await db
        .insert(schema.assetFolders)
        .values({ ownerId, parentId: folder.id, name: "2025" })
        .returning({ id: schema.assetFolders.id });

      const missingReady = await seed({ extra: { folderId: child.id } });
      const missingBinned = await seed({ status: "trashed", extra: { trashedAt: new Date() } });
      await seed({ stored: true });
      await seed({ status: "pending" });
      await seed({ status: "failed" });
      await seed({ status: "deleted", extra: { deletedAt: new Date() } });
      await seed({ owner: strangerId });

      const missing = await restore.listMissingAssetsForUser(ownerId);
      expect(missing.map((asset) => asset.id).sort()).toEqual([missingReady.id, missingBinned.id].sort());
      expect(bucket.lists).toEqual([`users/${ownerId}/assets/`]);

      const ready = missing.find((asset) => asset.id === missingReady.id)!;
      expect(ready).toMatchObject({
        displayName: "Holiday.png",
        originalFilename: "IMG_0001.PNG",
        sizeBytes: png.byteLength,
        kind: "image",
        mimeType: "image/png",
        folderId: child.id,
        folderPath: "Trips / 2025",
        status: "ready",
      });
      expect(missing.find((asset) => asset.id === missingBinned.id)?.status).toBe("trashed");
    });

    it("is empty without assets, and skips the listing", async () => {
      expect(await restore.listMissingAssetsForUser(ownerId)).toEqual([]);
      expect(bucket.lists).toEqual([]);
    });
  });

  describe("start and presign", () => {
    it("refuses another user's asset, unknown ids and finished assets with the same 404", async () => {
      const theirs = await seed({ owner: strangerId });
      const deleted = await seed({ status: "deleted", extra: { deletedAt: new Date() } });
      const failed = await seed({ status: "failed" });

      for (const assetId of [theirs.id, deleted.id, failed.id, randomUUID(), "not-a-uuid"]) {
        const error = await rejection(start(ownerId, assetId, png));
        expect(error).toMatchObject({ status: 404, code: "ASSET_NOT_FOUND" });
      }
      expect(bucket.uploads.size).toBe(0);
    });

    it("refuses when the object exists, before starting any upload", async () => {
      const present = await seed({ stored: true });
      const error = await rejection(start(ownerId, present.id, png));
      expect(error).toMatchObject({ status: 409, code: "ALREADY_PRESENT" });
      expect(bucket.uploads.size).toBe(0);
      expect(bucket.objects.get(present.storageKey)?.etag).toBe('"original"');
    });

    it("refuses to write into a bucket marked for another deployment, but not an unmarked one", async () => {
      const target = await seed();
      marker.bucket = "another-deployment";
      try {
        const error = await rejection(start(ownerId, target.id, png));
        expect(error).toMatchObject({ status: 409, code: "FOREIGN_BUCKET" });
        expect(bucket.uploads.size).toBe(0);
      } finally {
        marker.bucket = null;
      }
      marker.bucket = marker.database;
      try {
        await start(ownerId, target.id, png);
        expect(bucket.uploads.size).toBe(1);
      } finally {
        marker.bucket = null;
      }
    });

    it("refuses a different size or a different type of file before writing", async () => {
      const target = await seed();
      const bigger = Buffer.concat([png, Buffer.alloc(1)]);
      expect(await rejection(start(ownerId, target.id, bigger))).toMatchObject({ status: 422, code: "SIZE_MISMATCH" });

      const pdf = Buffer.from(`%PDF-1.4\n${"x".repeat(png.byteLength - 9)}`);
      expect(pdf.byteLength).toBe(png.byteLength);
      expect(await rejection(start(ownerId, target.id, pdf))).toMatchObject({ status: 415, code: "TYPE_MISMATCH" });
      expect(bucket.uploads.size).toBe(0);
    });

    it("binds the token to its user and asset", async () => {
      const first = await seed();
      const second = await seed();
      const plan = await start(ownerId, first.id, png);
      expect(plan.partCount).toBe(1);

      const parts = await restore.presignAssetRestoreParts({ userId: ownerId, assetId: first.id, token: plan.token, partNumbers: [1] });
      expect(parts[0].url).toContain(first.storageKey);

      // Another asset of the same owner, a stranger, a forged token: all 404.
      for (const attempt of [
        { userId: ownerId, assetId: second.id, token: plan.token },
        { userId: strangerId, assetId: first.id, token: plan.token },
        { userId: ownerId, assetId: first.id, token: `${plan.token.split(".")[0]}.AAAAAAAAAAAAAAAAAAAAAA` },
      ]) {
        expect(await rejection(restore.presignAssetRestoreParts({ ...attempt, partNumbers: [1] }))).toMatchObject({ status: 404 });
        expect(await rejection(restore.completeAssetRestore(attempt))).toMatchObject({ status: 404 });
      }
      expect(bucket.writes).toEqual([]);

      expect(
        await rejection(restore.presignAssetRestoreParts({ userId: ownerId, assetId: first.id, token: plan.token, partNumbers: [2] })),
      ).toMatchObject({ status: 400, code: "BAD_PARTS" });
    });

    it("stops presigning once an object appears at the key", async () => {
      const target = await seed();
      const plan = await start(ownerId, target.id, png);
      bucket.objects.set(target.storageKey, { body: png, etag: '"someone"' });
      expect(
        await rejection(restore.presignAssetRestoreParts({ userId: ownerId, assetId: target.id, token: plan.token, partNumbers: [1] })),
      ).toMatchObject({ status: 409, code: "ALREADY_PRESENT" });
    });
  });

  describe("complete", () => {
    it("puts the bytes back under the existing record without touching anything else", async () => {
      const takenAt = new Date("2025-07-01T10:00:00.000Z");
      const target = await seed({
        extra: {
          renditionStatus: "ready",
          renditionVersion: 2,
          width: 40,
          height: 30,
          takenAt,
          visibility: "public",
          altText: "Sunset",
        },
      });
      const before = await readAsset(target.id);

      const outcome = await fullRestore(ownerId, target.id, png);
      expect(outcome).toEqual({ id: target.id, kind: "image", renditionsReset: true, replaced: false });

      expect(bucket.objects.get(target.storageKey)?.body.equals(png)).toBe(true);
      expect(bucket.writes).toEqual([target.storageKey]);
      expect(bucket.deletes).toEqual([]);

      const after = await readAsset(target.id);
      expect(after).toMatchObject({
        status: "ready",
        ownerId,
        displayName: before.displayName,
        folderId: before.folderId,
        visibility: "public",
        altText: "Sunset",
        sizeBytes: before.sizeBytes,
        storageKey: before.storageKey,
        width: 40,
        height: 30,
        renditionStatus: "none",
        renditionVersion: null,
      });
      expect(after.takenAt?.toISOString()).toBe(takenAt.toISOString());
      expect(after.updatedAt.toISOString()).toBe(before.updatedAt.toISOString());
      expect(await usedBytes()).toBe(USED_BYTES);
      expect(scheduled.renditions).toEqual([target.id]);

      // Restoring again is refused: the key is no longer empty.
      expect(await rejection(start(ownerId, target.id, png))).toMatchObject({ status: 409, code: "ALREADY_PRESENT" });
    });

    it("keeps renditions whose objects still exist", async () => {
      const target = await seed({ extra: { renditionStatus: "ready", renditionVersion: 2 } });
      for (const name of ["thumb", "display"]) {
        bucket.objects.set(`users/${ownerId}/renditions/${target.id}/v2/${name}.webp`, { body: Buffer.from("w"), etag: '"r"' });
      }
      const outcome = await fullRestore(ownerId, target.id, png);
      expect(outcome.renditionsReset).toBe(false);
      expect((await readAsset(target.id)).renditionStatus).toBe("ready");
      expect(scheduled.renditions).toEqual([]);
    });

    it("refuses when an object appeared at the key during the upload, and leaves it alone", async () => {
      const target = await seed();
      const plan = await start(ownerId, target.id, png);
      putParts(plan.token, png, plan.partSizeBytes);
      bucket.objects.set(target.storageKey, { body: otherPng, etag: '"theirs"' });

      const error = await rejection(restore.completeAssetRestore({ userId: ownerId, assetId: target.id, token: plan.token }));
      expect(error).toMatchObject({ status: 409, code: "ALREADY_PRESENT" });
      expect(bucket.objects.get(target.storageKey)).toEqual({ body: otherPng, etag: '"theirs"' });
      expect(bucket.writes).toEqual([]);
      expect(bucket.deletes).toEqual([]);
      expect(bucket.aborts).toEqual([target.storageKey]);
    });

    it("refuses an incomplete upload", async () => {
      const target = await seed();
      const plan = await start(ownerId, target.id, png);
      const error = await rejection(restore.completeAssetRestore({ userId: ownerId, assetId: target.id, token: plan.token }));
      expect(error).toMatchObject({ status: 409, code: "UPLOAD_INCOMPLETE" });
      expect(bucket.writes).toEqual([]);
    });

    it("deletes only the object it just wrote when verification fails", async () => {
      const target = await seed({ extra: { renditionStatus: "ready", renditionVersion: 2 } });
      const bystander = await seed({ stored: true });
      // What lands is not a PNG (a corrupted upload of the same length).
      bucket.tamper = (body) => Buffer.alloc(body.byteLength, 7);

      const error = await rejection(fullRestore(ownerId, target.id, png));
      expect(error).toMatchObject({ status: 415, code: "TYPE_MISMATCH" });
      expect(bucket.writes).toEqual([target.storageKey]);
      expect(bucket.deletes).toEqual([target.storageKey]);
      expect(bucket.objects.has(target.storageKey)).toBe(false);
      expect(bucket.objects.get(bystander.storageKey)?.etag).toBe('"original"');
      // Nothing about the record changed.
      expect((await readAsset(target.id)).renditionStatus).toBe("ready");
      // And it can be retried.
      bucket.tamper = null;
      await expect(fullRestore(ownerId, target.id, png)).resolves.toMatchObject({ id: target.id });
    });

    it("rejects a stored size that differs, and removes it", async () => {
      const target = await seed();
      bucket.tamper = (body) => Buffer.concat([body, Buffer.from("extra")]);
      const error = await rejection(fullRestore(ownerId, target.id, png));
      expect(error).toMatchObject({ status: 422, code: "SIZE_MISMATCH" });
      expect(bucket.deletes).toEqual([target.storageKey]);
    });

    it("rejects a different file of the same size when the record has a checksum", async () => {
      expect(otherPng.byteLength).toBe(png.byteLength);
      const target = await seed({ extra: { checksumSha256: createHash("sha256").update(png).digest("hex") } });
      const error = await rejection(fullRestore(ownerId, target.id, otherPng));
      expect(error).toMatchObject({ status: 422, code: "CHECKSUM_MISMATCH" });
      expect(bucket.deletes).toEqual([target.storageKey]);
      await expect(fullRestore(ownerId, target.id, png)).resolves.toMatchObject({ id: target.id });
    });

    it("does not delete when the key no longer holds its own write", async () => {
      const target = await seed();
      bucket.tamper = (body) => Buffer.alloc(body.byteLength, 1);
      bucket.afterComplete = (key) => {
        const object = bucket.objects.get(key) as StoredObject;
        bucket.objects.set(key, { ...object, etag: '"replaced-by-someone-else"' });
      };
      const error = await rejection(fullRestore(ownerId, target.id, png));
      expect(error.code).toBe("TYPE_MISMATCH");
      expect(error.message).toContain("could not be removed");
      expect(bucket.deletes).toEqual([]);
    });

    it("still verifies (and removes) a write whose completion response was lost", async () => {
      const target = await seed();
      bucket.completeResponseFails = true;
      bucket.tamper = (body) => Buffer.alloc(body.byteLength, 3);
      expect(await rejection(fullRestore(ownerId, target.id, png))).toMatchObject({ code: "TYPE_MISMATCH" });
      expect(bucket.deletes).toEqual([target.storageKey]);

      bucket.tamper = null;
      await expect(fullRestore(ownerId, target.id, png)).resolves.toMatchObject({ id: target.id });
      expect(bucket.objects.get(target.storageKey)?.body.equals(png)).toBe(true);
    });

    it("serializes two completes for one asset: one writes, the other is refused", async () => {
      const target = await seed();
      const first = await start(ownerId, target.id, png);
      const second = await start(ownerId, target.id, png);
      putParts(first.token, png, first.partSizeBytes);
      putParts(second.token, png, second.partSizeBytes);

      const results = await Promise.allSettled([
        restore.completeAssetRestore({ userId: ownerId, assetId: target.id, token: first.token }),
        restore.completeAssetRestore({ userId: ownerId, assetId: target.id, token: second.token }),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
      expect(refused.reason).toMatchObject({ code: "ALREADY_PRESENT" });
      expect(bucket.writes).toEqual([target.storageKey]);
      expect(bucket.deletes).toEqual([]);
    });

    it("restores a binned video and resets its failed poster, keeping its duration", async () => {
      const mp4 = Buffer.concat([
        Buffer.from([0, 0, 0, 0x18]),
        Buffer.from("ftypisom"),
        Buffer.from([0, 0, 2, 0]),
        Buffer.from("isomiso2"),
        Buffer.alloc(4000),
      ]);
      const target = await seed({
        body: mp4,
        kind: "video",
        mimeType: "video/mp4",
        ext: "mp4",
        status: "trashed",
        extra: { trashedAt: new Date(), renditionStatus: "failed", renditionVersion: 2, durationMs: 12_000 },
      });

      await expect(fullRestore(ownerId, target.id, mp4)).resolves.toEqual({
        id: target.id,
        kind: "video",
        renditionsReset: true,
        replaced: false,
      });
      const after = await readAsset(target.id);
      expect(after).toMatchObject({ status: "trashed", renditionStatus: "none", renditionVersion: null, durationMs: 12_000 });
      expect(scheduled.renditions).toEqual([]);
    });

    it("restores a PDF, which has no renditions to reset", async () => {
      const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
      const target = await seed({ body: pdf, kind: "pdf", mimeType: "application/pdf", ext: "pdf" });
      await expect(fullRestore(ownerId, target.id, pdf)).resolves.toEqual({ id: target.id, kind: "pdf", renditionsReset: false, replaced: false });
      expect(bucket.objects.get(target.storageKey)?.body.equals(pdf)).toBe(true);
    });
  });

  describe("restore from a file (replace)", () => {
    async function replaceWith(assetId: string, body: Buffer, userId = ownerId) {
      const plan = await restore.startAssetRestore({
        userId,
        assetId,
        sizeBytes: body.byteLength,
        head: body.subarray(0, Math.min(64 * 1024, body.byteLength)),
        replace: true,
      });
      putParts(plan.token, body, plan.partSizeBytes);
      return { plan, outcome: await restore.completeAssetRestore({ userId, assetId, token: plan.token }) };
    }

    async function setUsed(bytes: number, quota = 1e9) {
      await db
        .update(schema.users)
        .set({ storageUsedBytes: bytes, storageQuotaOverrideBytes: quota })
        .where(orm.eq(schema.users.id, ownerId));
    }

    beforeEach(async () => {
      await setUsed(USED_BYTES);
    });

    it("takes a different-sized copy: the row and the quota follow it, names and places stay", async () => {
      const bigger = await sharp({ create: { width: 80, height: 60, channels: 3, background: "#123456" } })
        .png({ compressionLevel: 0 })
        .toBuffer();
      expect(bigger.byteLength).not.toBe(png.byteLength);
      const target = await seed({
        extra: {
          renditionStatus: "ready",
          renditionVersion: 3,
          width: 40,
          height: 30,
          takenAt: new Date("2025-07-01T10:00:00.000Z"),
          checksumSha256: "a".repeat(64),
          visibility: "public",
          altText: "Sunset",
        },
      });
      const before = await readAsset(target.id);

      const { outcome } = await replaceWith(target.id, bigger);
      expect(outcome).toEqual({ id: target.id, kind: "image", renditionsReset: true, replaced: true });
      expect(bucket.objects.get(target.storageKey)?.body.equals(bigger)).toBe(true);
      expect(bucket.deletes).toEqual([]);

      const after = await readAsset(target.id);
      expect(after).toMatchObject({
        displayName: before.displayName,
        originalFilename: before.originalFilename,
        folderId: before.folderId,
        storageKey: before.storageKey,
        visibility: "public",
        altText: "Sunset",
        status: "ready",
        sizeBytes: bigger.byteLength,
        mimeType: "image/png",
        checksumSha256: createHash("sha256").update(bigger).digest("hex"),
        width: null,
        height: null,
        takenAt: null,
        renditionStatus: "none",
        renditionVersion: null,
      });
      expect(await usedBytes()).toBe(USED_BYTES + bigger.byteLength - png.byteLength);
      expect(scheduled.renditions).toEqual([target.id]);
    });

    it("takes another format of the same kind, and a smaller file gives quota back", async () => {
      const original = await sharp({ create: { width: 80, height: 60, channels: 3, background: "#336699" } })
        .png({ compressionLevel: 0 })
        .toBuffer();
      const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#336699" } }).jpeg().toBuffer();
      expect(jpeg.byteLength).toBeLessThan(original.byteLength);
      const target = await seed({ body: original });

      await replaceWith(target.id, jpeg);
      expect(await readAsset(target.id)).toMatchObject({
        sizeBytes: jpeg.byteLength,
        mimeType: "image/jpeg",
        detectedMimeType: "image/jpeg",
        fileExtension: "jpg",
      });
      expect(await usedBytes()).toBe(USED_BYTES - (original.byteLength - jpeg.byteLength));
    });

    it("still refuses another kind of file, before anything is written", async () => {
      const target = await seed();
      const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
      const refusal = await rejection(replaceWith(target.id, pdf));
      expect(refusal).toMatchObject({ status: 415, code: "TYPE_MISMATCH", message: "The original is an image, and this file isn't." });
      expect(bucket.uploads.size).toBe(0);
      expect(bucket.writes).toEqual([]);
    });

    it("never overwrites a file that is present", async () => {
      const target = await seed({ stored: true });
      expect(await rejection(replaceWith(target.id, otherPng))).toMatchObject({ status: 409, code: "ALREADY_PRESENT" });
      expect(bucket.objects.get(target.storageKey)?.etag).toBe('"original"');
    });

    it("refuses past the quota up front, and removes its write when the quota fills during the upload", async () => {
      const bigger = Buffer.concat([png, Buffer.alloc(5000)]);
      const target = await seed();
      await setUsed(1000, 1000 + 4000);
      expect(await rejection(replaceWith(target.id, bigger))).toMatchObject({ status: 413, code: "QUOTA_EXCEEDED" });
      expect(bucket.uploads.size).toBe(0);

      await setUsed(1000);
      const plan = await restore.startAssetRestore({
        userId: ownerId,
        assetId: target.id,
        sizeBytes: bigger.byteLength,
        head: bigger.subarray(0, Math.min(64 * 1024, bigger.byteLength)),
        replace: true,
      });
      putParts(plan.token, bigger, plan.partSizeBytes);
      await setUsed(1000, 1000 + 4000);
      expect(
        await rejection(restore.completeAssetRestore({ userId: ownerId, assetId: target.id, token: plan.token })),
      ).toMatchObject({ status: 413, code: "QUOTA_EXCEEDED" });
      expect(bucket.objects.has(target.storageKey)).toBe(false);
      expect(bucket.deletes).toEqual([target.storageKey]);
      expect(await readAsset(target.id)).toMatchObject({ sizeBytes: png.byteLength });
      expect(await usedBytes()).toBe(1000);
    });

    it("leaves the row alone when the file is identical to the recorded original", async () => {
      const target = await seed({
        extra: { checksumSha256: createHash("sha256").update(png).digest("hex"), width: 40, height: 30 },
      });
      const before = await readAsset(target.id);
      const { outcome } = await replaceWith(target.id, png);
      expect(outcome.replaced).toBe(false);
      expect(await readAsset(target.id)).toMatchObject({ width: 40, height: 30, sizeBytes: before.sizeBytes });
      expect((await readAsset(target.id)).updatedAt.toISOString()).toBe(before.updatedAt.toISOString());
    });

    it("binds the replacement size into the token", async () => {
      const bigger = Buffer.concat([png, Buffer.alloc(10)]);
      const target = await seed();
      const plan = await restore.startAssetRestore({
        userId: ownerId,
        assetId: target.id,
        sizeBytes: bigger.byteLength,
        head: bigger.subarray(0, Math.min(64 * 1024, bigger.byteLength)),
        replace: true,
      });
      const [upload, size, mac] = plan.token.split(".");
      expect(Number(size)).toBe(bigger.byteLength);
      for (const token of [`${upload}.${bigger.byteLength + 1}.${mac}`, `${upload}.${mac}`]) {
        expect(await rejection(restore.completeAssetRestore({ userId: ownerId, assetId: target.id, token }))).toMatchObject({
          status: 404,
        });
      }
      expect(bucket.writes).toEqual([]);
    });
  });

  describe("abort", () => {
    it("abandons the upload and deletes nothing", async () => {
      const target = await seed();
      const plan = await start(ownerId, target.id, png);
      await restore.abortAssetRestore({ userId: ownerId, assetId: target.id, token: plan.token });
      expect(bucket.uploads.size).toBe(0);
      expect(bucket.deletes).toEqual([]);
      expect(await rejection(restore.abortAssetRestore({ userId: strangerId, assetId: target.id, token: plan.token }))).toMatchObject({
        status: 404,
      });
    });
  });
});
