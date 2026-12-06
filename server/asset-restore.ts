import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { assetFolders, assets, users, type AssetKind } from "@/db/schema";
import { folderPath } from "@/lib/asset-folders";
import { RENDITION_NAMES, renditionKey } from "@/lib/asset-renditions";
import {
  RESTORABLE_ASSET_STATUSES,
  diffMissingAssets,
  isRestorableKey,
  renditionResetAfterRestore,
  restoredTypeMatches,
  userAssetPrefix,
  type MissingAsset,
} from "@/lib/asset-restore";
import { ASSET_LIMITS } from "@/lib/config/asset-limits";
import { checkRateLimit } from "@/lib/rate-limit";
import { partsCoverFile, planMultipartUpload } from "@/lib/upload-limits";
import { publishAssetsChanged } from "@/server/asset-live";
import { scheduleRenditionsAfterUpload } from "@/server/asset-renditions";
import {
  abortMultipart,
  completeMultipart,
  deleteObject,
  getObjectState,
  hashObject,
  listObjectKeys,
  listParts,
  presignPart,
  readObjectHead,
  startMultipart,
} from "@/server/asset-restore-storage";
import { DIRECT_UPLOAD_HEAD_BYTES, MAX_PART_URLS_PER_REQUEST } from "@/server/asset-uploads";
import { AssetError, classifyAssetBytes } from "@/server/assets";
import { getDeploymentId, readBucketDeploymentId } from "@/server/bucket-identity";
import { effectiveStorageQuotaSql } from "@/server/user-tiers";

/**
 * "Restore missing files" (incident 2026-12-02: every bucket object deleted,
 * every asset row intact). The owner uploads their own copy of a file and it
 * goes back under the asset's existing `storage_key`, so ids, names, folders,
 * embeds and share links all work again without edits.
 *
 * It reuses the direct-upload machinery (browser PUTs parts straight to the
 * bucket with presigned URLs, then a verifying "complete"), with these rules:
 *
 * - Owner only. The asset must be the caller's, `ready` or `trashed`, not
 *   deleted, with its key inside the caller's own `users/<id>/assets/`
 *   prefix. Anything else answers the same 404.
 * - Never overwrite: the key must have no object (HEAD → 404) when the upload
 *   starts, when part URLs are presigned, and again, under a per-asset lock,
 *   immediately before the one write a restore makes (CompleteMultipartUpload).
 *   Presigned part URLs cannot create or replace an object on their own.
 * - Never delete anything, except the object this restore has just written
 *   when it fails verification, and then only if a fresh HEAD still shows the
 *   ETag that write returned.
 * - Verification: stored size equals `size_bytes` exactly, the first bytes
 *   classify (`classifyAssetBytes`) to the same kind and format family, and,
 *   when the row has a SHA-256 (single-request uploads), the whole object
 *   hashes to it.
 * - Quota, ownership, visibility, ids, names and folders are never touched.
 *   Afterwards only the rendition columns are reset, so thumbnails and video
 *   posters (derived from the bytes, deleted along with them) are made again.
 *
 * "Restore from a file" (`replace: true`, one asset at a time from its
 * Details panel) is for copies that no longer match: a re-saved screenshot, a
 * re-exported photo. Everything above holds (missing files only, never
 * overwrite, never delete) except that the file need not be the same size or
 * format: it must still be the same kind (an image for an image) and within
 * the upload limits. Once it has landed and been verified, the row takes its
 * size, format and checksum, its dimensions are cleared, the owner's storage
 * use changes by the size difference (refused past their quota), and
 * renditions are made again. Names, folders, sharing and ids still stay.
 *
 * The multipart upload's state is the bucket's own (its UploadId), handed to
 * the browser inside an HMAC-signed token bound to the user and the asset (and,
 * for a replacement, its size), so no schema change is needed and a token
 * can't be replayed against another asset. The lock is in-process: Vault runs
 * as a single app instance.
 */

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_CONTEXT = "vault-asset-restore:v1:";
// `<uploadId>.<mac>` restores the original; `<uploadId>.<size>.<mac>` is a
// replacement, whose size is not the row's and so travels signed.
const tokenPattern = /^[A-Za-z0-9_-]{1,2048}(?:\.\d{1,13})?\.[A-Za-z0-9_-]{22}$/;

