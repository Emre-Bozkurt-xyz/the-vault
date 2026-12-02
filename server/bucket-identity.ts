import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/db";
import { deploymentSettings } from "@/db/schema";
import { BUCKET_MARKER_KEY } from "@/lib/asset-maintenance";
import { getAssetObject, putAssetObject } from "@/lib/storage/r2";

/**
 * Ties the asset bucket to this database (incident 2026-12-02: a database
 * pointed at another deployment's bucket saw every file as an orphan and the
 * cleanup deleted them all). The database has a `deployment_id`; the bucket
 * holds the same id in `BUCKET_MARKER_KEY`. Anything that deletes stored files
 * checks the two first.
 */

export type BucketIdentity =
  | { ok: true; deploymentId: string; claimed: boolean }
  | { ok: false; reason: string };

/** This database's deployment id (the settings row is created on first use). */
export async function getDeploymentId(): Promise<string> {
  await db.insert(deploymentSettings).values({ id: true }).onConflictDoNothing();
  const [row] = await db
    .select({ deploymentId: deploymentSettings.deploymentId })
    .from(deploymentSettings)
    .where(sql`${deploymentSettings.id}`)
    .limit(1);
  if (!row) throw new Error("deployment_settings row is missing");
  return row.deploymentId;
}

/** The deployment id the bucket says it belongs to, or null if it has no marker. */
export async function readBucketDeploymentId(): Promise<string | null> {
  const object = await getAssetObject(BUCKET_MARKER_KEY).catch((error: unknown) => {
    if (error instanceof Error && (error.name === "NoSuchKey" || error.name === "NotFound")) {
      return null;
    }
    throw error;
  });
  const text = await object?.Body?.transformToString();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { deploymentId?: unknown };
    return typeof parsed.deploymentId === "string" ? parsed.deploymentId : null;
  } catch {
    return null;
  }
}

/**
 * Whether the bucket belongs to this database. With `claimIfMissing`, a bucket
 * that has no marker yet is claimed for this database; only the production
 * server does that (`ASSET_MAINTENANCE=on`), on its first cleanup run.
 */
export async function verifyBucketIdentity(options: {
  claimIfMissing: boolean;
}): Promise<BucketIdentity> {
  const deploymentId = await getDeploymentId();
  const bucketDeploymentId = await readBucketDeploymentId();

  if (bucketDeploymentId === deploymentId) {
    return { ok: true, deploymentId, claimed: false };
  }

  if (bucketDeploymentId === null) {
    if (!options.claimIfMissing) {
      return {
        ok: false,
        reason:
          "This bucket has no Vault deployment marker yet. The production server writes one on its first cleanup run; until then nothing is deleted.",
      };
    }
    await putAssetObject({
      key: BUCKET_MARKER_KEY,
      body: Buffer.from(
        JSON.stringify({ deploymentId, claimedAt: new Date().toISOString() }, null, 2),
      ),
      contentType: "application/json",
      cacheControl: "no-store",
    });
    return { ok: true, deploymentId, claimed: true };
  }

  return {
    ok: false,
    reason:
      "This bucket belongs to a different Vault deployment than this database, so nothing in it is deleted.",
  };
}
