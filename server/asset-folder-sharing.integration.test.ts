import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Shared media folders against a real Postgres (docs/39): what each role can
 * and can't do, that a member never reaches outside the share, whose storage
 * and key prefix an upload lands on, and the join link. Skipped unless
 * `TEST_DATABASE_URL` points at a migrated database; rows are throwaway.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/asset-folder-sharing
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
/** Several parts, yet under the default image limit. */
const LARGE = 9 * 1024 * 1024;

const storage = vi.hoisted(() => ({ put: [] as string[], head: Buffer.alloc(0), size: 0, aborted: [] as string[] }));
vi.mock("@/lib/storage/r2", () => ({
  deleteAssetObject: async () => undefined,
  getR2Bucket: () => "test-bucket",
  putAssetObject: async ({ key }: { key: string }) => {
    storage.put.push(key);
  },
  getAssetObject: async () => {
    throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
  },
  listAssetObjects: async () => [],
  createAssetMultipartUpload: async () => "multipart-1",
  completeAssetMultipartUpload: async () => undefined,
  abortAssetMultipartUpload: async ({ key }: { key: string }) => {
    storage.aborted.push(key);
  },
  listAssetUploadParts: async () => {
    const { planMultipartUpload } = await import("@/lib/upload-limits");
    const plan = planMultipartUpload(storage.size);
    return Array.from({ length: plan.partCount }, (_, index) => ({
      partNumber: index + 1,
      etag: `"${index}"`,
      sizeBytes: Math.min(plan.partSizeBytes, storage.size - index * plan.partSizeBytes),
    }));
  },
  headAssetObject: async () => ({ ContentLength: storage.size }),
  readAssetObjectHead: async () => storage.head,
  presignAssetUploadPart: async () => "https://storage.test/part",
}));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/server/asset-renditions", () => ({
  deleteRenditionObjects: async () => undefined,
  scheduleRenditionsAfterUpload: () => undefined,
}));

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe.skipIf(!databaseUrl)("shared media folders (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let folders: typeof import("@/server/asset-folders");
  let assetsServer: typeof import("@/server/assets");
  let uploads: typeof import("@/server/asset-uploads");
  let sharing: typeof import("@/server/asset-folder-sharing");
  let links: typeof import("@/server/asset-share-links");

  const owner = randomUUID();
  const editor = randomUUID();
  const viewer = randomUUID();
  const stranger = randomUUID();
  const everyone = [owner, editor, viewer, stranger];

  // private/ > trip/ > day/, and other/ beside private/. Only trip/ is shared.
  let secret: string;
  let trip: string;
  let day: string;
  let other: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    process.env.AUTH_SECRET ??= "integration-test-secret";
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    folders = await import("@/server/asset-folders");
    assetsServer = await import("@/server/assets");
    uploads = await import("@/server/asset-uploads");
    sharing = await import("@/server/asset-folder-sharing");
    links = await import("@/server/asset-share-links");
    await db.insert(schema.users).values(
      everyone.map((id, index) => ({
        id,
        name: `Share test ${["owner", "editor", "viewer", "stranger"][index]}`,
        username: `share_${id.slice(0, 8)}`,
        storageQuotaOverrideBytes: 1e9,
      })),
    );
    // Loading the server modules is slow on a busy machine.
  }, 60_000);

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.inArray(schema.users.id, everyone));
    await client.end();
  });

  const mkdir = async (name: string, parentId: string | null, userId = owner) =>
    (await folders.createAssetFolder({ userId, name, parentId })).id;
  const share = (userId: string, role: "viewer" | "editor", folderId = trip) =>
    sharing.shareFolderWith({ userId: owner, folderId, target: { userId }, role });

  beforeEach(async () => {
    storage.put.length = 0;
    storage.aborted.length = 0;
    await db.delete(schema.assets).where(orm.inArray(schema.assets.ownerId, everyone));
    await db.delete(schema.assetFolders).where(orm.inArray(schema.assetFolders.ownerId, everyone));
    await db
      .update(schema.users)
      .set({ storageUsedBytes: 0, storageQuotaOverrideBytes: 1e9, bannedAt: null })
      .where(orm.inArray(schema.users.id, everyone));
    secret = await mkdir("Private", null);
    trip = await mkdir("Trip", secret);
    day = await mkdir("Day 1", trip);
    other = await mkdir("Other", null);
    await share(editor, "editor");
    await share(viewer, "viewer");
  });

  async function seed(folderId: string | null, ownerId = owner, extra: Record<string, unknown> = {}) {
    const id = randomUUID();
    await db.insert(schema.assets).values({
      id,
      ownerId,
      uploaderId: ownerId,
      storageBucket: "test-bucket",
      storageKey: `users/${ownerId}/assets/${id}.png`,
      originalFilename: "a.png",
      displayName: "a.png",
      mimeType: "image/png",
      detectedMimeType: "image/png",
      fileExtension: "png",
      sizeBytes: 10,
      kind: "image",
      status: "ready",
      folderId,
      ...extra,
    });
    return id;
  }
  const row = async (id: string) =>
    (await db.select().from(schema.assets).where(orm.eq(schema.assets.id, id)))[0];
  const used = async (id: string) =>
    (await db.select({ used: schema.users.storageUsedBytes }).from(schema.users).where(orm.eq(schema.users.id, id)))[0].used;
  const upload = async (userId: string, folderId: string | null, documentId?: string) =>
    assetsServer.createUploadedAsset({
      userId,
      file: new File([PNG], "photo.png", { type: "image/png" }),
      destination: await folders.requireUploadDestination(userId, folderId),
      documentId,
    });
  const canRead = async (userId: string, assetId: string) =>
    (await assetsServer.getReadableAsset({ assetId, userId })) !== null;
  const edit = (userId: string, assetId: string, patch: Record<string, unknown> = {}) =>
    assetsServer.updateAssetForUser({ userId, assetId, displayName: "renamed.png", visibility: "private", ...patch });

  it("lets members read the shared subtree and nothing else", async () => {
    const inside = await seed(day);
    const above = await seed(secret);
    const beside = await seed(other);
    const loose = await seed(null);

    for (const member of [editor, viewer]) {
      expect(await canRead(member, inside)).toBe(true);
      for (const hidden of [above, beside, loose]) expect(await canRead(member, hidden)).toBe(false);
    }
    expect(await canRead(stranger, inside)).toBe(false);
    expect(await assetsServer.getReadableAsset({ assetId: inside, userId: null })).toBeNull();
  });

  it("shows a shared folder as a root, without its parent", async () => {
    await seed(day);
    await seed(secret);
    const library = await folders.listSharedLibrary(viewer);
    expect(library.folders.map(({ id, parentId, role }) => ({ id, parentId, role }))).toEqual(
      expect.arrayContaining([
        { id: trip, parentId: null, role: "viewer" },
        { id: day, parentId: trip, role: "viewer" },
      ]),
    );
    expect(library.folders).toHaveLength(2);
    expect(library.assets).toHaveLength(1);
    expect(library.assets[0].addedBy).toBe("Share test owner");
    expect(JSON.stringify(library)).not.toContain(secret);
    expect(await folders.listSharedLibrary(stranger)).toEqual({ folders: [], assets: [] });
  });

  it("gives a contributed file to the folder's owner, on the owner's storage", async () => {
    const { id } = await upload(editor, day);
    const saved = await row(id);
    expect(saved).toMatchObject({ ownerId: owner, uploaderId: editor, folderId: day, status: "ready" });
    expect(storage.put).toEqual([expect.stringMatching(new RegExp(`^users/${owner}/assets/`))]);
    expect(await used(owner)).toBe(PNG.byteLength);
    expect(await used(editor)).toBe(0);

    const [mine] = await assetsServer.listAssetsForUser(owner);
    expect(mine.addedBy).toBe("Share test editor");
    expect(await canRead(editor, id)).toBe(true);
  });

  it("refuses uploads from viewers and strangers, and when the owner's storage is full", async () => {
    await expect(upload(viewer, trip)).rejects.toMatchObject({ status: 403 });
    await expect(upload(stranger, trip)).rejects.toMatchObject({ status: 404 });
    await expect(upload(editor, secret)).rejects.toMatchObject({ status: 404 });
    await expect(upload(editor, trip, randomUUID())).rejects.toMatchObject({ code: "FOREIGN_FOLDER_DOCUMENT" });

    await db.update(schema.users).set({ storageQuotaOverrideBytes: 1 }).where(orm.eq(schema.users.id, owner));
    await expect(upload(editor, trip)).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
      message: "The folder owner's storage is full.",
    });
    expect(await used(owner)).toBe(0);
  });

  async function startLarge(userId: string, folderId: string) {
    storage.size = LARGE;
    const head = Buffer.alloc(uploads.DIRECT_UPLOAD_HEAD_BYTES);
    PNG.copy(head);
    storage.head = head;
    return uploads.startDirectUpload({
      user: {
        id: userId,
        storageUsedBytes: 0,
        storageQuotaBytes: 1e9,
        unrestrictedUploadsAllowed: false,
      } as Parameters<typeof uploads.startDirectUpload>[0]["user"],
      filename: "big.png",
      sizeBytes: storage.size,
      declaredMimeType: "image/png",
      head,
      documentId: null,
      shareLinkId: null,
      destination: await folders.requireUploadDestination(userId, folderId),
    });
  }

  it("checks a large upload's folder again when it completes", async () => {
    const kept = await startLarge(editor, trip);
    expect(await used(owner)).toBe(storage.size);
    await uploads.completeDirectUpload({ userId: editor, uploadId: kept.uploadId });
    expect(await row(kept.uploadId)).toMatchObject({ status: "ready", ownerId: owner, uploaderId: editor });

    const refused = await startLarge(editor, trip);
    await sharing.removeFolderMember({ userId: owner, folderId: trip, memberId: editor });
    await expect(uploads.completeDirectUpload({ userId: editor, uploadId: refused.uploadId })).rejects.toMatchObject({
      status: 404,
    });
    expect((await row(refused.uploadId)).status).toBe("failed");
    expect(await used(owner)).toBe(storage.size);

    await share(editor, "editor");
    const cancelled = await startLarge(editor, trip);
    await uploads.abortDirectUpload({ userId: editor, uploadId: cancelled.uploadId });
    expect(await used(owner)).toBe(storage.size);
    expect(await used(editor)).toBe(0);
  });

  it("lets an editor organize inside the share but never touch its edges", async () => {
    const photo = await seed(trip);
    const evening = await mkdir("Evening", day, editor);
    await folders.renameAssetFolder({ userId: editor, folderId: day, name: "Day one" });
    await folders.moveAssetItems({ userId: editor, assetIds: [photo], folderIds: [], targetFolderId: evening });
    await folders.moveAssetItems({ userId: editor, assetIds: [], folderIds: [evening], targetFolderId: trip });
    expect((await row(photo)).folderId).toBe(evening);
    const [made] = await db.select().from(schema.assetFolders).where(orm.eq(schema.assetFolders.id, evening));
    expect(made).toMatchObject({ ownerId: owner, parentId: trip });

    const ownerOnly = { status: 403, code: "FOLDER_OWNER_ONLY" };
    await expect(folders.renameAssetFolder({ userId: editor, folderId: trip, name: "Mine" })).rejects.toMatchObject(ownerOnly);
    await expect(folders.trashAssetFolder({ userId: editor, folderId: trip })).rejects.toMatchObject(ownerOnly);
    await expect(
      folders.moveAssetItems({ userId: editor, assetIds: [], folderIds: [trip], targetFolderId: day }),
    ).rejects.toMatchObject(ownerOnly);
    // Out of the share, into it from elsewhere, or to a root.
    for (const targetFolderId of [secret, other]) {
      await expect(
        folders.moveAssetItems({ userId: editor, assetIds: [photo], folderIds: [], targetFolderId }),
      ).rejects.toMatchObject({ status: 404 });
    }
    await folders.moveAssetItems({ userId: editor, assetIds: [photo], folderIds: [], targetFolderId: null });
    expect((await row(photo)).folderId).toBe(evening);
    for (const outside of [await seed(secret), await seed(null, editor)]) {
      await expect(
        folders.moveAssetItems({ userId: editor, assetIds: [photo, outside], folderIds: [], targetFolderId: trip }),
      ).rejects.toMatchObject({ code: "MOVE_ACROSS_LIBRARIES" });
    }
    await expect(
      folders.moveAssetItems({ userId: editor, assetIds: [], folderIds: [other], targetFolderId: trip }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await row(photo)).folderId).toBe(evening);
  });

  it("keeps viewers and strangers from changing anything", async () => {
    const photo = await seed(day);
    for (const [who, status] of [[viewer, 403], [stranger, 404]] as const) {
      await expect(mkdir("X", trip, who)).rejects.toMatchObject({ status });
      await expect(folders.renameAssetFolder({ userId: who, folderId: day, name: "X" })).rejects.toMatchObject({ status });
      await expect(folders.trashAssetFolder({ userId: who, folderId: day })).rejects.toMatchObject({ status });
      await expect(
        folders.moveAssetItems({ userId: who, assetIds: [photo], folderIds: [], targetFolderId: trip }),
      ).rejects.toMatchObject({ status });
      await expect(edit(who, photo)).rejects.toMatchObject({ status });
      expect(await assetsServer.trashAssetsForUser({ userId: who, assetIds: [photo] })).toEqual([]);
    }
    expect(await row(photo)).toMatchObject({ folderId: day, status: "ready", displayName: "a.png" });
  });

  it("lets an editor change details but not who sees a file", async () => {
    const photo = await seed(day);
    const saved = await edit(editor, photo, { tags: ["sunset"] });
    expect(saved).toMatchObject({ displayName: "renamed.png", tags: ["sunset"] });
    await expect(edit(editor, photo, { visibility: "public" })).rejects.toMatchObject({ code: "ASSET_OWNER_ONLY" });
    await expect(edit(editor, await seed(secret))).rejects.toMatchObject({ status: 404 });

    const listed = await seed(day, owner, { visibility: "public" });
    await expect(edit(editor, listed)).rejects.toMatchObject({ code: "ASSET_OWNER_ONLY" });
    expect((await row(listed)).visibility).toBe("public");
    for (const target of [{ assetId: photo }, { folderId: day }]) {
      await expect(
        links.upsertShareLink({ userId: editor, target, allowDownload: true, expiresInDays: null }),
      ).rejects.toMatchObject({ status: 404 });
    }
  });

  it("puts what an editor bins in the owner's Bin, for the owner alone to restore or delete", async () => {
    const photo = await seed(day);
    const outside = await seed(secret);
    const mine = await seed(null, editor);
    const binned = await assetsServer.trashAssetsForUser({ userId: editor, assetIds: [photo, outside, mine] });
    expect(new Set(binned.map(({ id }) => id))).toEqual(new Set([photo, mine]));
    expect(await canRead(editor, photo)).toBe(false);
    expect((await assetsServer.listBinAssetsForUser(owner)).map(({ id }) => id)).toEqual([photo]);

    expect(await assetsServer.restoreAssetsForUser({ userId: editor, assetIds: [photo] })).toEqual([]);
    expect(await assetsServer.deleteAssetsForeverForUser({ userId: editor, assetIds: [photo] })).toEqual([]);
    expect(await assetsServer.restoreAssetsForUser({ userId: owner, assetIds: [photo] })).toHaveLength(1);

    await folders.trashAssetFolder({ userId: editor, folderId: day });
    expect((await row(photo)).status).toBe("trashed");
    await expect(folders.restoreAssetFolder({ userId: editor, folderId: day })).rejects.toMatchObject({ status: 404 });
    await expect(folders.deleteAssetFolderForever({ userId: editor, folderId: day })).rejects.toMatchObject({ status: 404 });
    await folders.restoreAssetFolder({ userId: owner, folderId: day });
    expect(await canRead(editor, photo)).toBe(true);
  });

  it("pauses access while the shared folder is binned, and ends it on a move out or removal", async () => {
    const photo = await seed(day);
    await folders.trashAssetFolder({ userId: owner, folderId: trip });
    expect(await canRead(editor, photo)).toBe(false);
    await folders.restoreAssetFolder({ userId: owner, folderId: trip });
    expect(await canRead(editor, photo)).toBe(true);

    await folders.moveAssetItems({ userId: owner, assetIds: [], folderIds: [day], targetFolderId: other });
    expect(await canRead(editor, photo)).toBe(false);
    await folders.moveAssetItems({ userId: owner, assetIds: [], folderIds: [day], targetFolderId: trip });

    await sharing.removeFolderMember({ userId: owner, folderId: trip, memberId: editor });
    expect(await canRead(editor, photo)).toBe(false);
  });

  it("uses the strongest role when folders are shared at two levels", async () => {
    await share(viewer, "editor", day);
    await mkdir("Inside", day, viewer);
    await expect(mkdir("Beside", trip, viewer)).rejects.toMatchObject({ status: 403 });
    // Shared on its own too, but its parent is only viewable.
    await expect(folders.renameAssetFolder({ userId: viewer, folderId: day, name: "X" })).rejects.toMatchObject({
      code: "FOLDER_OWNER_ONLY",
    });
    await share(editor, "viewer", day);
    await folders.renameAssetFolder({ userId: editor, folderId: day, name: "Still an editor" });
  });

  it("lets only the owner manage people, and a member leave", async () => {
    for (const who of [editor, viewer, stranger]) {
      await expect(sharing.getFolderSharing(who, trip)).rejects.toMatchObject({ status: 404 });
      await expect(
        sharing.shareFolderWith({ userId: who, folderId: trip, target: { userId: stranger }, role: "editor" }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(sharing.setJoinLink({ userId: who, folderId: trip, change: { role: "editor" } })).rejects.toMatchObject({
        status: 404,
      });
    }
    await expect(sharing.removeFolderMember({ userId: editor, folderId: trip, memberId: viewer })).rejects.toMatchObject({
      status: 404,
    });
    await sharing.removeFolderMember({ userId: viewer, folderId: trip, memberId: viewer });
    const { members } = await sharing.getFolderSharing(owner, trip);
    expect(members.map((member) => [member.userId, member.role])).toEqual([[editor, "editor"]]);
    expect(Object.keys(members[0])).not.toContain("email");

    await sharing.shareFolderWith({
      userId: owner,
      folderId: trip,
      target: { query: `@share_${stranger.slice(0, 8)}` },
      role: "viewer",
    });
    expect((await sharing.getFolderSharing(owner, trip)).members).toHaveLength(2);
    await expect(share(owner, "editor")).rejects.toMatchObject({ code: "ALREADY_OWNER" });
  });

  it("joins through a link that removal replaces, never lowering a role", async () => {
    const link = async () => (await sharing.getFolderSharing(owner, trip)).joinLink!.path.replace("/join/", "");
    await sharing.setJoinLink({ userId: owner, folderId: trip, change: { role: "viewer" } });
    const first = await link();
    expect(await sharing.joinFolder(stranger, first)).toBe(trip);
    await sharing.joinFolder(editor, first);
    const roles = async () =>
      Object.fromEntries((await sharing.getFolderSharing(owner, trip)).members.map((m) => [m.userId, m.role]));
    expect(await roles()).toMatchObject({ [stranger]: "viewer", [editor]: "editor" });

    await sharing.setJoinLink({ userId: owner, folderId: trip, change: { role: "editor" } });
    expect(await link()).toBe(first);
    await sharing.joinFolder(stranger, first);
    expect((await roles())[stranger]).toBe("editor");
    // A join link is not a view link.
    expect(await links.resolveShareToken(first)).toBeNull();

    await sharing.removeFolderMember({ userId: owner, folderId: trip, memberId: stranger });
    await expect(sharing.joinFolder(stranger, first)).rejects.toMatchObject({ status: 404 });
    const second = await link();
    expect(second).not.toBe(first);

    await folders.trashAssetFolder({ userId: owner, folderId: trip });
    expect(await sharing.resolveJoinToken(second)).toBeNull();
    await folders.restoreAssetFolder({ userId: owner, folderId: trip });
    await db.update(schema.users).set({ bannedAt: new Date() }).where(orm.eq(schema.users.id, owner));
    expect(await sharing.resolveJoinToken(second)).toBeNull();
    await db.update(schema.users).set({ bannedAt: null }).where(orm.eq(schema.users.id, owner));

    await sharing.setJoinLink({ userId: owner, folderId: trip, change: "off" });
    await expect(sharing.joinFolder(stranger, second)).rejects.toMatchObject({ status: 404 });
    expect((await sharing.getFolderSharing(owner, trip)).joinLink).toBeNull();
  });

  it("counts and marks what is shared on both sides", async () => {
    expect((await links.listSharedTargetsForUser(owner)).peopleFolderIds).toEqual([trip]);
    expect(await links.countSharedForUser(owner)).toBe(1);
    expect(await links.countSharedForUser(viewer)).toBe(1);
    expect(await links.countSharedForUser(stranger)).toBe(0);
  });
});
