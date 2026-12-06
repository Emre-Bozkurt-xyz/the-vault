import { auth } from "@/auth";
import { isUserActiveById } from "@/server/authz";
import {
  loadWorkspaceTreeItems,
  parseWorkspaceTreeItemQuery,
} from "@/server/workspace-tree";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Some items of the signed-in user's file tree, as they see them now
 * (docs/29_LIVE_UPDATES_PLAN.md §2.1): `?docs=<ids>&folders=<ids>`,
 * comma-separated uuids, at most 200 of each. The response has the tree's
 * shape; an id the user cannot see (deleted, moved out of reach, unshared)
 * is simply absent, and the client drops it.
 */
export async function GET(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId || !(await isUserActiveById(userId))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const ids = parseWorkspaceTreeItemQuery(new URL(request.url).searchParams);

  if (!ids) {
    return Response.json({ error: "Invalid ids" }, { status: 400 });
  }

  return Response.json(await loadWorkspaceTreeItems(userId, ids), {
    headers: { "Cache-Control": "no-store" },
  });
}
