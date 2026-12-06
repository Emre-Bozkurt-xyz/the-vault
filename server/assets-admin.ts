"use server";

import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import {
  assets,
  deploymentSettings,
  users,
  type AssetKind,
  type AssetVisibility,
} from "@/db/schema";
import { STORED_ASSET_STATUSES } from "@/lib/asset-lifecycle";
import { uploadLimitMiBSchema } from "@/lib/upload-limits";
import { deleteOrphanedAssetObjects, runAssetMaintenance } from "@/server/asset-maintenance";
import {
  adminDeleteAsset,
  recalculateUserStorage,
} from "@/server/assets";
import { publishAssetsChanged } from "@/server/asset-live";
import { requireAdmin } from "@/server/authz";
import {
  effectiveStorageQuotaSql,
  setUserStorageQuotaOverride,
  toUserAllowance,
  userAllowanceColumns,
  type UserAllowance,
} from "@/server/user-tiers";
import {
  userIdSchema,
} from "@/server/assets-admin-data";

const ADMIN_ASSETS_PATH = "/dashboard/admin/assets";

const assetIdSchema = z.string().uuid();
const searchSchema = z.string().trim().max(120).optional();

const userSortSchema = z
  .enum(["usage_desc", "usage_asc", "quota_desc", "assets_desc", "name_asc"])
  .default("usage_desc");
export type AdminUserStorageSort = z.infer<typeof userSortSchema>;

const minBytesSchema = z.coerce.number().int().min(0).default(0);

export type AssetStorageOverview = {
  totalAssets: number;
  totalBytes: number;
  imageCount: number;
  pdfCount: number;
  videoCount: number;
  fileCount: number;
  publicCount: number;
  privateCount: number;
  totalQuotaBytes: number;
  trackedUsedBytes: number;
  userCount: number;
  usersWithAssets: number;
};

export type AdminUserStorageItem = UserAllowance & {
  id: string;
  name: string | null;
  username: string | null;
  email: string | null;
  storageUsedBytes: number;
  assetCount: number;
  actualBytes: number;
};

export type AdminAssetItem = {
  id: string;
  displayName: string;
  kind: AssetKind;
  mimeType: string;
  sizeBytes: number;
  visibility: AssetVisibility;
  createdAt: Date;
  url: string;
};

export async function getAssetStorageOverview(): Promise<AssetStorageOverview> {
  await requireAdmin();

  const [assetStats] = await db
    .select({
      totalAssets: sql<number>`count(*)::int`,
      totalBytes: sql<number>`coalesce(sum(${assets.sizeBytes}), 0)`,
      imageCount: sql<number>`count(*) filter (where ${assets.kind} = 'image')::int`,
      pdfCount: sql<number>`count(*) filter (where ${assets.kind} = 'pdf')::int`,
      videoCount: sql<number>`count(*) filter (where ${assets.kind} = 'video')::int`,
      fileCount: sql<number>`count(*) filter (where ${assets.kind} = 'file')::int`,
      // A binned asset keeps its stored visibility but is not public.
      publicCount: sql<number>`count(*) filter (where ${assets.visibility} = 'public' and ${assets.status} = 'ready')::int`,
    })
    .from(assets)
    // Stored bytes: live and binned assets (the Bin still counts toward quota).
    .where(and(inArray(assets.status, [...STORED_ASSET_STATUSES]), isNull(assets.deletedAt)));

  const [userStats] = await db
    .select({
      totalQuotaBytes: sql<number>`coalesce(sum(${effectiveStorageQuotaSql()}), 0)`,
      trackedUsedBytes: sql<number>`coalesce(sum(${users.storageUsedBytes}), 0)`,
      userCount: sql<number>`count(*)::int`,
      usersWithAssets: sql<number>`count(*) filter (where ${users.storageUsedBytes} > 0)::int`,
    })
    .from(users);

  const totalAssets = Number(assetStats?.totalAssets ?? 0);
  const publicCount = Number(assetStats?.publicCount ?? 0);

  return {
    totalAssets,
    totalBytes: Number(assetStats?.totalBytes ?? 0),
    imageCount: Number(assetStats?.imageCount ?? 0),
    pdfCount: Number(assetStats?.pdfCount ?? 0),
    videoCount: Number(assetStats?.videoCount ?? 0),
    fileCount: Number(assetStats?.fileCount ?? 0),
    publicCount,
    privateCount: totalAssets - publicCount,
    totalQuotaBytes: Number(userStats?.totalQuotaBytes ?? 0),
    trackedUsedBytes: Number(userStats?.trackedUsedBytes ?? 0),
    userCount: Number(userStats?.userCount ?? 0),
    usersWithAssets: Number(userStats?.usersWithAssets ?? 0),
  };
}

