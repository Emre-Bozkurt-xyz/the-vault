import "server-only";

import { and, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { assets, deploymentSettings } from "@/db/schema";
import { binPurgeCutoff } from "@/lib/asset-lifecycle";
import {
  ASSET_KEY_PREFIX,
  checkOrphanDeletion,
  selectOrphanKeys,
  type AssetMaintenanceResult,
} from "@/lib/asset-maintenance";
import { isReferencedRenditionKey } from "@/lib/asset-renditions";
import { ASSET_LIMITS } from "@/lib/config/asset-limits";
import { deleteAssetObject, listAssetObjects } from "@/lib/storage/r2";
import { purgeExpiredBinFolders } from "@/server/asset-folders";
import { purgeExpiredBinAssets } from "@/server/assets";
import { backfillRenditions } from "@/server/asset-renditions";
import { assetMaintenanceOptedIn } from "@/server/asset-maintenance-scheduler";
import { readBucketDeploymentId, verifyBucketIdentity } from "@/server/bucket-identity";

/**
 * Daily asset cleanup. First it checks that the bucket belongs to this
 * database (`verifyBucketIdentity`); if not, it stops before touching storage.
 * Then it:
 *
 * 1. empties the Bin of anything binned more than `binRetentionDays` ago:
 *    deleted for good, bytes removed, quota released (`purgeExpiredBinAssets`).
 *    This is the ONLY automatic deletion of stored files: the owner chose to
 *    delete each of these;
 * 2. hard-deletes `deleted`/`failed` rows past `deletedAssetRetentionDays`
 *    (database rows only; their tags, links and view counts cascade);
 * 3. lists the bucket under `users/` and REPORTS objects no asset row
 *    references (`orphanObjects`, `orphanBytes`). It never deletes them: on
 *    2026-12-02 this step, run by a production build on a laptop whose
 *    database did not match the bucket, deleted every live file. Removing
 *    orphans is `deleteOrphanedAssetObjects`, an admin action with its own
 *    guards; then
 * 4. renders thumbnails for images that have none yet (older uploads, or all
 *    of them after a version bump), a bounded batch per run.
 *
 * A lease on the `deployment_settings` row keeps it to one process at a time;
 * scheduled runs also skip unless the last run is ~a day old.
 */

const RUN_EVERY_MS = 23 * 60 * 60 * 1000;
const LEASE_MS = 60 * 60 * 1000;
const DELETE_CONCURRENCY = 8;
/** Bin purge batch size, and how many batches one run may take. */
const BIN_PURGE_BATCH = 200;
const BIN_PURGE_MAX_BATCHES = 50;
/** Rendition backfill: images per run, and the most time it may take. */
const RENDITION_BACKFILL_LIMIT = 300;
const RENDITION_BACKFILL_MS = 10 * 60 * 1000;

export async function runAssetMaintenance(input: {
  trigger: AssetMaintenanceResult["trigger"];
  now?: Date;
}): Promise<AssetMaintenanceResult | null> {
  const now = input.now ?? new Date();

  if (!(await claimLease(now, input.trigger === "manual"))) {
    return null;
  }

  const startedAt = Date.now();
  const result: AssetMaintenanceResult = {
    binPurged: 0,
    renditionsGenerated: 0,
    purgedRows: 0,
    scannedObjects: 0,
    deletedObjects: 0,
    failedDeletes: 0,
    durationMs: 0,
    trigger: input.trigger,
  };

  try {
    // Nothing below may touch storage unless the bucket is this database's.
    // Only the production server (ASSET_MAINTENANCE=on) claims an unmarked one.
    const identity = await verifyBucketIdentity({ claimIfMissing: assetMaintenanceOptedIn() });
    if (!identity.ok) {
      result.error = identity.reason;
    } else {
      result.binPurged = await purgeExpiredBin(now);
      result.purgedRows = await purgeExpiredRows(now);

      const scan = await scanOrphans(now);
      result.scannedObjects = scan.scannedObjects;
      result.orphanObjects = scan.orphans.length;
      result.orphanBytes = scan.orphans.reduce((sum, object) => sum + (object.size ?? 0), 0);

      result.renditionsGenerated = await backfillRenditions({
        limit: RENDITION_BACKFILL_LIMIT,
        deadline: Date.now() + RENDITION_BACKFILL_MS,
      });
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : "Asset maintenance failed.";
    console.error("[asset-maintenance] run failed", error);
  }

  result.durationMs = Date.now() - startedAt;

  await db
    .update(deploymentSettings)
    .set({
      assetMaintenanceStartedAt: null,
      assetMaintenanceRanAt: now,
      assetMaintenanceResult: result,
    })
    .where(sql`${deploymentSettings.id}`);

  return result;
}

export async function getAssetMaintenanceStatus() {
  const [row] = await db
    .select({
      ranAt: deploymentSettings.assetMaintenanceRanAt,
      startedAt: deploymentSettings.assetMaintenanceStartedAt,
      result: deploymentSettings.assetMaintenanceResult,
    })
    .from(deploymentSettings)
    .limit(1);

  return row ?? { ranAt: null, startedAt: null, result: null };
}

/**
 * Takes the run lease unless another run holds a fresh one. Scheduled runs
 * additionally require the last run to be ~a day old; manual runs do not.
 */
async function claimLease(now: Date, force: boolean) {
  await db.insert(deploymentSettings).values({ id: true }).onConflictDoNothing();

  const leaseFree = or(
    isNull(deploymentSettings.assetMaintenanceStartedAt),
    lt(deploymentSettings.assetMaintenanceStartedAt, new Date(now.getTime() - LEASE_MS)),
  );
  const due = force
    ? undefined
    : or(
        isNull(deploymentSettings.assetMaintenanceRanAt),
        lt(deploymentSettings.assetMaintenanceRanAt, new Date(now.getTime() - RUN_EVERY_MS)),
      );

  const claimed = await db
    .update(deploymentSettings)
    .set({ assetMaintenanceStartedAt: now })
    .where(and(sql`${deploymentSettings.id}`, leaseFree, due))
    .returning({ id: deploymentSettings.id });

  return claimed.length > 0;
}

/**
 * Deletes for good whatever sat in the Bin past its retention. Bounded per run
 * so one huge Bin cannot hold the lease for hours; the rest goes tomorrow.
 */
async function purgeExpiredBin(now: Date) {
  const cutoff = binPurgeCutoff(now);
  let total = 0;

  for (let batch = 0; batch < BIN_PURGE_MAX_BATCHES; batch += 1) {
    const purged = await purgeExpiredBinAssets({ cutoff, limit: BIN_PURGE_BATCH });
    total += purged.length;
    if (purged.length < BIN_PURGE_BATCH) break;
  }

  // Folder rows go after their assets (binned together, same `trashed_at`).
  await purgeExpiredBinFolders(cutoff);

  return total;
}

async function purgeExpiredRows(now: Date) {
  const cutoff = new Date(
    now.getTime() - ASSET_LIMITS.deletedAssetRetentionDays * 24 * 60 * 60 * 1000,
  );

  // Failed uploads carry no `deleted_at`; they ended at `updated_at`.
  const purged = await db
    .delete(assets)
    .where(
      and(
        inArray(assets.status, ["deleted", "failed"]),
        // Raw fragments bypass Drizzle's column mapping, so the driver gets
        // the bound value as-is: send text and cast, never a Date.
        sql`coalesce(${assets.deletedAt}, ${assets.updatedAt}) < ${cutoff.toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: assets.id });

  return purged.length;
}

/**
 * Lists the bucket and works out which objects no asset row references, in
 * ANY status (a `deleted` or `failed` row still protects its bytes until the
 * row itself is purged), older than the grace period.
 */
async function scanOrphans(now: Date) {
  // List first, then read references: an asset row is always inserted before
  // its object is written, so no listed original can be missing from the read.
  const objects = await listAssetObjects(ASSET_KEY_PREFIX);
  const rows = await db
    .select({
      id: assets.id,
      ownerId: assets.ownerId,
      storageKey: assets.storageKey,
      renditionStatus: assets.renditionStatus,
      renditionVersion: assets.renditionVersion,
    })
    .from(assets);
  const referencedKeys = new Set(rows.map((row) => row.storageKey));
  const liveRenditions = new Map(rows.map((row) => [row.id, row]));
  const orphanKeys = new Set(
    selectOrphanKeys({
      objects,
      referencedKeys,
      liveRenditions,
      now,
      graceMs: ASSET_LIMITS.orphanGraceMs,
    }),
  );
  const referencedObjects = objects.filter(
    (object) =>
      referencedKeys.has(object.key) || isReferencedRenditionKey(object.key, liveRenditions),
  ).length;

  return {
    scannedObjects: objects.length,
    referencedObjects,
    orphans: objects.filter((object) => orphanKeys.has(object.key)),
  };
}

export type OrphanDeletionOutcome =
  | { ok: true; deleted: number; failed: number }
  | { ok: false; reason: string };

/**
 * Deletes objects no asset references, for an admin who has reviewed the
 * count (`expectedCount`, from the last cleanup report). Refuses unless the
 * bucket carries this database's deployment marker, the count is unchanged,
 * and it stays within `ORPHAN_DELETE_MAX_SHARE` of the bucket
 * (`checkOrphanDeletion`). Never runs on a schedule and never claims a bucket.
 */
export async function deleteOrphanedAssetObjects(input: {
  expectedCount: number;
  now?: Date;
}): Promise<OrphanDeletionOutcome> {
  const now = input.now ?? new Date();

  if (!(await claimLease(now, true))) {
    return { ok: false, reason: "A cleanup is already running. Try again in a few minutes." };
  }

  try {
    const identity = await verifyBucketIdentity({ claimIfMissing: false });
    if (!identity.ok) return { ok: false, reason: identity.reason };

    const bucketDeploymentId = await readBucketDeploymentId();
    const scan = await scanOrphans(now);
    const check = checkOrphanDeletion({
      bucketDeploymentId,
      databaseDeploymentId: identity.deploymentId,
      scannedObjects: scan.scannedObjects,
      referencedObjects: scan.referencedObjects,
      orphanCount: scan.orphans.length,
      expectedCount: input.expectedCount,
    });
    if (!check.ok) return check;

    let deleted = 0;
    let failed = 0;
    for (let index = 0; index < scan.orphans.length; index += DELETE_CONCURRENCY) {
      const batch = scan.orphans.slice(index, index + DELETE_CONCURRENCY);
      const settled = await Promise.allSettled(
        batch.map((object) => deleteAssetObject(object.key)),
      );
      for (const outcome of settled) {
        if (outcome.status === "fulfilled") deleted += 1;
        else failed += 1;
      }
    }
    console.info("[asset-maintenance] orphan deletion", { deleted, failed });
    return { ok: true, deleted, failed };
  } finally {
    await db
      .update(deploymentSettings)
      .set({ assetMaintenanceStartedAt: null })
      .where(sql`${deploymentSettings.id}`);
  }
}