export type RestorePlan = { token: string; partSizeBytes: number; partCount: number };

export type RestoreOutcome = {
  id: string;
  kind: string;
  /** Whether thumbnails/posters were reset so they are made again. */
  renditionsReset: boolean;
  /** A different file stood in ("Restore from a file"): size and format updated. */
  replaced: boolean;
};

function notFound() {
  return new AssetError("File not found.", 404, "ASSET_NOT_FOUND");
}

function alreadyPresent() {
  return new AssetError(
    "This file already has its contents, so nothing was changed.",
    409,
    "ALREADY_PRESENT",
  );
}

// ---------------------------------------------------------------------------
// Finding missing files
// ---------------------------------------------------------------------------

/**
 * The caller's `ready` and `trashed` assets whose original is not in the
 * bucket, newest first. One paginated listing of the user's own prefix, then
 * a set difference (`diffMissingAssets`).
 */
export async function listMissingAssetsForUser(userId: string): Promise<MissingAsset[]> {
  const rows = await db
    .select({
      id: assets.id,
      storageKey: assets.storageKey,
      displayName: assets.displayName,
      originalFilename: assets.originalFilename,
      sizeBytes: assets.sizeBytes,
      kind: assets.kind,
      mimeType: assets.mimeType,
      folderId: assets.folderId,
      status: assets.status,
      createdAt: assets.createdAt,
    })
    .from(assets)
    .where(
      and(
        eq(assets.ownerId, userId),
        inArray(assets.status, [...RESTORABLE_ASSET_STATUSES]),
        isNull(assets.deletedAt),
      ),
    )
    .orderBy(desc(assets.createdAt));

  if (rows.length === 0) return [];

  const prefix = userAssetPrefix(userId);
  const present = await listObjectKeys(prefix);
  const { missing, outsidePrefix } = diffMissingAssets(rows, present, prefix);

  if (outsidePrefix.length > 0) {
    console.warn("[asset-restore] assets stored outside their owner's prefix were skipped", {
      userId,
      count: outsidePrefix.length,
    });
  }
  if (missing.length === 0) return [];

  // Every folder, Bin included: a binned file may sit in a binned folder.
  const folders = await db
    .select({ id: assetFolders.id, parentId: assetFolders.parentId, name: assetFolders.name })
    .from(assetFolders)
    .where(eq(assetFolders.ownerId, userId));

  return missing.map((row) => {
    const path = folderPath(folders, row.folderId).map((folder) => folder.name);
    return {
      id: row.id,
      displayName: row.displayName,
      originalFilename: row.originalFilename,
      sizeBytes: row.sizeBytes,
      kind: row.kind,
      mimeType: row.mimeType,
      folderId: row.folderId,
      folderPath: path.length > 0 ? path.join(" / ") : null,
      status: row.status as MissingAsset["status"],
      createdAt: row.createdAt.toISOString(),
    };
  });
}

// ---------------------------------------------------------------------------
// The restore upload
// ---------------------------------------------------------------------------

type RestorableAsset = NonNullable<Awaited<ReturnType<typeof loadRestorableAsset>>>;

/** The caller's own asset, in a status that should have bytes, or null. */
async function loadRestorableAsset(userId: string, assetId: string) {
  if (!uuidPattern.test(assetId)) return null;

  const [row] = await db
    .select({
      id: assets.id,
      ownerId: assets.ownerId,
      storageKey: assets.storageKey,
      originalFilename: assets.originalFilename,
      sizeBytes: assets.sizeBytes,
      kind: assets.kind,
      mimeType: assets.mimeType,
      detectedMimeType: assets.detectedMimeType,
      fileExtension: assets.fileExtension,
      status: assets.status,
      checksumSha256: assets.checksumSha256,
      renditionStatus: assets.renditionStatus,
      renditionVersion: assets.renditionVersion,
    })
    .from(assets)
    .where(
      and(
        eq(assets.id, assetId),
        eq(assets.ownerId, userId),
        inArray(assets.status, [...RESTORABLE_ASSET_STATUSES]),
        isNull(assets.deletedAt),
      ),
    )
    .limit(1);

  if (!row) return null;
  // Defence in depth: a restore only ever writes inside the caller's prefix.
  if (row.ownerId !== userId || !isRestorableKey(row.storageKey, userAssetPrefix(userId))) return null;
  if (!Number.isSafeInteger(row.sizeBytes) || row.sizeBytes <= 0 || row.sizeBytes > ASSET_LIMITS.maxUploadBytes) {
    return null;
  }
  return row;
}

