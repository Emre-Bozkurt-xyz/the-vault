import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";

import { localEnv, sql } from "./db";

/**
 * The local bucket (SeaweedFS), for specs that check or clean up what the app
 * stored. `localBucket` is false for anything but a localhost bucket, so a
 * spec can skip itself rather than ever touch production storage, and every
 * function here refuses to run without it.
 */

const env = localEnv();
const endpoint = env.R2_ENDPOINT ?? "";
export const bucketName = env.R2_BUCKET ?? "";

export const localBucket = (() => {
  try {
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(endpoint).hostname) && bucketName !== "";
  } catch {
    return false;
  }
})();

let s3: S3Client | null = null;

function bucket() {
  if (!localBucket) throw new Error("Not a localhost bucket: the e2e suite never touches any other storage.");
  return (s3 ??= new S3Client({
    region: "auto",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: env.R2_ACCESS_KEY_ID ?? "", secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? "" },
  }));
}

// The suite's one database handle (`./db`), re-exported for the asset specs.
export { sql };

export async function listKeys(prefix: string) {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await bucket().send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: prefix, ContinuationToken: token }));
    for (const object of page.Contents ?? []) if (object.Key) keys.push(object.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

export async function deleteKeys(keys: string[]) {
  for (const key of keys) await bucket().send(new DeleteObjectCommand({ Bucket: bucketName, Key: key }));
}

/** Size in bytes of one object, or null when it is not in the bucket. */
export async function objectSize(key: string) {
  const page = await bucket().send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: key }));
  return page.Contents?.find((object) => object.Key === key)?.Size ?? null;
}

/**
 * Removes everything stored for these users (`users/<id>/…`: originals,
 * renditions, unfinished uploads). Does nothing without a localhost bucket.
 */
export async function deleteUserObjects(userIds: string[]) {
  if (!localBucket) return;
  for (const id of userIds) {
    // A user id is a UUID; anything else would make the prefix too wide.
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`Not a user id: ${id}`);
    await deleteKeys(await listKeys(`users/${id}/`));
  }
}
