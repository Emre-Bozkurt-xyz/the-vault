import { NextResponse } from "next/server";
import { z } from "zod";

import { assetErrorResponse, readJsonBody } from "@/server/asset-route-errors";
import { enforceRestoreRateLimit, presignAssetRestoreParts } from "@/server/asset-restore";
import { MAX_PART_URLS_PER_REQUEST } from "@/server/asset-uploads";
import { AssetError, requireAssetUser } from "@/server/assets";

export const runtime = "nodejs";

const bodySchema = z.object({
  partNumbers: z.array(z.number().int().positive()).min(1).max(MAX_PART_URLS_PER_REQUEST),
});

type RouteContext = { params: Promise<{ assetId: string; token: string }> };

/** Presigned PUT URLs for parts of the caller's own restore upload. */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    enforceRestoreRateLimit(user.id, "parts");
    const { assetId, token } = await context.params;
    const parsed = bodySchema.safeParse(await readJsonBody(request));

    if (!parsed.success) {
      throw new AssetError("Request between 1 and 50 parts.", 400, "BAD_PARTS");
    }

    const parts = await presignAssetRestoreParts({
      userId: user.id,
      assetId,
      token,
      partNumbers: parsed.data.partNumbers,
    });

    return NextResponse.json({ parts });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
