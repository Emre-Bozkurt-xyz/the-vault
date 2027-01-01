import { NextResponse } from "next/server";
import { z } from "zod";

import { SHARED_FOLDER_ROLES } from "@/lib/asset-folders";
import { checkRateLimit } from "@/lib/rate-limit";
import { getFolderSharing, removeFolderMember, shareFolderWith } from "@/server/asset-folder-sharing";
import { assetErrorResponse, readJsonBody } from "@/server/asset-route-errors";
import { AssetError, requireAssetUser } from "@/server/assets";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ folderId: string }> };

const shareSchema = z
  .object({
    userId: z.string().uuid().optional(),
    query: z.string().trim().min(1).max(200).optional(),
    role: z.enum(SHARED_FOLDER_ROLES),
  })
  .refine((body) => body.userId !== undefined || body.query !== undefined);

/** Who the folder is shared with, and its join link. Owner only. */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    const { folderId } = await context.params;
    return NextResponse.json(await getFolderSharing(user.id, folderId));
  } catch (error) {
    return assetErrorResponse(error);
  }
}

/** `POST { userId | query, role }`: shares with someone, or changes their role. Owner only. */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    const { folderId } = await context.params;
    const body = shareSchema.safeParse(await readJsonBody(request));
    if (!body.success) throw new AssetError("Choose a person and a role.", 400, "INVALID_SHARE");
    // `query` answers whether an exact username or email exists.
    if (!checkRateLimit(`asset-folder-share:${user.id}`, 60, 60_000).ok) {
      throw new AssetError("Too many requests. Try again in a minute.", 429, "RATE_LIMITED");
    }

    const { userId, query, role } = body.data;
    await shareFolderWith({
      userId: user.id,
      folderId,
      target: userId !== undefined ? { userId } : { query: query! },
      role,
    });
    return NextResponse.json(await getFolderSharing(user.id, folderId));
  } catch (error) {
    return assetErrorResponse(error);
  }
}

/** `DELETE ?userId=`: the owner removes someone; without it, a member leaves. */
export async function DELETE(request: Request, context: RouteContext) {
  try {
    const user = await requireAssetUser();
    const { folderId } = await context.params;
    const raw = new URL(request.url).searchParams.get("userId");
    const member = z.string().uuid().safeParse(raw ?? user.id);
    if (!member.success) throw new AssetError("Choose a person.", 400, "INVALID_SHARE");

    await removeFolderMember({ userId: user.id, folderId, memberId: member.data });
    return NextResponse.json(raw === null ? { left: true } : await getFolderSharing(user.id, folderId));
  } catch (error) {
    return assetErrorResponse(error);
  }
}
