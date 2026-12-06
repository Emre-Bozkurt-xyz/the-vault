import type { LiveTopic } from "@/lib/live/wire";

/**
 * Coalesces live notices between flushes: per topic, the union of the ids
 * named, or `null` once any notice for that topic named none ("resync the
 * whole topic"), which then absorbs later ids until the next take.
 */
export type NoticeBuffer = {
  add(topic: LiveTopic, ids: readonly string[] | null): void;
  /** Everything pending, emptied. */
  take(): Map<LiveTopic, ReadonlySet<string> | null>;
  readonly size: number;
};

export function createNoticeBuffer(): NoticeBuffer {
  let pending = new Map<LiveTopic, Set<string> | null>();

  return {
    add(topic, ids) {
      const current = pending.get(topic);
      if (ids === null || ids.length === 0 || current === null) {
        pending.set(topic, null);
        return;
      }
      const set = current ?? new Set<string>();
      for (const id of ids) set.add(id);
      pending.set(topic, set);
    },
    take() {
      const taken = pending;
      pending = new Map();
      return taken;
    },
    get size() {
      return pending.size;
    },
  };
}
