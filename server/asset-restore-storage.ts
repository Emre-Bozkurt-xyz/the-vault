import "server-only";

import { createHash } from "node:crypto";

import { CompleteMultipartUploadCommand } from "@aws-sdk/client-s3";

import {
  abortAssetMultipartUpload,
  createAssetMultipartUpload,
  deleteAssetObject,
  getAssetObject,
  getR2Bucket,
  getR2Client,
  headAssetObject,
  listAssetObjects,
  listAssetUploadParts,
  presignAssetUploadPart,
  readAssetObjectHead,
} from "@/lib/storage/r2";

/**
 * The bucket operations "restore missing files" needs, in one thin adapter so
 * `server/asset-restore.ts` holds only rules (and its integration test swaps
 * this module for an in-memory bucket). Everything goes through the shared
 * client in `lib/storage/r2.ts`; the only call made here directly is
 * CompleteMultipartUpload, because a restore needs its ETag back to prove,
 * before it ever deletes anything, that an object is the one it wrote.
 */

export type ObjectState =
  | { exists: false }
  | { exists: true; sizeBytes: number | null; etag: string | null };

/**
 * HEAD: whether an object exists. Only a clean 404 counts as "absent"; any
 * other failure (network, auth, a 5xx) throws, so callers refuse instead of
 * writing on a guess.
 */
export async function getObjectState(key: string): Promise<ObjectState> {
  try {
    const head = await headAssetObject(key);
    return {
      exists: true,
      sizeBytes: typeof head.ContentLength === "number" ? head.ContentLength : null,
      etag: head.ETag ?? null,
    };
  } catch (error) {
    if (isNotFound(error)) return { exists: false };
    throw error;
  }
}

function isNotFound(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (error.name === "NotFound" || error.name === "NoSuchKey") return true;
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return status === 404;
}

/** Every key under `prefix` (paginated ListObjectsV2). */
export async function listObjectKeys(prefix: string) {
  const objects = await listAssetObjects(prefix);
  return new Set(objects.map((object) => object.key));
}

export async function startMultipart(key: string, contentType: string) {
  return createAssetMultipartUpload({ key, contentType });
}

export async function presignPart(input: { key: string; uploadId: string; partNumber: number }) {
  return presignAssetUploadPart({ ...input, expiresInSeconds: 30 * 60 });
}

export async function listParts(input: { key: string; uploadId: string }) {
  return listAssetUploadParts(input);
}

/** Completes the multipart upload and returns the new object's ETag. */
export async function completeMultipart(input: {
  key: string;
  uploadId: string;
  parts: { partNumber: number; etag: string }[];
}) {
  const result = await getR2Client().send(
    new CompleteMultipartUploadCommand({
      Bucket: getR2Bucket(),
      Key: input.key,
      UploadId: input.uploadId,
      MultipartUpload: {
        Parts: input.parts.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
      },
    }),
  );
  return result.ETag ?? null;
}

/** Abandons an unfinished multipart upload. Never touches a finished object. */
export async function abortMultipart(input: { key: string; uploadId: string }) {
  await abortAssetMultipartUpload(input);
}

export async function readObjectHead(key: string, bytes: number) {
  return readAssetObjectHead(key, bytes);
}

/** SHA-256 (hex) of a whole stored object, streamed rather than buffered. */
export async function hashObject(key: string) {
  const object = await getAssetObject(key);
  const hash = createHash("sha256");
  const body = object.Body as AsyncIterable<Uint8Array> | undefined;
  if (!body || typeof body[Symbol.asyncIterator] !== "function") {
    throw new Error("Stored object has no readable body.");
  }
  for await (const chunk of body) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Deletes an object. `server/asset-restore.ts` calls it for exactly one case:
 * the object it has just written failed verification, and a fresh HEAD shows
 * the same ETag the write returned.
 */
export async function deleteObject(key: string) {
  await deleteAssetObject(key);
}
