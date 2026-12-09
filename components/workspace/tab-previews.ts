import { tabPreviewLines } from "@/lib/tab-switcher";

/**
 * Text previews for the tab switcher's cards, loaded only when the switcher is
 * shown and cached for the session.
 *
 * They come through the endpoint the link preview cards already use
 * (`GET /api/documents/wiki-links?embed=<key>`, see
 * components/markdown/DocumentExcerptPreview.tsx): it returns a document's
 * Markdown only when the viewer can read it, through the same per-user
 * resolution the document page builds, so this adds no new way to read a
 * document. One request carries every tab's key (the route takes 20).
 */
export type TabPreview = { title: string | null; lines: string[] };

type Entry = { at: number; preview: TabPreview | null };

/** A cached preview older than this is shown and quietly refreshed. */
const freshForMs = 60_000;
const maxKeysPerRequest = 20;

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<void>>();

/** The cached preview: `undefined` while never loaded, `null` when there is none. */
export function cachedTabPreview(key: string): TabPreview | null | undefined {
  return cache.get(key)?.preview;
}

/** The next load of `key` fetches it again (its document changed). */
export function markTabPreviewStale(key: string) {
  const entry = cache.get(key);
  if (entry) entry.at = 0;
}

export async function loadTabPreviews(keys: string[]): Promise<void> {
  const now = Date.now();
  const wanted = [...new Set(keys)]
    .filter((key) => {
      const entry = cache.get(key);
      return (!entry || now - entry.at > freshForMs) && !inflight.has(key);
    })
    .slice(0, maxKeysPerRequest);

  if (wanted.length > 0) {
    const query = wanted.map((key) => `embed=${encodeURIComponent(key)}`).join("&");
    const request = fetch(`/api/documents/wiki-links?${query}`, {
      cache: "no-store",
      credentials: "same-origin",
    })
      .then((response) => (response.ok ? response.json() : null))
      .then(
        (payload: { wikiLinks?: Record<string, { label?: string; embedMarkdown?: string }> } | null) => {
          const at = Date.now();
          for (const key of wanted) {
            const resolution = payload?.wikiLinks?.[key];
            cache.set(key, {
              at,
              preview:
                typeof resolution?.embedMarkdown === "string"
                  ? {
                      title: resolution.label ?? null,
                      lines: tabPreviewLines(resolution.embedMarkdown),
                    }
                  : null,
            });
          }
        },
      )
      .catch(() => {
        // Offline or refused: the cards keep their title and path. Remember
        // the miss so the next opening does not retry at once.
        const at = Date.now();
        for (const key of wanted) {
          if (!cache.has(key)) cache.set(key, { at, preview: null });
        }
      })
      .finally(() => {
        for (const key of wanted) inflight.delete(key);
      });
    for (const key of wanted) inflight.set(key, request);
  }

  await Promise.all(keys.map((key) => inflight.get(key)));
}
