/**
 * A small bounded LRU map for the snippet caches (`lib/snippets/cache.ts`).
 * Bounded twice: by entry count and by total weight (roughly bytes held), so a
 * burst of large distinct snippets cannot grow the process's memory without
 * limit. Map insertion order is the recency order: a hit re-inserts the key.
 */
export class BoundedLru<V> {
  private readonly entries = new Map<string, { value: V; weight: number }>();
  private totalWeight = 0;

  constructor(
    private readonly options: {
      maxEntries: number;
      maxWeight: number;
      weigh: (value: V) => number;
    },
  ) {}

  get size() {
    return this.entries.size;
  }

  get weight() {
    return this.totalWeight;
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V) {
    const weight = Math.max(0, this.options.weigh(value));
    const existing = this.entries.get(key);
    if (existing) {
      this.totalWeight -= existing.weight;
      this.entries.delete(key);
    }
    // A value heavier than the whole budget is simply not cached.
    if (weight > this.options.maxWeight) {
      return;
    }
    this.entries.set(key, { value, weight });
    this.totalWeight += weight;

    while (
      this.entries.size > this.options.maxEntries ||
      this.totalWeight > this.options.maxWeight
    ) {
      const oldest = this.entries.keys().next();
      if (oldest.done) {
        break;
      }
      const evicted = this.entries.get(oldest.value);
      this.entries.delete(oldest.value);
      this.totalWeight -= evicted?.weight ?? 0;
    }
  }

  clear() {
    this.entries.clear();
    this.totalWeight = 0;
  }
}
