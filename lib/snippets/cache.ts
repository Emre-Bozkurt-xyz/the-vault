import { createHash } from "node:crypto";

import { compileSnippet, type SnippetCompileResult } from "@/lib/snippets/compile";
import { addLiveClassAliases } from "@/lib/snippets/live-aliases";
import { BoundedLru } from "@/lib/snippets/lru";

/**
 * Server-side, in-memory caches for CSS snippets (plan §7.2, Phase 4 perf).
 * Both are keyed by a SHA-256 of their input, so identical content shares one
 * entry whoever wrote it, and both are bounded (entries and bytes) so they can
 * never grow without limit. They hold only sanitized compiler output and
 * diagnostics: nothing private, nothing per-viewer.
 *
 *  - compile cache: author source -> compile result. The editor's debounced
 *    preview re-sends the same source often (undo, retyping, the save after a
 *    preview), and saving recompiles what the preview just compiled.
 *  - serve cache: stored compiled CSS -> the sheet served to viewers (with the
 *    Live-mode class aliases, `lib/snippets/live-aliases.ts`). Every page view
 *    of a styled document would otherwise re-parse it.
 *
 * Cached results are shared between callers: treat them as read-only.
 */

const maxCacheBytes = 4 * 1024 * 1024;

const compileCache = new BoundedLru<SnippetCompileResult>({
  maxEntries: 200,
  maxWeight: maxCacheBytes,
  weigh: (result) =>
    result.css.length +
    result.diagnostics.reduce((sum, d) => sum + d.message.length + 32, 0),
});

const serveCache = new BoundedLru<string>({
  maxEntries: 500,
  maxWeight: maxCacheBytes,
  weigh: (css) => css.length,
});

const stats = { compileHits: 0, compileMisses: 0, serveHits: 0, serveMisses: 0 };

function hashOf(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** `compileSnippet`, memoized by a hash of the source. */
export function compileSnippetCached(source: string): SnippetCompileResult {
  const key = hashOf(source);
  const cached = compileCache.get(key);
  if (cached) {
    stats.compileHits += 1;
    return cached;
  }
  stats.compileMisses += 1;
  const result = compileSnippet(source);
  Object.freeze(result.diagnostics);
  compileCache.set(key, Object.freeze(result));
  return result;
}

/**
 * The sheet to serve for one stored, compiled snippet: the compiled CSS with
 * the Live-mode class aliases added, memoized by a hash of the compiled CSS.
 * Still carries the scope placeholder; `DocumentCanvas` substitutes it.
 */
export function serveSnippetCss(compiledCss: string): string {
  if (!compiledCss) {
    return "";
  }
  const key = hashOf(compiledCss);
  const cached = serveCache.get(key);
  if (cached !== undefined) {
    stats.serveHits += 1;
    return cached;
  }
  stats.serveMisses += 1;
  const served = addLiveClassAliases(compiledCss);
  serveCache.set(key, served);
  return served;
}

/** Counters and sizes, for tests and debugging. */
export function snippetCacheStats() {
  return {
    ...stats,
    compileEntries: compileCache.size,
    compileBytes: compileCache.weight,
    serveEntries: serveCache.size,
    serveBytes: serveCache.weight,
  };
}

/** Empties both caches and zeroes the counters (tests). */
export function clearSnippetCaches() {
  compileCache.clear();
  serveCache.clear();
  stats.compileHits = 0;
  stats.compileMisses = 0;
  stats.serveHits = 0;
  stats.serveMisses = 0;
}
