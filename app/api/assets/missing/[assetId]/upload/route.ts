import { NextResponse } from "next/server";

import { assetErrorResponse } from "@/server/asset-route-errors";
import { enforceRestoreRateLimit, startAssetRestore } from "@/server/asset-restore";
import { DIRECT_UPLOAD_HEAD_BYTES } from "@/server/asset-uploads";
import { AssetError, requireAssetUser } from "@/server/assets";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ assetId: string }> };

/**
 * Starts restoring one missing file: multipart `{ head, size, replace? }`, where `head`
 * is the file's first bytes (up to 64 KiB). Refused before anything is
 * written unless the asset is the caller's, its file is really missing, the
 * size equals the original's and the head is the same kind of file. With
 * `replace=1` ("Restore from a file") the size and format may differ, within
 * the same kind, the upload limits and the owner's quota.
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    enforceRestoreRateLimit(user.id, "start");
    const { assetId } = await context.params;

    const formData = await request.formData().catch(() => null);
    const head = formData?.get("head");
    const sizeText = formData?.get("size");
    const sizeBytes = typeof sizeText === "string" && /^\d{1,13}$/.test(sizeText) ? Number(sizeText) : NaN;

    if (!(head instanceof Blob) || head.size === 0 || head.size > DIRECT_UPLOAD_HEAD_BYTES || !Number.isSafeInteger(sizeBytes)) {
      throw new AssetError("Send the file's size and first bytes.", 400, "BAD_REQUEST");
    }

    const plan = await startAssetRestore({
      userId: user.id,
      assetId,
      sizeBytes,
      head: Buffer.from(await head.arrayBuffer()),
      replace: formData?.get("replace") === "1",
    });

    return NextResponse.json(plan, { status: 201 });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
