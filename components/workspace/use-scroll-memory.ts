"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { peekEditorJump, subscribeToEditorJumps } from "@/lib/editor-jump-events";

/**
 * Where each workspace page was scrolled to, by tab href, for this browser
 * tab's lifetime. Module state: it outlives the page components, which unmount
 * on every tab switch.
 */
const positions = new Map<string, number>();
const maxRemembered = 200;

function remember(key: string, top: number) {
  positions.delete(key);
  positions.set(key, top);
  if (positions.size > maxRemembered) {
    const oldest = positions.keys().next().value;
    if (oldest !== undefined) positions.delete(oldest);
  }
}

/** How long a page may take to grow tall enough (an editor, a collab sync). */
const restoreWindowMs = 4000;

/**
 * Coming back to a tab puts the page where it was left. The scroller (the
 * workspace's `<main>`) survives navigation; its position is recorded per
 * `key` as it scrolls and, on return, re-applied as the page's content
 * arrives, until it sticks or the reader scrolls themselves. Pages never
 * visited start at the top, as before.
 */
export function useScrollMemory(scroller: RefObject<HTMLElement | null>, key: string) {
  // Read by the scroll listener: updated before paint, so a scroll event the
  // navigation itself causes (the old page's height going away) is filed
  // under the page that is now showing, never over the one that was left.
  const keyRef = useRef(key);
  const restoring = useRef(false);

  useLayoutEffect(() => {
    keyRef.current = key;
  }, [key]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let frame = 0;
    const onScroll = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (!restoring.current) remember(keyRef.current, element.scrollTop);
      });
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      element.removeEventListener("scroll", onScroll);
    };
  }, [scroller]);

  useEffect(() => {
    const element = scroller.current;
    const target = positions.get(key);
    // A page left at the very top is restored too (0 is a position).
    if (!element || target === undefined) return;
    // Arriving somewhere on purpose wins: a heading or block link (`#…`), or
    // a jump to a line (the agenda, backlinks), which the editor scrolls to.
    const documentId = key.match(/^\/docs\/([^/?#]+)/)?.[1];
    if (window.location.hash || (documentId && peekEditorJump(documentId))) return;

    let frame = 0;
    let settledSince = 0;
    const started = performance.now();
    restoring.current = true;

    const stop = () => {
      window.cancelAnimationFrame(frame);
      restoring.current = false;
      element.removeEventListener("wheel", stop);
      element.removeEventListener("touchstart", stop);
      element.removeEventListener("pointerdown", stop);
      window.removeEventListener("keydown", stop);
      unsubscribeJumps();
    };
    // The reader taking over ends the restore.
    element.addEventListener("wheel", stop, { passive: true });
    element.addEventListener("touchstart", stop, { passive: true });
    element.addEventListener("pointerdown", stop);
    window.addEventListener("keydown", stop);
    const unsubscribeJumps = subscribeToEditorJumps(stop);

    const tick = () => {
      const now = performance.now();
      if (element.scrollHeight - element.clientHeight >= target - 1) {
        if (Math.abs(element.scrollTop - target) > 1) {
          element.scrollTop = target;
          settledSince = 0;
        } else if (!settledSince) {
          settledSince = now;
        }
      }
      // Held for a moment (late layout, a collab re-mount) or out of time.
      if (settledSince && now - settledSince > 500) {
        stop();
        return;
      }
      // Out of time (the page never grew that tall): keep the remembered
      // position for next time rather than the shorter one reached now.
      if (now - started > restoreWindowMs) {
        stop();
        return;
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return stop;
  }, [scroller, key]);
}
