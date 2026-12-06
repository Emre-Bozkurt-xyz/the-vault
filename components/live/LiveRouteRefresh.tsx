"use client";

import { useLiveRouterRefresh } from "@/components/live/use-live-router-refresh";
import type { LiveTopic } from "@/lib/live/wire";

/**
 * Drop-in for a server-rendered page that should follow live changes: renders
 * nothing and refreshes the route when one of `topics` changes
 * (`useLiveRouterRefresh`), or, with `ids`, when a notice names one of them.
 * The friends page uses `friends`, `/gallery` uses `public`, a document page
 * `styles` with its own id (attached snippet CSS changed).
 */
export function LiveRouteRefresh({
  topics,
  ids,
}: {
  topics: readonly LiveTopic[];
  ids?: readonly string[];
}) {
  useLiveRouterRefresh(topics, { ids });
  return null;
}
