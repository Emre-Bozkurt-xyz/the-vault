import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { isUserActiveById } from "@/server/authz";
import { listFriendsForUser } from "@/server/friends-data";

export const dynamic = "force-dynamic";

/**
 * The signed-in user's friends, as the share pickers list them (document
 * sharing, folder settings). They refetch it on the `friends` live topic
 * (`useLiveFriends`, docs/29_LIVE_UPDATES_PLAN.md §2.3), so a friendship
 * accepted or ended elsewhere reaches an open picker.
 */
export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId || !(await isUserActiveById(userId))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const friends = await listFriendsForUser(userId);
  return NextResponse.json({ friends }, { headers: { "Cache-Control": "no-store" } });
}
