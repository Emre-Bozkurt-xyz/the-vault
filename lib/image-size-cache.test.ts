import { describe, expect, it } from "vitest";

import {
  createImageSizeCache,
  imageFrameHeight,
  isPersistableImageUrl,
  parseStoredImageSizes,
  type ImageSizeStorage,
} from "./image-size-cache";

const KEY = "sizes";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: ImageSizeStorage & { data: Map<string, string>; writes: number } = {
    data,
    writes: 0,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      storage.writes += 1;
      data.set(key, value);
    },
  };
  return storage;
}

function stored(storage: { data: Map<string, string> }) {
  return parseStoredImageSizes(storage.data.get(KEY) ?? null).map(([src]) => src);
}

const url = (index: number) => `https://example.com/${index}.png`;

describe("imageSizeCache", () => {
  it("remembers natural sizes and persists them for a later cache", () => {
    const storage = memoryStorage();
    const cache = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    cache.remember(url(1), 1200, 800);
    expect(cache.get(url(1))).toEqual({ width: 1200, height: 800 });

    const later = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    expect(later.get(url(1))).toEqual({ width: 1200, height: 800 });
    expect(later.get(url(2))).toBeNull();
  });

  it("ignores broken sizes (an image that failed has no natural size)", () => {
    const storage = memoryStorage();
    const cache = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    cache.remember(url(1), 0, 0);
    cache.remember(url(2), Number.NaN, 10);
    cache.remember(url(3), 10, -1);
    cache.remember("", 10, 10);
    expect(cache.size).toBe(0);
    expect(storage.writes).toBe(0);
  });

  it("evicts the least recently used entry past the memory limit", () => {
    const cache = createImageSizeCache({ storage: () => null, memoryLimit: 3 });
    cache.remember(url(1), 10, 10);
    cache.remember(url(2), 20, 20);
    cache.remember(url(3), 30, 30);
    expect(cache.get(url(1))).not.toBeNull(); // now the most recent
    cache.remember(url(4), 40, 40);
    expect(cache.size).toBe(3);
    expect(cache.get(url(2))).toBeNull();
    expect(cache.get(url(1))).not.toBeNull();
    expect(cache.get(url(4))).not.toBeNull();
  });

  it("stores only the newest entries up to the storage limit", () => {
    const storage = memoryStorage();
    const cache = createImageSizeCache({ storage: () => storage, storageKey: KEY, storageLimit: 2 });
    for (let index = 1; index <= 4; index += 1) cache.remember(url(index), index * 10, 10);
    expect(stored(storage)).toEqual([url(3), url(4)]);
    expect(cache.size).toBe(4);
  });

  it("does not write when a known image loads again at the same size", () => {
    const storage = memoryStorage();
    const cache = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    cache.remember(url(1), 100, 50);
    const first = cache.get(url(1));
    cache.remember(url(1), 100, 50);
    expect(storage.writes).toBe(1);
    // The same object, so React's snapshot comparison sees no change.
    expect(cache.get(url(1))).toBe(first);
    cache.remember(url(1), 100, 60);
    expect(storage.writes).toBe(2);
    expect(cache.get(url(1))).toEqual({ width: 100, height: 60 });
  });

  it("keeps same-origin paths in memory only", () => {
    const storage = memoryStorage();
    const cache = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    cache.remember("/api/assets/abc/display", 100, 50);
    expect(cache.get("/api/assets/abc/display")).toEqual({ width: 100, height: 50 });
    expect(storage.writes).toBe(0);
  });

  it("survives corrupt or hostile stored data", () => {
    for (const raw of [
      "not json",
      "null",
      "42",
      '{"entries":"nope"}',
      JSON.stringify({
        entries: [
          ["javascript:alert(1)", 10, 10],
          [url(1), "10", 10],
          [url(2), 10],
          [url(3), 1e9, 10],
          [7, 10, 10],
          null,
          [url(4), 640.4, 480],
        ],
      }),
    ]) {
      const storage = memoryStorage({ [KEY]: raw });
      const cache = createImageSizeCache({ storage: () => storage, storageKey: KEY });
      expect(cache.get(url(1))).toBeNull();
      cache.remember(url(5), 10, 10);
      expect(cache.get(url(5))).toEqual({ width: 10, height: 10 });
    }

    const storage = memoryStorage({ [KEY]: JSON.stringify({ entries: [[url(4), 640.4, 480]] }) });
    const cache = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    expect(cache.get(url(4))).toEqual({ width: 640, height: 480 });
  });

  it("never throws when storage is missing, throws or is full", () => {
    const throwing: ImageSizeStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const cache = createImageSizeCache({ storage: () => throwing, storageKey: KEY });
    expect(() => cache.remember(url(1), 10, 10)).not.toThrow();
    expect(cache.get(url(1))).toEqual({ width: 10, height: 10 });

    const unavailable = createImageSizeCache({
      storage: () => {
        throw new Error("no localStorage");
      },
    });
    expect(() => unavailable.remember(url(1), 10, 10)).not.toThrow();
    expect(unavailable.get(url(1))).toEqual({ width: 10, height: 10 });
  });

  it("writes a shorter list when the store is nearly full", () => {
    const storage = memoryStorage();
    const small: ImageSizeStorage = {
      getItem: storage.getItem,
      setItem: (key, value) => {
        if (value.length > 120) throw new Error("QuotaExceededError");
        storage.setItem(key, value);
      },
    };
    const cache = createImageSizeCache({ storage: () => small, storageKey: KEY });
    for (let index = 1; index <= 6; index += 1) cache.remember(url(index), 10, 10);
    const kept = stored(storage);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(6);
    expect(kept.at(-1)).toBe(url(6));
  });

  it("merges with entries another tab stored meanwhile", () => {
    const storage = memoryStorage();
    const tabA = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    const tabB = createImageSizeCache({ storage: () => storage, storageKey: KEY });
    tabA.remember(url(1), 10, 10);
    tabB.remember(url(2), 20, 20);
    expect(stored(storage)).toEqual([url(1), url(2)]);
  });
});

describe("isPersistableImageUrl", () => {
  it("accepts absolute web URLs of a sane length only", () => {
    expect(isPersistableImageUrl("https://example.com/a.png")).toBe(true);
    expect(isPersistableImageUrl("http://example.com/a.png")).toBe(true);
    expect(isPersistableImageUrl("/api/assets/a")).toBe(false);
    expect(isPersistableImageUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isPersistableImageUrl(`https://example.com/${"a".repeat(3000)}`)).toBe(false);
  });
});

describe("imageFrameHeight", () => {
  const layout = { columnWidth: 900, viewportWidth: 1440, rem: 16 };

  it("scales a known size to the frame's width, capped at 48rem", () => {
    // 768px frame, 1px borders: 766 * 0.5 + 2.
    expect(imageFrameHeight({ ...layout, size: { width: 1000, height: 500 } })).toBe(385);
    expect(imageFrameHeight({ ...layout, columnWidth: 402, size: { width: 400, height: 400 } })).toBe(402);
  });

  it("uses the placeholder height for an image never seen", () => {
    expect(imageFrameHeight({ ...layout, size: null })).toBe(26 * 16);
    expect(imageFrameHeight({ ...layout, viewportWidth: 390, size: null })).toBe(12 * 16);
    expect(imageFrameHeight({ ...layout, viewportWidth: 800, size: null })).toBeCloseTo(336);
  });
});
