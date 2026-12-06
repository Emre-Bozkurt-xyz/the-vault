"use client";

import { useLiveRouterRefresh } from "@/components/live/use-live-router-refresh";
import type { LiveTopic } from "@/lib/live/wire";

/**
 * Drop-in for a server-rendered page that should follow live changes: renders
 * nothing and refreshes the route when one of `topics` changes
 * (`useLiveRouterRefresh`). The friends page uses `friends`, `/gallery` uses
 * `public`.
 */
export function LiveRouteRefresh({ topics }: { topics: readonly LiveTopic[] }) {
  useLiveRouterRefresh(topics);
  return null;
}