export async function listUserStorageForAdmin(options: {
  query?: string;
  sort?: string;
  minBytes?: number;
}): Promise<AdminUserStorageItem[]> {
  await requireAdmin();

  const query = searchSchema.parse(options.query);
  const sort = userSortSchema.parse(options.sort ?? "usage_desc");
  const minBytes = minBytesSchema.parse(options.minBytes ?? 0);

  const likeQuery = query ? `%${query}%` : null;
  const conditions: SQL[] = [];

  if (likeQuery) {
    const search = or(
      ilike(users.name, likeQuery),
      ilike(users.username, likeQuery),
      ilike(users.email, likeQuery),
    );
    if (search) {
      conditions.push(search);
    }
  }

  if (minBytes > 0) {
    conditions.push(sql`${users.storageUsedBytes} >= ${minBytes}`);
  }

  const assetCount = sql<number>`count(${assets.id}) filter (where ${assets.status} in ('ready', 'trashed') and ${assets.deletedAt} is null)::int`;
  const actualBytes = sql<number>`coalesce(sum(${assets.sizeBytes}) filter (where ${assets.status} in ('ready', 'trashed') and ${assets.deletedAt} is null), 0)`;

  const orderBy =
    sort === "usage_asc"
      ? asc(users.storageUsedBytes)
      : sort === "quota_desc"
        ? desc(effectiveStorageQuotaSql())
        : sort === "assets_desc"
          ? desc(assetCount)
          : sort === "name_asc"
            ? asc(users.name)
            : desc(users.storageUsedBytes);

  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      username: users.username,
      email: users.email,
      storageUsedBytes: users.storageUsedBytes,
      ...userAllowanceColumns(),
      assetCount,
      actualBytes,
    })
    .from(users)
    .leftJoin(assets, eq(assets.ownerId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(users.id)
    .orderBy(orderBy, asc(users.name))
    .limit(100);

  return rows.map((row) => ({
    ...row,
    ...toUserAllowance(row),
    storageUsedBytes: Number(row.storageUsedBytes),
    assetCount: Number(row.assetCount),
    actualBytes: Number(row.actualBytes),
  }));
}

export async function deleteAssetAsAdminAction(formData: FormData) {
  await requireAdmin();
  const assetId = assetIdSchema.parse(formData.get("assetId"));

  await adminDeleteAsset(assetId);

  revalidatePath(ADMIN_ASSETS_PATH);
}

export async function recalcUserStorageAction(formData: FormData) {
  await requireAdmin();
  const userId = userIdSchema.parse(formData.get("userId"));

  await recalculateUserStorage(userId);

  revalidatePath(ADMIN_ASSETS_PATH);
}

// Quota is entered in MiB in the admin UI; cap at 1 TiB to avoid absurd values.
// Blank (or `reset`) clears the user's own quota so the tier's applies again.
const quotaMbSchema = z.coerce.number().int().min(0).max(1024 * 1024);

export async function updateUserQuotaAction(formData: FormData) {
  await requireAdmin();
  const userId = userIdSchema.parse(formData.get("userId"));
  const raw = formData.get("quotaMb");
  const inherit = formData.get("reset") === "1" || raw === null || String(raw).trim() === "";
  const quotaMb = inherit ? null : quotaMbSchema.parse(raw);

  await setUserStorageQuotaOverride(userId, quotaMb === null ? null : quotaMb * 1024 * 1024);
  // The user's storage meter shows the quota.
  await publishAssetsChanged({ ownerIds: [userId] });

  revalidatePath(ADMIN_ASSETS_PATH);
  revalidatePath("/dashboard/admin/users");
}

/**
 * Save the deployment-wide per-upload caps. A blank field resets that cap to
 * the repo default. Applies to the next upload; no restart needed.
 */
export async function updateUploadLimitsAction(formData: FormData) {
  const admin = await requireAdmin();
  const values = {
    imageMaxUploadBytes: uploadLimitMiBSchema.parse(formData.get("imageMaxMiB") ?? ""),
    pdfMaxUploadBytes: uploadLimitMiBSchema.parse(formData.get("pdfMaxMiB") ?? ""),
    videoMaxUploadBytes: uploadLimitMiBSchema.parse(formData.get("videoMaxMiB") ?? ""),
    fileMaxUploadBytes: uploadLimitMiBSchema.parse(formData.get("fileMaxMiB") ?? ""),
    updatedBy: admin.id,
    updatedAt: new Date(),
  };

  await db
    .insert(deploymentSettings)
    .values({ id: true, ...values })
    .onConflictDoUpdate({ target: deploymentSettings.id, set: values });

  revalidatePath(ADMIN_ASSETS_PATH);
}

/**
 * Runs the asset cleanup now (normally daily). Skips silently if a run is
 * already in progress; the panel shows that from the lease timestamp.
 */
export async function runAssetMaintenanceAction() {
  await requireAdmin();
  await runAssetMaintenance({ trigger: "manual" });
  revalidatePath(ADMIN_ASSETS_PATH);
}

export type OrphanCleanupState = { message: string; tone: "ok" | "error" } | null;

const orphanCleanupSchema = z.object({
  expectedCount: z.coerce.number().int().min(0),
  confirm: z.literal("on"),
});

/**
 * Deletes storage objects no asset references, after the admin reviewed the
 * count the last cleanup reported and ticked the confirmation. Every guard in
 * `deleteOrphanedAssetObjects` / `checkOrphanDeletion` still applies.
 */
export async function deleteOrphanedAssetObjectsAction(
  _previous: OrphanCleanupState,
  formData: FormData,
): Promise<OrphanCleanupState> {
  await requireAdmin();
  const parsed = orphanCleanupSchema.safeParse({
    expectedCount: formData.get("expectedCount"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) {
    return { tone: "error", message: "Tick the confirmation first." };
  }
  const outcome = await deleteOrphanedAssetObjects({ expectedCount: parsed.data.expectedCount });
  revalidatePath(ADMIN_ASSETS_PATH);
  if (!outcome.ok) {
    return { tone: "error", message: outcome.reason };
  }
  return {
    tone: outcome.failed > 0 ? "error" : "ok",
    message:
      outcome.failed > 0
        ? `Deleted ${outcome.deleted} orphaned files; ${outcome.failed} could not be deleted.`
        : `Deleted ${outcome.deleted} orphaned files.`,
  };
}
