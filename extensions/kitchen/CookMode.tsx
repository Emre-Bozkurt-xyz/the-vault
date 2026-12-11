"use client";

import { ChevronLeft, ChevronRight, ListChecks, Sun, Timer, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

import { formatClock, ingredientsInStep, timersIn } from "./lib/steps";

export type CookIngredient = { key: number; group: string | null; amount: string; name: string; note: string };

type RunningTimer = {
  id: number;
  label: string;
  step: number;
  seconds: number;
  endsAt: number;
};

function newTimer(id: number, label: string, step: number, seconds: number): RunningTimer {
  return { id, label, step, seconds, endsAt: Date.now() + seconds * 1000 };
}

/** Three short beeps, without an audio file. */
function beep() {
  try {
    const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const audio = new AudioContextClass();
    [0, 0.35, 0.7].forEach((offset) => {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.25);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(audio.currentTime + offset);
      oscillator.stop(audio.currentTime + offset + 0.3);
    });
    window.setTimeout(() => void audio.close(), 1500);
  } catch {
    // No sound is better than a broken cook mode.
  }
  navigator.vibrate?.([200, 120, 200, 120, 200]);
}

type WakeLockSentinelLike = { release: () => Promise<void> };
type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

/** Keeps the screen on while `active`; true once the browser agreed. */
function useWakeLock(active: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!active) return;
    const wakeLock = (navigator as WakeLockNavigator).wakeLock;
    if (!wakeLock) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const request = () => {
      wakeLock
        .request("screen")
        .then((lock) => {
          if (cancelled) void lock.release();
          else {
            sentinel = lock;
            setHeld(true);
          }
        })
        .catch(() => setHeld(false));
    };
    request();
    // The browser drops the lock when the page is hidden; take it again on return.
    const onVisible = () => {
      if (document.visibilityState === "visible") request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release();
      setHeld(false);
    };
  }, [active]);
  return held;
}

