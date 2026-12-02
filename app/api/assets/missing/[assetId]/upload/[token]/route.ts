import { NextResponse } from "next/server";

import { assetErrorResponse } from "@/server/asset-route-errors";
import { abortAssetRestore, enforceRestoreRateLimit } from "@/server/asset-restore";
import { requireAssetUser } from "@/server/assets";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ assetId: string; token: string }> };

/** Abandons an unfinished restore upload. Idempotent; never deletes a file. */
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    enforceRestoreRateLimit(user.id, "abort");
    const { assetId, token } = await context.params;
    await abortAssetRestore({ userId: user.id, assetId, token });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
