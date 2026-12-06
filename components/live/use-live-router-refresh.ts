"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { subscribeLiveTopic } from "@/lib/live/bus";
import type { LiveTopic } from "@/lib/live/wire";

/** How long notices are gathered before one `router.refresh()`. */
export const liveRefreshDelayMs = 300;

/**
 * Re-renders the current route's server components (`router.refresh()`) when
 * any of `topics` changes (docs/29_LIVE_UPDATES_PLAN.md §2.3): for pages and
 * props that are still server-rendered rather than on TanStack Query.
 *
 * Bursts collapse into one refresh, and a refresh never runs while the tab is
 * hidden (the bus already holds remote notices then; this covers the rest),
 * it runs when the tab shows again. Client state survives a refresh, so an
 * open form keeps what is typed in it.
 */
export function useLiveRouterRefresh(
  topics: readonly LiveTopic[],
  {
    ids,
    delayMs = liveRefreshDelayMs,
  }: {
    /**
     * Only notices naming one of these ids (or naming none: a reconnect)
     * refresh; e.g. a document page and its own id on `styles`.
     */
    ids?: readonly string[];
    delayMs?: number;
  } = {},
) {
  const router = useRouter();
  // Stable across renders even when the caller passes a fresh array.
  const topicKey = [...new Set(topics)].sort().join(",");
  const idKey = ids ? [...new Set(ids)].sort().join(",") : null;

  useEffect(() => {
    if (!topicKey) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let waitingForVisible = false;

    const refresh = () => {
      timer = null;
      if (document.visibilityState === "hidden") {
        waitingForVisible = true;
        return;
      }
      router.refresh();
    };

    const onVisibility = () => {
      if (waitingForVisible && document.visibilityState === "visible") {
        waitingForVisible = false;
        router.refresh();
      }
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, delayMs);
    };

    const only = idKey === null ? null : idKey.split(",");
    const onNotice = (noticeIds: ReadonlySet<string> | null) => {
      if (only && noticeIds && !only.some((id) => noticeIds.has(id))) return;
      schedule();
    };

    const offs = (topicKey.split(",") as LiveTopic[]).map((topic) => subscribeLiveTopic(topic, onNotice));
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      for (const off of offs) off();
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer) clearTimeout(timer);
    };
  }, [router, topicKey, idKey, delayMs]);
}
