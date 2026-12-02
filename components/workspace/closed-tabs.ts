import type { WorkspaceTab } from "@/components/workspace/workspace-types";

/**
 * The tabs closed this session, newest last, for "Reopen closed tab". Module
 * state on purpose: it outlives the tab strip remounting during navigation but
 * not a page reload ("per session"). Never persisted.
 */
export const maxClosedTabs = 20;

export type ClosedTab = { tab: WorkspaceTab; index: number };

let closed: ClosedTab[] = [];

export function recordClosedTab(tab: WorkspaceTab, index: number) {
  closed = [...closed.filter((entry) => entry.tab.href !== tab.href), { tab, index }].slice(
    -maxClosedTabs,
  );
}

/**
 * Pops the most recently closed tab that is not open right now (a tab can be
 * opened again by hand after it was closed). Entries that are open are dropped.
 */
export function takeReopenableTab(openHrefs: ReadonlySet<string>): ClosedTab | null {
  while (closed.length > 0) {
    const entry = closed[closed.length - 1]!;
    closed = closed.slice(0, -1);
    if (!openHrefs.has(entry.tab.href)) return entry;
  }
  return null;
}

export function hasClosedTabs() {
  return closed.length > 0;
}

export function resetClosedTabs() {
  closed = [];
}