export function CookMode({
  open,
  title,
  steps,
  ingredients,
  ticked,
  onToggle,
  onClose,
  onFinish,
}: {
  open: boolean;
  title: string;
  /** null while loading. */
  steps: string[] | null;
  ingredients: CookIngredient[];
  ticked: ReadonlySet<number>;
  onToggle: (key: number) => void;
  onClose: () => void;
  onFinish: () => void;
}) {
  const [step, setStep] = useState(0);
  const [showIngredients, setShowIngredients] = useState(false);
  const [timers, setTimers] = useState<RunningTimer[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const alerted = useRef(new Set<number>());
  const nextId = useRef(1);
  const awake = useWakeLock(open);

  const count = steps?.length ?? 0;
  const current = steps && count ? steps[Math.min(step, count - 1)] : null;
  const stepTimers = current ? timersIn(current) : [];
  // What this step uses, with amounts: "3 tbsp butter · 4 garlic cloves".
  const stepUses = current ? ingredientsInStep(current, ingredients).filter((ingredient) => ingredient.amount) : [];

  // Timers keep running while the cook moves between steps (or closes the view).
  useEffect(() => {
    if (timers.length === 0) return;
    const interval = window.setInterval(() => {
      const at = Date.now();
      setNow(at);
      for (const timer of timers) {
        if (timer.endsAt <= at && !alerted.current.has(timer.id)) {
          alerted.current.add(timer.id);
          beep();
        }
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [timers]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") setStep((value) => Math.min(value + 1, Math.max(0, count - 1)));
      if (event.key === "ArrowLeft") setStep((value) => Math.max(0, value - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, count]);

  const start = (short: string, seconds: number) => {
    const timer = newTimer(nextId.current++, short, step, seconds);
    setNow(timer.endsAt - seconds * 1000);
    setTimers((list) => [...list, timer]);
  };
  const dismiss = (id: number) => setTimers((list) => list.filter((timer) => timer.id !== id));
  const last = count === 0 || step >= count - 1;

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent
        showCloseButton={false}
        className="vault-pantry-dialog vault-cook top-0 left-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none data-open:zoom-in-100 data-closed:zoom-out-100"
      >
        <header className="vault-cook-header">
          <button type="button" className="vault-cook-icon" aria-label="Close cook mode" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
          <div className="vault-cook-heading">
            <DialogTitle className="vault-cook-title">{title}</DialogTitle>
            <DialogDescription className="vault-cook-sub">
              {count ? `Step ${Math.min(step, count - 1) + 1} of ${count}` : steps ? "No numbered steps" : "Loading steps…"}
              {awake ? (
                <span className="vault-cook-awake">
                  <Sun aria-hidden="true" /> Screen stays on
                </span>
              ) : null}
            </DialogDescription>
          </div>
        </header>

        {count > 1 ? (
          <div className="vault-cook-progress" aria-hidden="true">
            {steps!.map((_, index) => (
              <button
                key={index}
                type="button"
                tabIndex={-1}
                className={cn(index <= step && "is-done")}
                onClick={() => setStep(index)}
              />
            ))}
          </div>
        ) : null}

        {timers.length > 0 ? (
          <ul className="vault-cook-timers" aria-label="Timers">
            {timers.map((timer) => {
              const left = (timer.endsAt - now) / 1000;
              const done = left <= 0;
              return (
                <li key={timer.id} className={cn("vault-cook-timer", done && "is-done")}>
                  <Timer aria-hidden="true" />
                  <span className="vault-cook-timer-clock" role="timer">
                    {done ? "Done" : formatClock(left)}
                  </span>
                  <span className="vault-cook-timer-label">
                    Step {timer.step + 1} · {timer.label}
                  </span>
                  <button type="button" aria-label={done ? "Dismiss timer" : "Cancel timer"} onClick={() => dismiss(timer.id)}>
                    <X aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        <main className="vault-cook-main">
          {current ? (
            <>
              <p className="vault-cook-step" aria-live="polite">
                {current}
              </p>
              {stepUses.length > 0 ? (
                <p className="vault-cook-uses" aria-label="This step uses">
                  {stepUses.map((ingredient, index) => (
                    <span key={ingredient.key}>
                      {index > 0 ? <span className="vault-cook-uses-sep"> · </span> : null}
                      <strong>{ingredient.amount}</strong> {ingredient.name}
                    </span>
                  ))}
                </p>
              ) : null}
              {stepTimers.length > 0 ? (
                <div className="vault-cook-step-timers">
                  {stepTimers.map((timer, index) => (
                    <button
                      key={index}
                      type="button"
                      className="vault-cook-start"
                      aria-label={`Start ${timer.short} timer`}
                      onClick={() => start(timer.short, timer.seconds)}
                    >
                      <Timer aria-hidden="true" />
                      {timer.short}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          ) : steps ? (
            <p className="vault-cook-empty">
              Write the steps as a numbered list after the ingredient card, and they show here one at a time.
            </p>
          ) : null}
        </main>

        {showIngredients ? (
          <section className="vault-cook-sheet" aria-label="Ingredients">
            <ul>
              {ingredients.map((ingredient, index) => (
                <li key={ingredient.key}>
                  {ingredient.group && ingredient.group !== ingredients[index - 1]?.group ? (
                    <p className="vault-pantry-eyebrow">{ingredient.group}</p>
                  ) : null}
                  <button
                    type="button"
                    aria-pressed={ticked.has(ingredient.key)}
                    className={cn("vault-cook-ingredient", ticked.has(ingredient.key) && "is-ticked")}
                    onClick={() => onToggle(ingredient.key)}
                  >
                    <span className="vault-cook-tick" aria-hidden="true" />
                    <span>
                      {ingredient.amount ? <strong>{ingredient.amount} </strong> : null}
                      {ingredient.name}
                      <span className="vault-ingredients-note">{ingredient.note}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <footer className="vault-cook-footer">
          <button
            type="button"
            className="vault-cook-nav"
            aria-label="Previous step"
            disabled={step === 0}
            onClick={() => setStep((value) => Math.max(0, value - 1))}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <button
            type="button"
            className={cn("vault-cook-toggle", showIngredients && "is-active")}
            aria-expanded={showIngredients}
            onClick={() => setShowIngredients((value) => !value)}
          >
            <ListChecks aria-hidden="true" />
            Ingredients
          </button>
          {last ? (
            <button type="button" className="vault-cook-next" onClick={onFinish}>
              I made this
            </button>
          ) : (
            <button type="button" className="vault-cook-next" onClick={() => setStep((value) => value + 1)}>
              Next
              <ChevronRight aria-hidden="true" />
            </button>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