async function requireRestorableAsset(userId: string, assetId: string) {
  const asset = await loadRestorableAsset(userId, assetId);
  if (!asset) throw notFound();
  return asset;
}

/** Refuses unless the key has no object right now. */
/**
 * Refuses to write into a bucket whose deployment marker names another
 * database (server/bucket-identity.ts). A bucket with no marker yet is fine:
 * production writes its marker on the first cleanup run after deploy, and
 * restores must work before that.
 */
async function requireOwnBucket() {
  const [bucketDeploymentId, deploymentId] = await Promise.all([
    readBucketDeploymentId(),
    getDeploymentId(),
  ]);
  if (bucketDeploymentId !== null && bucketDeploymentId !== deploymentId) {
    throw new AssetError(
      "This storage bucket belongs to a different Vault deployment, so nothing was restored.",
      409,
      "FOREIGN_BUCKET",
    );
  }
}

async function requireKeyEmpty(key: string) {
  let state;
  try {
    state = await getObjectState(key);
  } catch (error) {
    console.error("[asset-restore] could not check storage", { key, error });
    throw new AssetError("Storage is not answering. Try again shortly.", 503, "STORAGE_UNAVAILABLE");
  }
  if (state.exists) throw alreadyPresent();
}

/**
 * Whether bytes classify to the same kind of file the row records. The size
 * cap is not re-applied (the row's size was accepted at upload and is checked
 * exactly elsewhere), hence the head's own length as `sizeBytes`.
 */
async function headMatchesRecord(asset: RestorableAsset, head: Buffer) {
  if (head.byteLength === 0) return false;
  try {
    const detected = await classifyAssetBytes({
      head,
      sizeBytes: head.byteLength,
      filename: asset.originalFilename,
      // A `file` row was stored under the any-type grant; its bytes are
      // served only as a sandboxed download, so restoring them grants nothing.
      allowAnyFileType: asset.kind === "file",
    });
    return restoredTypeMatches(asset, detected);
  } catch (error) {
    if (error instanceof AssetError) return false;
    throw error;
  }
}

/** What a token carries: the bucket's upload, and a replacement's size. */
type RestoreTarget = { uploadId: string; replaceSizeBytes: number | null };

function signToken(userId: string, assetId: string, target: RestoreTarget) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set.");
  const replace = target.replaceSizeBytes === null ? "" : `:replace:${target.replaceSizeBytes}`;
  const mac = createHmac("sha256", secret)
    .update(`${TOKEN_CONTEXT}${userId.toLowerCase()}:${assetId.toLowerCase()}:${target.uploadId}${replace}`)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
  const size = target.replaceSizeBytes === null ? "" : `.${target.replaceSizeBytes}`;
  return `${Buffer.from(target.uploadId, "utf8").toString("base64url")}${size}.${mac}`;
}

/** What a token holds, if this user signed it for this asset. */
function readToken(token: unknown, userId: string, assetId: string): RestoreTarget {
  if (typeof token !== "string" || !tokenPattern.test(token)) throw notFound();
  const segments = token.split(".");
  const uploadId = Buffer.from(segments[0], "base64url").toString("utf8");
  if (!uploadId) throw notFound();
  const replaceSizeBytes = segments.length === 3 ? Number(segments[1]) : null;
  if (replaceSizeBytes !== null && !(Number.isSafeInteger(replaceSizeBytes) && replaceSizeBytes > 0)) {
    throw notFound();
  }
  const target = { uploadId, replaceSizeBytes };
  const expected = Buffer.from(signToken(userId, assetId, target));
  const given = Buffer.from(token);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw notFound();
  return target;
}

const KIND_ARTICLE: Record<AssetKind, string> = {
  image: "an image",
  video: "a video",
  pdf: "a PDF",
  file: "a file",
};

