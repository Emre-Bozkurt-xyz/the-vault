"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  justifiedGap,
  justifiedMaxPerRow,
  justifiedTargetHeight,
  justifyRows,
} from "@/lib/media-library";

export type JustifiedEntry = {
  key: string;
  /** Width ÷ height the tile is drawn at (`tileAspect`). */
  aspect: number;
  /** Fills its box: the grid sizes it, so it must not set its own size. */
  node: ReactNode;
};

/**
 * A phone-gallery mosaic: rows in list order where every tile keeps its shape
 * and all tiles in a row share one height, each row filling the width
 * exactly (`justifyRows`). Narrow tiles (screenshots, portraits) make tall
 * rows of up to three on a phone; wide ones share shorter rows. Until the
 * width is measured (the server render, a hard load's first paint) a
 * CSS-only approximation stands in: tiles grow in proportion to their shape.
 */
export function JustifiedGrid({ entries }: { entries: JustifiedEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    // The first callback arrives before paint, so client navigations never
    // see the fallback. Whole pixels, so sub-pixel jitter doesn't re-pack.
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(node);
    const releaseGutter = holdStableGutter(scrollParent(node));
    return () => {
      observer.disconnect();
      releaseGutter();
    };
  }, []);

  const layout = useMemo(() => {
    if (width === null || width <= 0) return null;
    const gap = justifiedGap(width);
    const rows = justifyRows(
      entries.map((entry) => entry.aspect),
      width,
      justifiedTargetHeight(width),
      gap,
      justifiedMaxPerRow(width),
    );
    return { gap, rows };
  }, [width, entries]);

  if (layout === null) {
    const height = 180;
    return (
      <div ref={ref} className="flex min-w-0 flex-wrap gap-1">
        {entries.map((entry) => (
          <div
            key={entry.key}
            className="relative min-w-0 overflow-hidden"
            style={{ flexGrow: entry.aspect, flexBasis: entry.aspect * height, height }}
          >
            {entry.node}
          </div>
        ))}
        {/* Soaks up the last row's slack so it isn't stretched. */}
        <div aria-hidden style={{ flexGrow: 100 }} />
      </div>
    );
  }

  return (
    <div ref={ref} className="grid min-w-0" style={{ rowGap: layout.gap }}>
      {layout.rows.map((row) => (
        <div key={entries[row.start].key} className="flex min-w-0" style={{ height: row.height, columnGap: layout.gap }}>
          {entries.slice(row.start, row.end).map((entry) => (
            <div
              key={entry.key}
              className="relative min-w-0 overflow-hidden"
              // A justified row shares its width by shape (exact, no rounding
              // drift); a short last row keeps each tile at its natural width.
              style={row.justified ? { flex: `${entry.aspect} 1 0px` } : { width: entry.aspect * row.height, flex: "none" }}
            >
              {entry.node}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * The nearest ancestor that scrolls vertically (the workspace `<main>`), or
 * the page's own scroller.
 */
function scrollParent(node: HTMLElement): HTMLElement {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

const gutterHolds = new WeakMap<HTMLElement, { count: number; previous: string }>();

/**
 * Keeps the scrollbar's space reserved on `scroller` while a mosaic is shown.
 * The mosaic's height follows its width, so with a classic (space-taking)
 * scrollbar a library just over one screen tall could loop: the scrollbar
 * appears, the width shrinks, the rows re-pack shorter, the scrollbar goes,
 * the width grows, and so on, flickering every frame. A stable gutter keeps
 * the width the same either way. Overlay scrollbars reserve nothing.
 */
function holdStableGutter(scroller: HTMLElement) {
  const hold = gutterHolds.get(scroller);
  if (hold) hold.count += 1;
  else {
    gutterHolds.set(scroller, { count: 1, previous: scroller.style.scrollbarGutter });
    scroller.style.scrollbarGutter = "stable";
  }
  return () => {
    const current = gutterHolds.get(scroller);
    if (!current) return;
    current.count -= 1;
    if (current.count > 0) return;
    gutterHolds.delete(scroller);
    scroller.style.scrollbarGutter = current.previous;
  };
}
