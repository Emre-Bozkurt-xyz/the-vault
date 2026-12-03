/**
 * Bookkeeping behind per-page snippet `<style>` dedupe
 * (`components/markdown/SnippetStyle.tsx`). Each mounted style instance joins
 * the list for its key (document + sheet) in mount order; the first one holds
 * the element and the rest render nothing. When the holder leaves, the next in
 * line takes over. Listeners hear every change so instances can re-check.
 */
export function createSnippetStyleRegistry() {
  const holders = new Map<string, string[]>();
  const listeners = new Set<() => void>();

  function notify() {
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    /** Adds an instance under `key`; it holds the element if it is first. */
    join(key: string, id: string) {
      const list = holders.get(key) ?? [];
      if (!list.includes(id)) {
        list.push(id);
        holders.set(key, list);
      }
      notify();
    },
    /** Removes an instance; the next in line (if any) becomes the holder. */
    leave(key: string, id: string) {
      const rest = holders.get(key)?.filter((entry) => entry !== id) ?? [];
      if (rest.length > 0) {
        holders.set(key, rest);
      } else {
        holders.delete(key);
      }
      notify();
    },
    /** Whether `id` renders the element for `key` (true when nobody does yet). */
    holds(key: string, id: string) {
      const list = holders.get(key);
      return !list || list.length === 0 || list[0] === id;
    },
    /** Instances under `key`, or the number of keys with any instance. */
    count(key?: string) {
      return key ? (holders.get(key)?.length ?? 0) : holders.size;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Cheap, stable content hash (FNV-1a, 32-bit) for a dedupe key. */
export function snippetStyleKey(scope: string, css: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < css.length; index += 1) {
    hash ^= css.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${scope}:${css.length}:${(hash >>> 0).toString(36)}`;
}
