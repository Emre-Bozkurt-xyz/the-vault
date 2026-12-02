import {
  isReferencedRenditionKey,
  type RenditionOwnerRecord,
} from "@/lib/asset-renditions";

/**
 * Pure parts of the daily asset cleanup (`server/asset-maintenance.ts`), kept
 * here so the rules that decide what gets deleted are unit-tested.
 */

/** Everything Vault writes to the bucket lives under this prefix. */
export const ASSET_KEY_PREFIX = "users/";

/**
 * The object in which a bucket records the Vault deployment it belongs to
 * (`{ "deploymentId": "<deployment_settings.deployment_id>" }`). Outside
 * `ASSET_KEY_PREFIX`, so no cleanup ever lists it as an orphan.
 */
export const BUCKET_MARKER_KEY = "system/vault-deployment.json";

/**
 * A manual orphan deletion may remove at most this share of the bucket (or
 * `ORPHAN_DELETE_SMALL_BUCKET_LIMIT` objects, whichever is larger) in one go.
 * Anything bigger means the database and the bucket do not describe each
 * other: on 2026-12-02 a cleanup run against the wrong database deleted 287 of
 * 287 files.
 */
export const ORPHAN_DELETE_MAX_SHARE = 0.1;
export const ORPHAN_DELETE_SMALL_BUCKET_LIMIT = 20;

export type AssetMaintenanceResult = {
  /**
   * Assets deleted for good because they sat in the Bin past the retention
   * period. Absent on results stored before the Bin existed.
   */
  binPurged?: number;
  /** Deleted/failed asset rows removed after the retention period. */
  purgedRows: number;
  /** Bucket objects examined under `ASSET_KEY_PREFIX`. */
  scannedObjects: number;
  /**
   * Missing thumbnails/display copies generated for older images. Absent on
   * results stored before renditions existed.
   */
  renditionsGenerated?: number;
  /**
   * Objects removed because no asset references them. Always 0 for runs since
   * 2026-12-02: the daily cleanup only reports orphans (`orphanObjects`) and
   * deleting them is a separate, guarded admin action.
   */
  deletedObjects: number;
  /** Orphans whose delete failed. */
  failedDeletes: number;
  /** Objects no asset references (older than the grace period), reported only. */
  orphanObjects?: number;
  /** Their total size in bytes. */
  orphanBytes?: number;
  durationMs: number;
  trigger: "schedule" | "manual";
  /** Set when the run stopped early (e.g. storage unreachable). */
  error?: string;
};

/**
 * Bucket keys safe to delete: under Vault's prefix, not referenced by any
 * asset whose bytes must survive (`ready`, `pending`, or `trashed` — see
 * `REFERENCED_ASSET_STATUSES`), and older than the grace period. The grace
 * period covers any write that lands between listing the bucket and reading
 * the database, and anything a human is mid-way through restoring.
 */
export function selectOrphanKeys(input: {
  objects: { key: string; lastModified: Date | null }[];
  /** Original object keys of every asset whose bytes must survive. */
  referencedKeys: ReadonlySet<string>;
  /**
   * The same assets by id, for their renditions (`users/<owner>/renditions/…`):
   * a rendition survives only at the version its asset records as ready.
   */
  liveRenditions: ReadonlyMap<string, RenditionOwnerRecord>;
  now: Date;
  graceMs: number;
}) {
  const cutoff = input.now.getTime() - input.graceMs;

  return input.objects
    .filter(
      (object) =>
        object.key.startsWith(ASSET_KEY_PREFIX) &&
        !input.referencedKeys.has(object.key) &&
        !isReferencedRenditionKey(object.key, input.liveRenditions) &&
        object.lastModified !== null &&
        object.lastModified.getTime() < cutoff,
    )
    .map((object) => object.key);
}

export type OrphanDeletionCheck = { ok: true } | { ok: false; reason: string };

/**
 * Whether a manual orphan deletion may go ahead. Every rule must pass; each
 * refusal says why, and nothing is deleted.
 *
 * - The bucket must carry this database's deployment marker: a database
 *   pointed at another deployment's bucket sees every one of its files as an
 *   orphan.
 * - The database must reference something in the bucket, unless it is empty.
 * - The count must be the one the admin reviewed (`expectedCount`).
 * - It may not remove more than `ORPHAN_DELETE_MAX_SHARE` of the bucket (or
 *   `ORPHAN_DELETE_SMALL_BUCKET_LIMIT` objects in a small one).
 */
export function checkOrphanDeletion(input: {
  bucketDeploymentId: string | null;
  databaseDeploymentId: string;
  /** Objects listed under `ASSET_KEY_PREFIX`. */
  scannedObjects: number;
  /** Listed objects that some asset row references. */
  referencedObjects: number;
  orphanCount: number;
  expectedCount: number;
}): OrphanDeletionCheck {
  if (input.bucketDeploymentId === null) {
    return {
      ok: false,
      reason:
        "This bucket has no Vault deployment marker, so Vault cannot tell that it belongs to this database. Nothing was deleted.",
    };
  }
  if (input.bucketDeploymentId !== input.databaseDeploymentId) {
    return {
      ok: false,
      reason:
        "This bucket belongs to a different Vault deployment than this database. Nothing was deleted.",
    };
  }
  if (input.orphanCount !== input.expectedCount) {
    return {
      ok: false,
      reason: `The number of orphaned files changed since you reviewed it (${input.orphanCount}, not ${input.expectedCount}). Review it again. Nothing was deleted.`,
    };
  }
  if (input.orphanCount === 0) {
    return { ok: true };
  }
  if (input.referencedObjects === 0) {
    return {
      ok: false,
      reason:
        "No file in this bucket belongs to any asset in this database, which means they do not belong together. Nothing was deleted.",
    };
  }
  const limit = Math.max(
    ORPHAN_DELETE_SMALL_BUCKET_LIMIT,
    Math.floor(input.scannedObjects * ORPHAN_DELETE_MAX_SHARE),
  );
  if (input.orphanCount > limit) {
    return {
      ok: false,
      reason: `This would delete ${input.orphanCount} of ${input.scannedObjects} files, more than the ${limit} a single cleanup may remove. Check the database and the bucket belong together. Nothing was deleted.`,
    };
  }
  return { ok: true };
}
