"use client";

import { useState, type Dispatch, type SetStateAction } from "react";

function sameValue(first: unknown, second: unknown) {
  return first === second || JSON.stringify(first) === JSON.stringify(second);
}

/**
 * `useState` for a settings form seeded from stored values, that also follows
 * those stored values when they change while it is open: another tab or device
 * saved a setting, the live `settings` notice refreshed the layout, and the
 * settings modal reloaded its data (docs/29_LIVE_UPDATES_PLAN.md §2.3).
 *
 * A new stored value replaces the form's state only while the form still shows
 * the previous stored value. A form holding a change of its own (its save not
 * back yet, or a save that echoes back) keeps it: nothing typed or picked here
 * is overwritten, and the tab that saved sees no flicker from its own echo.
 */
export function useServerSyncedState<T>(stored: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState(stored);
  const [lastStored, setLastStored] = useState(stored);

  // Adjusting state while rendering (React's "storing information from
  // previous renders"), so the new values show in the same paint.
  if (!sameValue(lastStored, stored)) {
    setLastStored(stored);
    if (sameValue(state, lastStored)) setState(stored);
  }

  return [state, setState];
}
