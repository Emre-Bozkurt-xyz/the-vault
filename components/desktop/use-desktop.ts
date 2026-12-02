"use client";

import { useSyncExternalStore } from "react";

import { isDesktop } from "@/lib/desktop/detect";

const subscribe = () => () => {};

/**
 * True inside the desktop shell. The server (and the hydration pass) report
 * false; the client flips to the real value right after hydration without a
 * mismatch, because `data-desktop` is set before any page script runs.
 */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribe, isDesktop, () => false);
}
