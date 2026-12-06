import { createNoticeBuffer } from "@/lib/live/notice-buffer";
import { isLiveTopic, liveTopics, type LiveTopic } from "@/lib/live/wire";

/**
 * The browser end of the live-update bus (docs/29_LIVE_UPDATES_PLAN.md §2.4).
 *
 * One subscription primitive, {@link subscribeLiveTopic}, fed from two places:
 *
 * - **this tab's own writes**, through {@link publishLocalLiveEvent},
 *   delivered at once so the tab that made a change never waits on the server;
 * - **everyone else's**, from one `EventSource` on `/api/events` per tab
 *   ({@link connectLiveEvents}). Bursts are coalesced per topic, nothing is
 *   delivered while the tab is hidden (one delivery follows when it shows),
 *   and after a dropped connection reconnects every subscribed topic gets one
 *   `null` ("resync everything"), covering whatever was missed in the gap.
 *
 * Handlers receive the ids that changed, or `null` when it is unknown which.
 */
export type LiveTopicHandler = (ids: ReadonlySet<string> | null) => void;

const handlers = new Map<LiveTopic, Set<LiveTopicHandler>>();

function deliver(topic: LiveTopic, ids: ReadonlySet<string> | null) {
  for (const handler of [...(handlers.get(topic) ?? [])]) {
    try {
      handler(ids);
    } catch (error) {
      console.error(`[live] ${topic} handler failed`, error);
    }
  }
}

export function subscribeLiveTopic(topic: LiveTopic, handler: LiveTopicHandler): () => void {
  let set = handlers.get(topic);
  if (!set) handlers.set(topic, (set = new Set()));
  set.add(handler);
  return () => {
    set.delete(handler);
    if (set.size === 0) handlers.delete(topic);
  };
}

/** Tells this tab's subscribers about a change it just made. Synchronous. */
export function publishLocalLiveEvent(topic: LiveTopic, ids?: Iterable<string> | null) {
  const set = ids ? new Set(ids) : null;
  deliver(topic, set && set.size > 0 ? set : null);
}

/** How long remote notices are gathered before one delivery per topic. */
export const liveBurstMs = 250;

type Connection = { refs: number; close: () => void };
let connection: Connection | null = null;

/**
 * Opens this tab's live stream (once; later calls share it) and returns a
 * release function. The stream closes when the last user releases it.
 */
export function connectLiveEvents(url = "/api/events"): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") {
    return () => undefined;
  }

  if (!connection) connection = openConnection(url);
  connection.refs += 1;
  let released = false;

  return () => {
    if (released || !connection) return;
    released = true;
    connection.refs -= 1;
    if (connection.refs === 0) {
      connection.close();
      connection = null;
    }
  };
}

function openConnection(url: string): Connection {
  const source = new EventSource(url);
  const buffer = createNoticeBuffer();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dropped = false;

  const flush = () => {
    timer = null;
    if (buffer.size === 0 || document.visibilityState === "hidden") return;
    for (const [topic, ids] of buffer.take()) deliver(topic, ids);
  };

  const schedule = () => {
    if (!timer) timer = setTimeout(flush, liveBurstMs);
  };

  source.addEventListener("live", (event) => {
    let data: { t?: unknown; i?: unknown };
    try {
      data = JSON.parse((event as MessageEvent<string>).data) as typeof data;
    } catch {
      return;
    }
    if (!isLiveTopic(data.t)) return;
    const ids = Array.isArray(data.i)
      ? data.i.filter((id): id is string => typeof id === "string")
      : null;
    buffer.add(data.t, ids);
    schedule();
  });

  source.addEventListener("open", () => {
    if (dropped) {
      for (const topic of liveTopics) {
        if (handlers.has(topic)) buffer.add(topic, null);
      }
      schedule();
    }
    dropped = false;
  });

  // EventSource retries by itself; a 401 (signed out) closes it for good.
  source.addEventListener("error", () => {
    dropped = true;
  });

  const onVisibility = () => {
    if (document.visibilityState === "visible" && buffer.size > 0 && !timer) flush();
  };
  document.addEventListener("visibilitychange", onVisibility);

  return {
    refs: 0,
    close() {
      source.close();
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer) clearTimeout(timer);
    },
  };
}
