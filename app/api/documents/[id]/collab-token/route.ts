import { NextResponse } from "next/server";
import { z } from "zod";

import { auth } from "@/auth";
import { verifyEmbedSessionToken } from "@/lib/embed-session-token";
import { issueCollabToken } from "@/server/collab-tokens";

export const runtime = "nodejs";

const paramsSchema = z.object({ id: z.string().uuid() });
const bodySchema = z.object({ shareLinkId: z.string().uuid().nullish() }).nullish();

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST`: a fresh collaboration token for this document, so an editor left
 * open past its token's four hours can reconnect after a sleep or a network
 * drop instead of staying "disconnected" until the page is reloaded.
 *
 * Identity is the Vault session cookie, or, for the Den embed editor (no
 * cookie), its embed session bearer token, which must name this document.
 * Either way edit access is derived again (`issueCollabToken`). Anything that
 * fails is the same 404, as for every private document route.
 */
export async function POST(request: Request, context: RouteContext) {
  const parsed = paramsSchema.safeParse(await context.params);

  if (!parsed.success) {
    return notFound();
  }

  const documentId = parsed.data.id;
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null;
  let userId: string | null = null;
  let shareLinkId: string | null = null;

  if (bearer) {
    const payload = verifyEmbedSessionToken(bearer);
    if (!payload || payload.documentId !== documentId) return notFound();
    userId = payload.vaultUserId;
  } else {
    const session = await auth();
    userId = session?.user?.id ?? null;
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    shareLinkId = body.success ? (body.data?.shareLinkId ?? null) : null;
  }

  if (!userId) {
    return notFound();
  }

  const token = await issueCollabToken({ userId, documentId, shareLinkId });

  if (!token) {
    return notFound();
  }

  return NextResponse.json({ token }, { headers: { "Cache-Control": "no-store" } });
}

function notFound() {
  return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
}
