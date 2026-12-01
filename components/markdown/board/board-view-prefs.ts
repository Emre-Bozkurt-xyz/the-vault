"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Per-viewer board preferences in this browser (collapsed lanes, the key
 * hints): how one person looks at a shared board, never written into the
 * document. Missing or blocked storage just means nothing is remembered.
 */
const changeEvent = "vault:board-view-prefs";

function read(key: string) {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Not remembered; fine.
  }
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** A remembered list of strings (e.g. the headings of collapsed lanes). */
export function useStoredList(key: string): [readonly string[], (next: readonly string[]) => void] {
  const raw = useSyncExternalStore(subscribe, () => read(key), () => "");
  const list = useMemo(() => {
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  }, [raw]);
  const save = useCallback((next: readonly string[]) => write(key, next.length ? JSON.stringify(next) : null), [key]);
  return [list, save];
}

/** A remembered on/off switch. */
export function useStoredFlag(key: string): [boolean, (value: boolean) => void] {
  const raw = useSyncExternalStore(subscribe, () => read(key), () => "");
  const save = useCallback((value: boolean) => write(key, value ? "1" : null), [key]);
  return [raw === "1", save];
}
