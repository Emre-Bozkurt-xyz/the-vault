import type { LiveBinding } from "@/lib/live/bindings";
import { subscribeLiveTopic } from "@/lib/live/bus";
import { liveKeys } from "@/lib/live/query-keys";

/**
 * `assets` notices (this tab's writes through `dispatchAssetsChanged`, and
 * the server's for every other tab, device or agent) refresh the asset views:
 * the side panel's summary, the `/assets` library and the Bin
 * (`lib/live/assets-queries.ts`). Only views that are showing refetch now; a
 * collapsed panel (its query disabled) or an unmounted page is marked stale
 * and refetches when it is next shown.
 *
 * One refresh at a time: changes that land while one is on the wire (several
 * uploads finishing in a row) ask for a single follow-up after it, so no
 * response from before a change is the last word and none is fetched twice.
 */
export const assetsBinding: LiveBinding = (queryClient) => {
  let running = false;
  let again = false;

  const refresh = () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    void queryClient
      .invalidateQueries({ queryKey: liveKeys.assets.all(), refetchType: "active" })
      .catch(() => undefined)
      .finally(() => {
        running = false;
        if (again) {
          again = false;
          refresh();
        }
      });
  };

  return subscribeLiveTopic("assets", refresh);
};
