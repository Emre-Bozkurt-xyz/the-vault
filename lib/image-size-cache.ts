/**
 * Natural pixel sizes of images this browser has loaded, by URL, so an image
 * reserves its exact box before its bytes arrive instead of starting at a
 * placeholder size and moving the page when it loads.
 *
 * Vault assets carry their stored width/height already; this is for the
 * images Markdown points at by URL. Live mode and Read mode share one cache.
 * It lives in memory (bounded, least recently used first out) and is mirrored
 * to `localStorage` for absolute http(s) URLs, so a reload or a later visit
 * lays the page out right the first time. Storage is best effort: a missing,
 * full or corrupt store never throws, it only costs the reserved size.
 */

export type ImageSize = { width: number; height: number };

/** The slice of `Storage` the cache uses, injectable for tests. */
export type ImageSizeStorage = Pick<Storage, "getItem" | "setItem">;

type CacheOptions = {
  /** Resolved lazily (and again after a failure), so SSR gets `null`. */
  storage: () => ImageSizeStorage | null;
  storageKey?: string;
  /** Entries kept in memory. */
  memoryLimit?: number;
  /** Entries mirrored to storage (the newest). */
  storageLimit?: number;
};

const defaultStorageKey = "vault:image-sizes:v1";
const maxDimension = 100_000;
const maxPersistedUrlLength = 2048;

function validDimension(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= maxDimension;
}

/**
 * Only absolute web URLs are written to storage: those are what Markdown links
 * to from outside Vault. Same-origin paths (asset renditions, which already
 * carry their size) stay in memory only.
 */
export function isPersistableImageUrl(src: string) {
  return src.length <= maxPersistedUrlLength && /^https?:\/\//i.test(src);
}

/** Parses stored entries (oldest first), dropping anything malformed. */
export function parseStoredImageSizes(raw: string | null): Array<[string, ImageSize]> {
  if (!raw) return [];

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const entries =
    parsed && typeof parsed === "object" && Array.isArray((parsed as { entries?: unknown }).entries)
      ? (parsed as { entries: unknown[] }).entries
      : [];
  const result: Array<[string, ImageSize]> = [];

  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 3) continue;
    const [src, width, height] = entry as unknown[];
    if (typeof src !== "string" || !isPersistableImageUrl(src)) continue;
    if (!validDimension(width) || !validDimension(height)) continue;
    result.push([src, { width: Math.round(width), height: Math.round(height) }]);
  }

  return result;
}

export function createImageSizeCache({
  storage,
  storageKey = defaultStorageKey,
  memoryLimit = 500,
  storageLimit = 300,
}: CacheOptions) {
  const sizes = new Map<string, ImageSize>();
  let loaded = false;

  const store = () => {
    try {
      return storage();
    } catch {
      return null;
    }
  };

  const trim = () => {
    while (sizes.size > memoryLimit) {
      const oldest = sizes.keys().next().value;
      if (oldest === undefined) break;
      sizes.delete(oldest);
    }
  };

  const load = () => {
    if (loaded) return;
    loaded = true;
    const target = store();
    if (!target) return;

    let raw: string | null = null;

    try {
      raw = target.getItem(storageKey);
    } catch {
      return;
    }

    // Stored entries are older than anything this tab has seen already.
    const seen = new Map(sizes);
    sizes.clear();
    for (const [src, size] of parseStoredImageSizes(raw)) sizes.set(src, size);
    for (const [src, size] of seen) {
      sizes.delete(src);
      sizes.set(src, size);
    }
    trim();
  };

  const persist = () => {
    const target = store();
    if (!target) return;

    // Merge with what other tabs stored since, this tab's entries newest.
    let stored: Array<[string, ImageSize]> = [];

    try {
      stored = parseStoredImageSizes(target.getItem(storageKey));
    } catch {
      stored = [];
    }

    const merged = new Map(stored);
    for (const [src, size] of sizes) {
      if (!isPersistableImageUrl(src)) continue;
      merged.delete(src);
      merged.set(src, size);
    }

    let entries = [...merged].map(([src, size]) => [src, size.width, size.height] as const);
    entries = entries.slice(Math.max(0, entries.length - storageLimit));

    // A full store gets a smaller list, then gives up quietly.
    while (entries.length > 0) {
      try {
        target.setItem(storageKey, JSON.stringify({ entries }));
        return;
      } catch {
        if (entries.length === 1) return;
        entries = entries.slice(Math.floor(entries.length / 2));
      }
    }
  };

  return {
    /** The size last seen for `src`, or null. Marks it recently used. */
    get(src: string): ImageSize | null {
      load();
      const size = sizes.get(src);
      if (!size) return null;
      sizes.delete(src);
      sizes.set(src, size);
      return size;
    },

    /** Records a loaded image's natural size. Ignores empty or broken sizes. */
    remember(src: string, width: number, height: number) {
      if (!src || !validDimension(width) || !validDimension(height)) return;
      load();
      const next = { width: Math.round(width), height: Math.round(height) };
      const current = sizes.get(src);
      sizes.delete(src);

      if (current && current.width === next.width && current.height === next.height) {
        // Same object, so React snapshots stay stable; recency is written with
        // the next real change.
        sizes.set(src, current);
        return;
      }

      sizes.set(src, next);
      trim();
      if (isPersistableImageUrl(src)) persist();
    },

    /** Entries in memory, for tests. */
    get size() {
      load();
      return sizes.size;
    },
  };
}

function browserStorage(): ImageSizeStorage | null {
  return typeof window === "undefined" ? null : window.localStorage;
}

/** The shared cache for Live and Read mode. */
export const imageSizeCache = createImageSizeCache({ storage: browserStorage });

/**
 * Height of a `.vault-md-image-frame` (1px border, `width: min(100%, 48rem)`)
 * before or after its image loads: a known natural size scales to the frame's
 * width; an unknown one gets the placeholder `min-height`,
 * `clamp(12rem, 42vw, 26rem)`. Mirrors `app/styles/components.css`.
 */
export function imageFrameHeight({
  size,
  columnWidth,
  viewportWidth,
  rem,
}: {
  size: ImageSize | null;
  columnWidth: number;
  viewportWidth: number;
  rem: number;
}) {
  const border = 1;

  if (!size) {
    return Math.min(Math.max(12 * rem, 0.42 * viewportWidth), 26 * rem);
  }

  const frameWidth = Math.min(columnWidth, 48 * rem);
  const inner = Math.max(0, frameWidth - 2 * border);
  return inner * (size.height / size.width) + 2 * border;
}
