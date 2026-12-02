/**
 * Rendered Markdown links are plain `<a>` elements (the renderer also serves
 * static and embed surfaces, where there is no router). Inside the workspace a
 * click on one of them should be a client-side navigation, like any other
 * link in the app, instead of reloading the whole page: this returns the
 * in-app destination of such a click, or null when the browser should handle
 * it (a modified or middle click, a new-window target, a download, another
 * origin, or a jump within the current page).
 */
export function inAppHrefFromClick(event: {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
}): string | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return null;
  }

  const element = event.target instanceof Element ? event.target : null;
  const anchor = element?.closest<HTMLAnchorElement>("a[href]");

  if (!anchor || anchor.hasAttribute("download")) {
    return null;
  }

  const target = anchor.getAttribute("target");
  if (target && target !== "_self") {
    return null;
  }

  return inAppHref(anchor.getAttribute("href") ?? "", window.location.href);
}

/** `href` as an in-app path when it stays on `currentHref`'s origin and leaves the page. */
export function inAppHref(href: string, currentHref: string): string | null {
  // Only root-relative links: absolute URLs, `//host`, `mailto:` and the like
  // are someone else's, and `#…` is a jump within this page.
  if (!href.startsWith("/") || href.startsWith("//")) {
    return null;
  }

  let url: URL;
  let current: URL;
  try {
    url = new URL(href, currentHref);
    current = new URL(currentHref);
  } catch {
    return null;
  }

  if (url.origin !== current.origin) {
    return null;
  }

  // Same page, different fragment: the browser scrolls, nothing to load.
  if (url.pathname === current.pathname && url.search === current.search && url.hash) {
    return null;
  }

  return `${url.pathname}${url.search}${url.hash}`;
}