function replacementTypeMismatch(kind: AssetKind) {
  return new AssetError(
    kind === "file"
      ? "This isn't the same kind of file as the original."
      : `The original is ${KIND_ARTICLE[kind]}, and this file isn't.`,
    415,
    "TYPE_MISMATCH",
  );
}

/**
 * What a replacement's bytes are, when they may stand in for `asset`: the
 * same kind (an image for an image) within the upload limits for that kind.
 * The format may differ (a PNG for a JPEG); the row takes the new one.
 */
async function classifyReplacement(asset: RestorableAsset, head: Buffer, sizeBytes: number) {
  let detected;
  try {
    detected = await classifyAssetBytes({
      head,
      sizeBytes,
      filename: asset.originalFilename,
      allowAnyFileType: asset.kind === "file",
    });
  } catch (error) {
    if (error instanceof AssetError && error.code !== "FILE_TOO_LARGE") throw replacementTypeMismatch(asset.kind);
    throw error;
  }
  if (detected.kind !== asset.kind) throw replacementTypeMismatch(asset.kind);
  return detected;
}

/** Refuses up front when growing by `deltaBytes` would pass the owner's quota. */
async function requireStorageRoom(userId: string, deltaBytes: number) {
  if (deltaBytes <= 0) return;
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), sql`${users.storageUsedBytes} + ${deltaBytes} <= ${effectiveStorageQuotaSql()}`))
    .limit(1);
  if (!row) throw new AssetError("Storage quota exceeded.", 413, "QUOTA_EXCEEDED");
}

/**
 * Starts restoring one asset from a file of `sizeBytes` whose first bytes are
 * `head`. Refuses before anything is written when the head is not the same
 * kind of file or the key already has an object, and also when restoring the
 * original and the size differs from the row, or when a replacement
 * (`replace`) is over the upload limits or the owner's quota.
 */
export async function startAssetRestore(input: {
  userId: string;
  assetId: string;
  sizeBytes: number;
  head: Buffer;
  /** "Restore from a file": any size and format of the same kind. */
  replace?: boolean;
}): Promise<RestorePlan> {
  const asset = await requireRestorableAsset(input.userId, input.assetId);
  const replace = input.replace === true;
  const sizeBytes = replace ? input.sizeBytes : asset.sizeBytes;

  if (replace) {
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
      throw new AssetError("Choose a non-empty file.", 400, "EMPTY_FILE");
    }
    if (sizeBytes > ASSET_LIMITS.maxUploadBytes) {
      throw new AssetError("File is too large.", 413, "FILE_TOO_LARGE");
    }
  } else if (input.sizeBytes !== asset.sizeBytes) {
    throw new AssetError("This file is a different size from the original.", 422, "SIZE_MISMATCH");
  }
  if (input.head.byteLength !== Math.min(DIRECT_UPLOAD_HEAD_BYTES, sizeBytes)) {
    throw new AssetError("Upload header does not match the file size.", 400, "BAD_HEAD");
  }

  let contentType = asset.kind === "file" ? "application/octet-stream" : asset.mimeType;
  if (replace) {
    const detected = await classifyReplacement(asset, input.head, sizeBytes);
    if (asset.kind !== "file") contentType = detected.mimeType;
    await requireStorageRoom(input.userId, sizeBytes - asset.sizeBytes);
  } else if (!(await headMatchesRecord(asset, input.head))) {
    throw new AssetError("This isn't the same type of file as the original.", 415, "TYPE_MISMATCH");
  }

  await requireOwnBucket();
  await requireKeyEmpty(asset.storageKey);

  const uploadId = await startMultipart(asset.storageKey, contentType);
  const plan = planMultipartUpload(sizeBytes);
  const token = signToken(input.userId, asset.id, { uploadId, replaceSizeBytes: replace ? sizeBytes : null });
  return { token, ...plan };
}

