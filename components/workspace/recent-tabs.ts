import {
  forgetRecent,
  maxRecentTabs,
  recentTabOrder,
  touchRecent,
} from "@/lib/tab-switcher";

/**
 * The workspace tabs in most-recently-used order, for Ctrl+Tab
 * (components/workspace/TabSwitcher.tsx). Module state, saved to localStorage
 * so the order survives a reload or an app restart next to the tabs cookie.
 * It is not a cookie because the server never needs it: nothing is drawn from
 * it until the switcher opens. Hrefs that are no longer open are filtered out
 * when the order is read, so the list never has to be kept in step with the
 * tab strip exactly.
 */
const storageKey = "vault.workspace.recentTabs.v1";

let order: string[] | null = null;

function load(): string[] {
  if (order) return order;
  order = [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(parsed)) {
      order = parsed
        .filter((entry): entry is string => typeof entry === "string")
        .slice(0, maxRecentTabs);
    }
  } catch {
    // Unreadable or unavailable storage: start empty.
  }
  return order;
}

function save(next: string[]) {
  order = next;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the order still lives for this session.
  }
}

/** The tab at `href` was just shown or asked for. */
export function touchRecentTab(href: string) {
  const current = load();
  if (current[0] === href) return;
  save(touchRecent(current, href));
}

/** The tabs at `hrefs` were closed. */
export function forgetRecentTabs(hrefs: string[]) {
  const current = load();
  if (!hrefs.some((href) => current.includes(href))) return;
  save(forgetRecent(current, hrefs));
}

/** The open tabs in switcher order (`recentTabOrder`). */
export function recentOpenTabs(openHrefs: readonly string[], activeHref: string | null) {
  return recentTabOrder(load(), openHrefs, activeHref);
}
