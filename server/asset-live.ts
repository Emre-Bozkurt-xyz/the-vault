import "server-only";

import { publishLiveEvent } from "@/server/live-events";

/**
 * Live notices for the media library (docs/29_LIVE_UPDATES_PLAN.md, step 4).
 *
 * Assets and asset folders are owner-scoped, so every write names its owners
 * as explicit recipients: the audience resolver runs after commit and cannot
 * find the owner of a row that was just deleted. `ids` (asset or asset folder
 * ids) are passed along when the write already has them. When a write touches
 * public assets, the gallery (which lists them) hears too, on `public`.
 *
 * Call it after the write commits. It never throws: a lost notice only costs
 * staleness until the next refetch.
 */
export async function publishAssetsChanged(input: {
  ownerIds: Iterable<string>;
  ids?: Iterable<string>;
  /** Assets that are, or were until this write, public. */
  publicIds?: Iterable<string>;
}): Promise<void> {
  const users = [...new Set(input.ownerIds)];
  const ids = [...new Set(input.ids ?? [])];
  const publicIds = [...new Set(input.publicIds ?? [])];

  if (users.length > 0 || ids.length > 0) {
    await publishLiveEvent({
      topic: "assets",
      users,
      ...(ids.length > 0 ? { ids } : {}),
    });
  }
  if (publicIds.length > 0) {
    await publishLiveEvent({ topic: "public", ids: publicIds, all: true });
  }
}