/** Presigned PUT URLs for some parts of the caller's restore upload. */
export async function presignAssetRestoreParts(input: {
  userId: string;
  assetId: string;
  token: string;
  partNumbers: number[];
}) {
  const asset = await requireRestorableAsset(input.userId, input.assetId);
  const { uploadId, replaceSizeBytes } = readToken(input.token, input.userId, asset.id);
  const { partCount } = planMultipartUpload(replaceSizeBytes ?? asset.sizeBytes);
  const unique = [...new Set(input.partNumbers)];

  if (unique.length === 0 || unique.length > MAX_PART_URLS_PER_REQUEST) {
    throw new AssetError("Request between 1 and 50 parts.", 400, "BAD_PARTS");
  }
  if (unique.some((part) => !Number.isInteger(part) || part < 1 || part > partCount)) {
    throw new AssetError("Part number out of range.", 400, "BAD_PARTS");
  }

  await requireKeyEmpty(asset.storageKey);

  return Promise.all(
    unique.map(async (partNumber) => ({
      partNumber,
      url: await presignPart({ key: asset.storageKey, uploadId, partNumber }),
    })),
  );
}

/**
 * Finishes a restore: checks the parts, re-checks the key is still empty,
 * writes the object (the only write), verifies it, and resets renditions.
 * Serialized per asset, so two completes can never race onto one key.
 */
export async function completeAssetRestore(input: {
  userId: string;
  assetId: string;
  token: string;
}): Promise<RestoreOutcome> {
  const outcome = await withAssetLock(input.assetId.toLowerCase(), async () => {
    const asset = await requireRestorableAsset(input.userId, input.assetId);
    const { uploadId, replaceSizeBytes } = readToken(input.token, input.userId, asset.id);
    const replace = replaceSizeBytes !== null;
    const sizeBytes = replaceSizeBytes ?? asset.sizeBytes;
    const key = asset.storageKey;
    const plan = planMultipartUpload(sizeBytes);
    const abandon = () => abortMultipart({ key, uploadId }).catch(() => undefined);

    let parts;
    try {
      parts = await listParts({ key, uploadId });
    } catch (error) {
      if (error instanceof Error && (error.name === "NoSuchUpload" || error.name === "NotFound")) {
        throw new AssetError("Upload not found.", 404, "UPLOAD_NOT_FOUND");
      }
      throw error;
    }
    if (!partsCoverFile(parts, { ...plan, sizeBytes })) {
      await abandon();
      throw new AssetError("Upload is incomplete.", 409, "UPLOAD_INCOMPLETE");
    }

    try {
      await requireKeyEmpty(key);
    } catch (error) {
      await abandon();
      throw error;
    }

    let writtenEtag: string | null;
    try {
      writtenEtag = await completeMultipart({ key, uploadId, parts });
    } catch (error) {
      // The response can fail after the write landed. The key was empty a
      // moment ago under this lock, so an object there now is this write:
      // verify it like any other (and remove it if it fails).
      const landed = await getObjectState(key).catch(() => null);
      if (!landed?.exists) {
        await abandon();
        throw error;
      }
      writtenEtag = landed.etag;
    }
    // From here on the object at `key` is the one this restore wrote.
    let ownEtag = writtenEtag;
    let replaced = false;

    try {
      const stored = await getObjectState(key);
      if (!stored.exists) {
        throw new AssetError("The upload did not land. Try again.", 502, "RESTORE_NOT_STORED");
      }
      ownEtag = writtenEtag ?? stored.etag;
      if (stored.sizeBytes !== sizeBytes) {
        throw new AssetError(
          replace
            ? "The stored file is a different size from the one chosen."
            : "The stored file is a different size from the original.",
          422,
          "SIZE_MISMATCH",
        );
      }

      const head = await readObjectHead(key, Math.min(DIRECT_UPLOAD_HEAD_BYTES, sizeBytes));
      if (replace) {
        const detected = await classifyReplacement(asset, head, sizeBytes);
        const checksum = await hashObject(key);
        const mimeType = asset.kind === "file" ? asset.mimeType : detected.mimeType;
        const identical =
          asset.checksumSha256?.toLowerCase() === checksum &&
          sizeBytes === asset.sizeBytes &&
          mimeType === asset.mimeType;
        if (!identical) {
          // The row takes the new file's facts. A vanished row (Bin purge) or
          // a full quota throws here, and the write is removed below.
          await applyReplacement(input.userId, asset, {
            sizeBytes,
            checksum,
            mimeType,
            detectedMimeType: asset.kind === "file" ? asset.detectedMimeType : detected.detectedMimeType,
            fileExtension: asset.kind === "file" ? asset.fileExtension : detected.extension,
          });
          replaced = true;
        }
      } else {
        if (!(await headMatchesRecord(asset, head))) {
          throw new AssetError("This isn't the same type of file as the original.", 415, "TYPE_MISMATCH");
        }
        if (asset.checksumSha256 && (await hashObject(key)) !== asset.checksumSha256.toLowerCase()) {
          throw new AssetError(
            "This file's contents differ from the original, so it was not used.",
            422,
            "CHECKSUM_MISMATCH",
          );
        }
      }

      if (!replaced) {
        // Deleted for good while the upload ran (Bin purge): nothing references it.
        const current = await loadRestorableAsset(input.userId, asset.id);
        if (!current || current.storageKey !== key) throw notFound();
      }
    } catch (error) {
      const removed = await removeOwnWrite(key, ownEtag);
      if (!removed && error instanceof AssetError) {
        throw new AssetError(
          `${error.message} The uploaded copy could not be removed; ask an admin to check it.`,
          error.status,
          error.code,
        );
      }
      throw error;
    }

    // The bytes are back and verified; a failure past this point must not
    // report the restore as failed (stale thumbnails also heal on request).
    if (replaced) {
      // applyReplacement reset the renditions along with the rest of the row.
      if (asset.kind === "image" && asset.status === "ready") scheduleRenditionsAfterUpload(asset.id);
      return { id: asset.id, kind: asset.kind, renditionsReset: true, replaced: true };
    }
    let renditionsReset = false;
    try {
      renditionsReset = await resetDerivedFromBytes(asset);
    } catch (error) {
      console.error("[asset-restore] restored, but could not reset renditions", { assetId: asset.id, error });
    }
    return { id: asset.id, kind: asset.kind, renditionsReset, replaced: false };
  });

  // Tiles stop saying "File missing"; a replacement also changes size and quota.
  await publishAssetsChanged({ ownerIds: [input.userId], ids: [outcome.id] });
  return outcome;
}

