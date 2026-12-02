import { NextResponse } from "next/server";

import { assetErrorResponse } from "@/server/asset-route-errors";
import { enforceRestoreRateLimit, listMissingAssetsForUser } from "@/server/asset-restore";
import { requireAssetUser } from "@/server/assets";

export const runtime = "nodejs";

/**
 * The signed-in user's own `ready`/`trashed` assets whose file is gone from
 * storage (incident 2026-12-02), for "Restore missing files". Session cookie
 * only: never reachable with an embed token or a share link.
 */
export async function GET() {
  try {
    const user = await requireAssetUser();
    enforceRestoreRateLimit(user.id, "list");
    const missing = await listMissingAssetsForUser(user.id);

    return NextResponse.json({ missing }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
