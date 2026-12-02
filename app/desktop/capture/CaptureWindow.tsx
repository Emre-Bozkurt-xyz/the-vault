"use client";

import { useEffect, useState, type ReactNode } from "react";

import { TaskCaptureInput } from "@/components/tasks/TaskCaptureInput";
import {
  finishCapture,
  hideCapture,
  onCaptureShown,
  openMainFromCapture,
} from "@/lib/desktop/capture";

/**
 * The quick-capture popup's body (docs/27_DESKTOP_APP_PLAN.md §9): the same
 * field, parsing and live chips as the in-app quick-add dialog. Enter saves and
 * hands over to the shell (`capture_done`), Esc dismisses (`capture_hide`), and
 * each time the shell shows the window the field starts empty and focused.
 *
 * In a normal browser tab the native calls are no-ops, so it is just a page:
 * a task is saved and the field clears.
 */
export function CaptureWindow() {
  // Bumped on every `capture-shown`: remounting the field clears it, drops a
  // stale error and focuses it again (it autofocuses on mount).
  const [round, setRound] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onCaptureShown(() => {
        setError(null);
        setRound((value) => value + 1);
      }),
    [],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // The `#` document picker stops Escape itself while it is open.
      if (event.key === "Escape") {
        event.preventDefault();
        void hideCapture();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <Frame>
      <p className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground">Add task</p>
      <TaskCaptureInput
        key={round}
        size="dialog"
        autoFocus
        onCaptured={() => {
          setError(null);
          void finishCapture();
        }}
        onFailed={setError}
      />
      {error ? (
        <p className="mt-1.5 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <p className="mt-auto pt-2 text-xs text-muted-foreground/80">Enter to add · Esc to close</p>
    </Frame>
  );
}

/** Signed out, or Tasks is off: a line of text and a way into the main window. */
export function CaptureNotice({ children }: { children: ReactNode }) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") void hideCapture();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <Frame>
      <div className="flex flex-1 flex-col items-start justify-center gap-3">
        <p className="text-base font-medium">{children}</p>
        <button
          type="button"
          autoFocus
          onClick={() => void openMainFromCapture()}
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Open Vault
        </button>
      </div>
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main
      data-capture-window
      className="flex min-h-dvh w-full justify-center overflow-hidden bg-background text-foreground"
    >
      <div className="flex min-h-dvh w-full max-w-[680px] flex-col px-5 pb-3 pt-4">{children}</div>
    </main>
  );
}
