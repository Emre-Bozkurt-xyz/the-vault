"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { publishAssetsChanged } from "@/server/asset-live";
import { requireAdmin } from "@/server/authz";
import {
  TierError,
  createUserTier,
  deleteUserTier,
  listDefaultTierFollowerIds,
  listTierMemberIds,
  setDefaultUserTier,
  setUserTier,
  updateUserTier,
  type TierInput,
} from "@/server/user-tiers";

const TIERS_PATH = "/dashboard/admin/tiers";
const MIB = 1024 * 1024;

const idSchema = z.string().uuid();
const tierFormSchema = z.object({
  name: z.string().trim().min(1).max(40),
  // MiB, capped at 1 TiB like the per-user quota.
  quotaMb: z.coerce.number().int().min(0).max(1024 * 1024),
  unrestricted: z.boolean(),
});

function readTierForm(formData: FormData): TierInput {
  const input = tierFormSchema.parse({
    name: formData.get("name"),
    quotaMb: formData.get("quotaMb"),
    unrestricted: formData.get("unrestricted") === "on",
  });
  return {
    name: input.name,
    storageQuotaBytes: input.quotaMb * MIB,
    unrestrictedUploadsAllowed: input.unrestricted,
  };
}

/** Runs a tier change; a {@link TierError} comes back to the page as `?error=`. */
async function runTierChange(change: () => Promise<unknown>) {
  try {
    await change();
  } catch (error) {
    if (error instanceof TierError) redirect(`${TIERS_PATH}?error=${error.code}`);
    throw error;
  }
  revalidatePath(TIERS_PATH);
  revalidatePath("/dashboard/admin/users");
  revalidatePath("/dashboard/admin/assets");
}

export async function createTierAction(formData: FormData) {
  await requireAdmin();
  const input = readTierForm(formData);
  await runTierChange(() => createUserTier(input));
}

export async function updateTierAction(formData: FormData) {
  await requireAdmin();
  const tierId = idSchema.parse(formData.get("tierId"));
  const input = readTierForm(formData);
  await runTierChange(() => updateUserTier(tierId, input));
  await publishTierChanged(await listTierMemberIds(tierId));
}

export async function setDefaultTierAction(formData: FormData) {
  await requireAdmin();
  const tierId = idSchema.parse(formData.get("tierId"));
  await runTierChange(() => setDefaultUserTier(tierId));
  // Everyone without a tier of their own now follows a different one.
  await publishTierChanged(await listDefaultTierFollowerIds());
}

export async function deleteTierAction(formData: FormData) {
  await requireAdmin();
  const tierId = idSchema.parse(formData.get("tierId"));
  // Read before: the delete moves them to the default tier (`tier_id` null).
  const members = await listTierMemberIds(tierId);
  await runTierChange(() => deleteUserTier(tierId));
  await publishTierChanged(members);
}

/**
 * Tells users whose quota or upload grant a tier change moved: their open
 * asset views refetch storage (docs/29_LIVE_UPDATES_PLAN.md, step 4). Runs
 * after the change commits; a failed change redirected before getting here.
 */
async function publishTierChanged(userIds: string[]) {
  if (userIds.length > 0) await publishAssetsChanged({ ownerIds: userIds });
}

/** Puts a user on a tier; `default` returns them to the default tier. */
export async function setUserTierAction(formData: FormData) {
  await requireAdmin();
  const userId = idSchema.parse(formData.get("userId"));
  const raw = formData.get("tierId");
  const tierId = raw === "default" ? null : idSchema.parse(raw);
  await setUserTier(userId, tierId);
  // Their quota and upload grant changed: open asset views refetch storage.
  await publishTierChanged([userId]);
  revalidatePath("/dashboard/admin/users");
  revalidatePath("/dashboard/admin/assets");
  revalidatePath(TIERS_PATH);
}
