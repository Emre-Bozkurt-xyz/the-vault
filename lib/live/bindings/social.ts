import type { LiveBinding } from "@/lib/live/bindings";
import { subscribeLiveTopic } from "@/lib/live/bus";
import { liveKeys } from "@/lib/live/query-keys";

/**
 * The social topics (docs/29_LIVE_UPDATES_PLAN.md §2.3): `public` (something
 * public was published, unpublished or changed) refetches the public-document
 * list, `friends` (a request or friendship changed) the friends list. Only
 * views that are showing refetch; the rest are marked stale. Server-rendered
 * pages (`/gallery`, the friends page) follow the same
 * topics through `LiveRouteRefresh`.
 */
export const socialBinding: LiveBinding = (queryClient) => {
  const offPublic = subscribeLiveTopic("public", () => {
    void queryClient.invalidateQueries({ queryKey: liveKeys.publicDocuments() });
  });
  const offFriends = subscribeLiveTopic("friends", () => {
    void queryClient.invalidateQueries({ queryKey: liveKeys.friends() });
  });

  return () => {
    offPublic();
    offFriends();
  };
};
