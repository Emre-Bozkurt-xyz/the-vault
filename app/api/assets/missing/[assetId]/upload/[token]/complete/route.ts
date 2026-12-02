import { NextResponse } from "next/server";

import { assetErrorResponse } from "@/server/asset-route-errors";
import { completeAssetRestore, enforceRestoreRateLimit } from "@/server/asset-restore";
import { requireAssetUser } from "@/server/assets";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ assetId: string; token: string }> };

/**
 * Writes the restored file under the asset's own key (only if that key is
 * still empty), verifies it against the record, and resets its thumbnails.
 */
export async function POST(_request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    enforceRestoreRateLimit(user.id, "complete");
    const { assetId, token } = await context.params;
    const restored = await completeAssetRestore({ userId: user.id, assetId, token });

    return NextResponse.json({ restored });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
