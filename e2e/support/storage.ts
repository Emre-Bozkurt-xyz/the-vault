import { readFileSync } from "node:fs";

import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import postgres from "postgres";

/**
 * The local bucket (SeaweedFS) and database, for specs that check or clean up
 * what the app stored. `localBucket` is false for anything but a localhost
 * bucket, so a spec can skip itself rather than ever touch production storage.
 */

function readEnv() {
  const file = readFileSync(".env.local", "utf8");
  const env: Record<string, string> = {};
  for (const line of file.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) env[match[1]] = match[2].trim().replace(/^"|"$/g, "");
  }
  return { ...env, ...process.env } as Record<string, string | undefined>;
}

const env = readEnv();
const endpoint = env.R2_ENDPOINT ?? "";
export const bucketName = env.R2_BUCKET ?? "";

export const localBucket = (() => {
  try {
    return ["localhost", "127.0.0.1", "::1"].includes(new URL(endpoint).hostname) && bucketName !== "";
  } catch {
    return false;
  }
})();

const s3 = localBucket
  ? new S3Client({
      region: "auto",
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: env.R2_ACCESS_KEY_ID ?? "", secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? "" },
    })
  : null;

export const sql = postgres(env.DATABASE_URL ?? "postgres://vault:vault@localhost:5432/vault", {
  max: 1,
  onnotice: () => {},
});

export async function listKeys(prefix: string) {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await s3!.send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: prefix, ContinuationToken: token }));
    for (const object of page.Contents ?? []) if (object.Key) keys.push(object.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

export async function deleteKeys(keys: string[]) {
  for (const key of keys) await s3!.send(new DeleteObjectCommand({ Bucket: bucketName, Key: key }));
}

/** Size in bytes of one object, or null when it is not in the bucket. */
export async function objectSize(key: string) {
  const page = await s3!.send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: key }));
  return page.Contents?.find((object) => object.Key === key)?.Size ?? null;
}
