"use client";

import { useState } from "react";

import { addDaysToDayKey } from "@/lib/extension-api/dates";

import type { PantryItem } from "../lib/pantry";
import { Button, Sheet } from "../ui";

/**
 * Dating undated stock, one card at a time. Step 2 of
 * docs/33_KITCHEN_POLISH_PLAN.md (§4.3) narrows it to things that go off.
 */
export function TriageSheet({
  open,
  items,
  today,
  onClose,
  onDate,
}: {
  open: boolean;
  items: PantryItem[];
  today: string;
  onClose: () => void;
  onDate: (item: PantryItem, dates: PantryItem["dates"]) => void;
}) {
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const queue = items.filter((item) => !skipped.has(item.raw));
  const card = queue[0] ?? null;
  const bought = (days: number) => card && onDate(card, { bought: addDaysToDayKey(today, -days) });

  if (!card) {
    return (
      <Sheet
        open={open}
        onClose={onClose}
        className="vault-pantry-dialog"
        title="Everything has a date"
        subtitle="Rings fill in for every item now. New things get today's date on their own."
        footer={
          <Button variant="primary" block onClick={onClose}>
            Back to the kitchen
          </Button>
        }
      />
    );
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      className="vault-pantry-dialog"
      eyebrow={`${queue.length} left without a date · ${card.location ?? "Pantry"}`}
      title={card.name}
      subtitle="When did this come in?"
      footer={
        <Button variant="quiet" block onClick={() => setSkipped((value) => new Set(value).add(card.raw))}>
          Skip
        </Button>
      }
    >
      <div className="vault-pantry-triage">
        <button type="button" className="vault-pantry-button" onClick={() => bought(3)}>
          This week
        </button>
        <button type="button" className="vault-pantry-button" onClick={() => bought(21)}>
          A few weeks ago
        </button>
        <button type="button" className="vault-pantry-button" onClick={() => bought(45)}>
          A month or more
        </button>
      </div>
      <label className="vault-pantry-printed">
        It has a printed date
        <input
          type="date"
          min={addDaysToDayKey(today, -400)}
          onChange={(event) => {
            if (event.target.value) onDate(card, { exp: event.target.value });
          }}
        />
      </label>
    </Sheet>
  );
}
