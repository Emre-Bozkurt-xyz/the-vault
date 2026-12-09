"use client";

import { cn } from "@/lib/utils";

import type { Freshness } from "./lib/freshness";

/** The freshness ring: empties as the item ages, colour says what to do. */
export function Ring({ freshness, size = 20 }: { freshness: Freshness; size?: number }) {
  const r = 7.5;
  const c = 2 * Math.PI * r;
  const { state } = freshness;
  const filled = state === "past" || state === "today" ? 1 : (freshness.remaining ?? 0);
  return (
    <svg
      className={cn("vault-pantry-ring", `vault-pantry-ring--${state}`)}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
    >
      <circle className="vault-pantry-ring-track" cx="10" cy="10" r={r} />
      {state !== "none" ? (
        <circle
          className="vault-pantry-ring-arc"
          cx="10"
          cy="10"
          r={r}
          strokeDasharray={state === "check" ? "2.5 2.5" : `${(filled * c).toFixed(2)} ${c.toFixed(2)}`}
          transform="rotate(-90 10 10)"
        />
      ) : null}
    </svg>
  );
}