/** Abandons the caller's unfinished restore upload. Never deletes an object. */
export async function abortAssetRestore(input: { userId: string; assetId: string; token: string }) {
  const asset = await requireRestorableAsset(input.userId, input.assetId);
  const { uploadId } = readToken(input.token, input.userId, asset.id);
  await abortMultipart({ key: asset.storageKey, uploadId }).catch(() => undefined);
}

function sameEtag(a: string | null, b: string | null) {
  const clean = (value: string | null) => value?.replace(/^W\//, "").replaceAll('"', "") ?? null;
  return clean(a) !== null && clean(a) === clean(b);
}

/**
 * The single delete a restore may make: the object it just wrote, only while
 * the key still holds exactly that object. Resolves whether it was removed.
 */
async function removeOwnWrite(key: string, etag: string | null) {
  if (!etag) {
    console.error("[asset-restore] verification failed but the write's ETag is unknown; left in place", { key });
    return false;
  }
  try {
    const now = await getObjectState(key);
    if (!now.exists) return true;
    if (!sameEtag(now.etag, etag)) {
      console.error("[asset-restore] key changed after the write; not deleting", { key });
      return false;
    }
    await deleteObject(key);
    return true;
  } catch (error) {
    console.error("[asset-restore] could not remove a failed restore", { key, error });
    return false;
  }
}

/**
 * Points the row at a replacement's bytes, in one transaction: the owner's
 * storage use changes by the size difference (refused past the quota), and
 * the row takes the new size, format and checksum. Dimensions, `taken_at` and
 * duration described the old bytes, so they are cleared and renditions reset;
 * making renditions (or the video poster) fills them in again. Matches only
 * the row as it was read (same key and size, still restorable), so a Bin
 * purge or another change during the upload refuses instead.
 */
async function applyReplacement(
  userId: string,
  asset: RestorableAsset,
  next: { sizeBytes: number; checksum: string; mimeType: string; detectedMimeType: string; fileExtension: string },
) {
  await db.transaction(async (tx) => {
    const deltaBytes = next.sizeBytes - asset.sizeBytes;
    if (deltaBytes !== 0) {
      const changed = await tx
        .update(users)
        .set({
          storageUsedBytes:
            deltaBytes > 0
              ? sql`${users.storageUsedBytes} + ${deltaBytes}`
              : sql`greatest(${users.storageUsedBytes} - ${-deltaBytes}, 0)`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(users.id, userId),
            deltaBytes > 0 ? sql`${users.storageUsedBytes} + ${deltaBytes} <= ${effectiveStorageQuotaSql()}` : undefined,
          ),
        )
        .returning({ id: users.id });
      if (changed.length === 0) throw new AssetError("Storage quota exceeded.", 413, "QUOTA_EXCEEDED");
    }

    const updated = await tx
      .update(assets)
      .set({
        sizeBytes: next.sizeBytes,
        checksumSha256: next.checksum,
        mimeType: next.mimeType,
        detectedMimeType: next.detectedMimeType,
        fileExtension: next.fileExtension,
        width: null,
        height: null,
        takenAt: null,
        durationMs: null,
        renditionStatus: "none",
        renditionVersion: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(assets.id, asset.id),
          eq(assets.ownerId, userId),
          eq(assets.storageKey, asset.storageKey),
          eq(assets.sizeBytes, asset.sizeBytes),
          inArray(assets.status, [...RESTORABLE_ASSET_STATUSES]),
          isNull(assets.deletedAt),
        ),
      )
      .returning({ id: assets.id });
    if (updated.length === 0) throw notFound();
  });
}

/**
 * Renditions are derived from the bytes. Unless they are `ready` and both of
 * their objects verifiably exist, reset them to `none` (version null): images
 * then render again (scheduled now for live images, otherwise on the first
 * request or the daily backfill), and videos lose their dead poster URL, so the
 * viewer's poster capture or the server's ffmpeg fallback runs again. Width,
 * height, `taken_at` and duration (EXIF/measured metadata) are left as stored.
 */
async function resetDerivedFromBytes(asset: RestorableAsset) {
  let present = false;
  if (asset.renditionStatus === "ready" && asset.renditionVersion !== null) {
    const version = asset.renditionVersion;
    try {
      const states = await Promise.all(
        RENDITION_NAMES.map((name) =>
          getObjectState(renditionKey({ ownerId: asset.ownerId, assetId: asset.id, version, name })),
        ),
      );
      present = states.every((state) => state.exists);
    } catch {
      present = false;
    }
  }

  const patch = renditionResetAfterRestore(asset, present);
  if (!patch) return false;

  await db
    .update(assets)
    .set(patch)
    .where(and(eq(assets.id, asset.id), inArray(assets.status, [...RESTORABLE_ASSET_STATUSES])));

  if (asset.kind === "image" && asset.status === "ready") {
    scheduleRenditionsAfterUpload(asset.id);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Rate limits (per user, per minute)
// ---------------------------------------------------------------------------

/**
 * Generous enough for a library of thousands restored three at a time; the
 * listing is the expensive one (a full bucket listing of the user's prefix).
 */
const RESTORE_RATE_LIMITS = {
  list: 20,
  start: 240,
  parts: 600,
  complete: 240,
  abort: 240,
} as const;

export type RestoreAction = keyof typeof RESTORE_RATE_LIMITS;

export function enforceRestoreRateLimit(userId: string, action: RestoreAction) {
  const result = checkRateLimit(`asset-restore:${action}:${userId}`, RESTORE_RATE_LIMITS[action], 60_000);
  if (!result.ok) {
    throw new AssetError("Too many requests. Wait a minute and try again.", 429, "RATE_LIMITED");
  }
}

// ---------------------------------------------------------------------------
// Per-asset lock (one app instance; survives dev module reloads)
// ---------------------------------------------------------------------------

const lockKey = Symbol.for("vault.assetRestore.locks");
const locks: Map<string, Promise<void>> =
  ((globalThis as Record<symbol, unknown>)[lockKey] as Map<string, Promise<void>>) ??
  ((globalThis as Record<symbol, unknown>)[lockKey] = new Map<string, Promise<void>>());

async function withAssetLock<T>(assetId: string, run: () => Promise<T>): Promise<T> {
  const previous = locks.get(assetId) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => mine);
  locks.set(assetId, tail);
  await previous;
  try {
    return await run();
  } finally {
    release();
    if (locks.get(assetId) === tail) locks.delete(assetId);
  }
}
