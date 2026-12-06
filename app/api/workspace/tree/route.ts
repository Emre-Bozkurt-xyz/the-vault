import { auth } from "@/auth";
import { isUserActiveById } from "@/server/authz";
import { loadWorkspaceTree } from "@/server/workspace-tree";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The signed-in user's whole file tree (docs/29_LIVE_UPDATES_PLAN.md §2.5):
 * the same lists the workspace layout renders first, for the live tree's
 * resync after a reconnect, a large change or a settings change.
 */
export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId || !(await isUserActiveById(userId))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  return Response.json(await loadWorkspaceTree(userId), {
    headers: { "Cache-Control": "no-store" },
  });
}
