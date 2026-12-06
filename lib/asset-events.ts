// Tells open asset views (the library page, the assets side panel, the Bin)
// that the user's assets changed. A thin name over the live bus's `assets`
// topic (docs/29_LIVE_UPDATES_PLAN.md): this tab's own changes are delivered at
// once, and the `assets` binding (`lib/live/bindings/assets.ts`) refetches the
// asset queries; changes from other tabs, devices or agents arrive from the
// server on the same topic.

import { publishLocalLiveEvent } from "@/lib/live/bus";

export function dispatchAssetsChanged(ids?: Iterable<string>) {
  publishLocalLiveEvent("assets", ids);
}
