"use client";

import { useState } from "react";

import { addDaysToDayKey } from "@/lib/extension-api/dates";

import type { PantryItem } from "../lib/pantry";
import { Button, Chip, Sheet } from "../ui";
import { plural } from "../ui/words";
import { displayName } from "./shared";

/** "This week" and "a few weeks ago" as days back: a rough date is enough for a ring. */
export const TRIAGE_DAYS = { week: 3, weeks: 21, month: 45 } as const;

/**
 * Dating undated things that go off (docs/33_KITCHEN_POLISH_PLAN.md §4.3):
 * first one question for all of them ("All of these came in…"), then, if
 * asked for, one card each. "Not sure" is an answer: the pantry stops asking
 * about those until something new arrives undated.
 */
export function TriageSheet({
  open,
  items,
  today,
  where,
  onClose,
  onDateAll,
  onDate,
  onNotSure,
}: {
  open: boolean;
  items: PantryItem[];
  today: string;
  /** "the fridge", "the fridge and freezer". */
  where: string;
  onClose: () => void;
  onDateAll: (items: PantryItem[], daysAgo: number) => void;
  onDate: (item: PantryItem, dates: PantryItem["dates"]) => void;
  onNotSure: (items: PantryItem[]) => void;
}) {
  const [oneByOne, setOneByOne] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  // Each opening starts with the question for all (state adjusted during render).
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setOneByOne(false);
      setSkipped(new Set());
    }
  }

  const close = () => onClose();

  if (!oneByOne) {
    return (
      <Sheet
        open={open && items.length > 0}
        onClose={close}
        className="vault-pantry-dialog"
        eyebrow={`${plural(items.length, "thing")} in ${where} with no date`}
        title="All of these came in…"
        footer={
          <Button variant="quiet" block onClick={() => setOneByOne(true)}>
            Different days? One at a time
          </Button>
        }
      >
        <div className="vault-pantry-triage-names" aria-label="Without a date">
          {items.map((item) => (
            <Chip key={`${item.line}:${item.raw}`}>{displayName(item.name)}</Chip>
          ))}
        </div>
        <div className="vault-pantry-triage">
          <Button onClick={() => onDateAll(items, TRIAGE_DAYS.week)}>This week</Button>
          <Button onClick={() => onDateAll(items, TRIAGE_DAYS.weeks)}>A few weeks ago</Button>
          <Button variant="quiet" className="vault-pantry-triage-wide" onClick={() => onNotSure(items)}>
            Not sure
          </Button>
        </div>
      </Sheet>
    );
  }

  const queue = items.filter((item) => !skipped.has(item.raw));
  const card = queue[0] ?? null;
  if (!card) {
    return (
      <Sheet
        open={open}
        onClose={close}
        className="vault-pantry-dialog"
        title="That's all of them"
        subtitle="Their rings fill in now. New things get today's date on their own."
        footer={
          <Button variant="primary" block onClick={close}>
            Done
          </Button>
        }
      />
    );
  }

  const bought = (days: number) => onDate(card, { bought: addDaysToDayKey(today, -days) });
  return (
    <Sheet
      open={open}
      onClose={close}
      className="vault-pantry-dialog"
      eyebrow={`${queue.length} left · ${card.location ?? "Pantry"}`}
      title={displayName(card.name)}
      subtitle="When did this come in?"
      footer={
        <Button
          variant="quiet"
          block
          onClick={() => {
            onNotSure([card]);
            setSkipped((value) => new Set(value).add(card.raw));
          }}
        >
          Not sure
        </Button>
      }
    >
      <div className="vault-pantry-triage">
        <Button onClick={() => bought(TRIAGE_DAYS.week)}>This week</Button>
        <Button onClick={() => bought(TRIAGE_DAYS.weeks)}>A few weeks ago</Button>
        <Button className="vault-pantry-triage-wide" onClick={() => bought(TRIAGE_DAYS.month)}>
          A month or more
        </Button>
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
