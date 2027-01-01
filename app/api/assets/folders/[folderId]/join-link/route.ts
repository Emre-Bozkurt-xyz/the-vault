import { NextResponse } from "next/server";
import { z } from "zod";

import { SHARED_FOLDER_ROLES } from "@/lib/asset-folders";
import { getFolderSharing, setJoinLink } from "@/server/asset-folder-sharing";
import { assetErrorResponse, readJsonBody } from "@/server/asset-route-errors";
import { AssetError, requireAssetUser } from "@/server/assets";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ folderId: string }> };

const changeSchema = z.union([
  z.object({ role: z.enum(SHARED_FOLDER_ROLES) }).strict(),
  z.object({ replace: z.literal(true) }).strict(),
]);

/** `POST { role }` turns the link on or changes its role; `{ replace: true }` makes a new URL. */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    const { folderId } = await context.params;
    const body = changeSchema.safeParse(await readJsonBody(request));
    if (!body.success) throw new AssetError("Choose a role.", 400, "INVALID_JOIN_LINK");

    await setJoinLink({
      userId: user.id,
      folderId,
      change: "role" in body.data ? { role: body.data.role } : "replace",
    });
    return NextResponse.json(await getFolderSharing(user.id, folderId));
  } catch (error) {
    return assetErrorResponse(error);
  }
}

/** Turns the link off. People who already joined stay. */
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    const { folderId } = await context.params;
    await setJoinLink({ userId: user.id, folderId, change: "off" });
    return NextResponse.json(await getFolderSharing(user.id, folderId));
  } catch (error) {
    return assetErrorResponse(error);
  }
}
