import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { isUserActiveById } from "@/server/authz";
import { listWorkspacePublicDocuments } from "@/server/public-documents-feed";

export const dynamic = "force-dynamic";

/**
 * The signed-in viewer's list of public documents, in the workspace's shape
 * (`WorkspacePublicDocumentItem`, metadata only). The gallery and search panels
 * refetch it on the `public` live topic (`useLivePublicDocuments`,
 * docs/29_LIVE_UPDATES_PLAN.md §2.3). Only public documents are listed; the
 * viewer only decides `stats.viewerHasLiked`.
 */
export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId || !(await isUserActiveById(userId))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const documents = await listWorkspacePublicDocuments(userId);
  return NextResponse.json({ documents }, { headers: { "Cache-Control": "no-store" } });
}
