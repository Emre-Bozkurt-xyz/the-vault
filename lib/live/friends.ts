import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { liveKeys } from "@/lib/live/query-keys";

/** Where the list is refetched from (`app/api/workspace/friends`). */
export const friendsUrl = "/api/workspace/friends";

const friendSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  username: z.string().nullable(),
  email: z.string().nullable(),
  image: z.string().nullable(),
});

/** A friend as the share pickers show one (`listFriendsForUser`'s rows). */
export type LiveFriend = {
  id: string;
  name: string | null;
  username?: string | null;
  email: string | null;
  image?: string | null;
};

const responseSchema = z.object({ friends: z.array(friendSchema) });

export async function fetchFriends(signal?: AbortSignal): Promise<LiveFriend[]> {
  const response = await fetch(friendsUrl, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Friends request failed (${response.status})`);
  return responseSchema.parse(await response.json()).friends;
}

/**
 * The viewer's friends for a share picker, live: refetched when the `friends`
 * topic changes (`lib/live/bindings/social.ts`, docs/29_LIVE_UPDATES_PLAN.md
 * §2.3), so a friendship accepted or ended in another tab or by the other
 * person shows without reloading the document.
 *
 * `initial` is the server-rendered list when the caller has one; it seeds the
 * cache only if nothing holds it yet. Without it (a dialog still loading its
 * data) the hook fetches, and returns `[]` until then. `enabled: false` (a
 * closed dialog) neither fetches nor refetches. Needs `LiveProvider`.
 */
export function useLiveFriends(
  initial?: readonly LiveFriend[],
  { enabled = true }: { enabled?: boolean } = {},
): readonly LiveFriend[] {
  const { data } = useQuery<readonly LiveFriend[]>({
    queryKey: liveKeys.friends(),
    enabled,
    // Every change arrives as a `friends` notice (and a reconnect resyncs the
    // topic), so the list never goes stale on its own: opening another
    // document does not refetch it.
    staleTime: Infinity,
    queryFn: ({ signal }) => fetchFriends(signal),
    ...(initial ? { initialData: initial } : {}),
  });
  return data ?? initial ?? [];
}
