"use client";

import { Check, Plus } from "lucide-react";
import { useState } from "react";

import { addDaysToDayKey } from "@/lib/extension-api/dates";
import { cn } from "@/lib/utils";

import { refOf, type ItemRef } from "../lib/ops";
import type { PantryItem } from "../lib/pantry";
import { Button, Sheet } from "../ui";
import { plural, WORDS } from "../ui/words";
import type { OtherKitchen } from "./shared";

/**
 * The shopping list: tick what you bought, then Put away (pinned at the
 * bottom). Full screen on a phone. Step 5 of docs/33_KITCHEN_POLISH_PLAN.md
 * (§4.6) makes it a real list.
 */
export function ShoppingSheet({
  open,
  name,
  items,
  today,
  editable,
  elsewhereOf,
  onClose,
  onAdd,
  onPutAway,
}: {
  open: boolean;
  name: string;
  items: PantryItem[];
  today: string;
  editable: boolean;
  elsewhereOf: (name: string) => OtherKitchen[];
  onClose: () => void;
  onAdd: (text: string) => void;
  onPutAway: (refs: ItemRef[], bought: string) => void;
}) {
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [offset, setOffset] = useState(0);
  const [text, setText] = useState("");
  const keyOf = (item: PantryItem) => `${item.line}:${item.raw}`;
  const chosen = items.filter((item) => ticked.has(keyOf(item)));
  const byLocation = new Map<string, PantryItem[]>();
  for (const item of items) {
    const location = item.location ?? "Other";
    byLocation.set(location, [...(byLocation.get(location) ?? []), item]);
  }

  const close = () => {
    setTicked(new Set());
    onClose();
  };

  const footer = editable ? (
    <>
      <div className="vault-pantry-chips vault-pantry-shop-bought" role="group" aria-label="Bought">
        <span className="vault-pantry-dialog-label">Bought</span>
        {["Today", "Yesterday", "2 days ago"].map((label, index) => (
          <button
            key={label}
            type="button"
            aria-pressed={offset === index}
            className={cn("vault-pantry-chip", offset === index && "is-active")}
            onClick={() => setOffset(index)}
          >
            {label}
          </button>
        ))}
      </div>
      <Button
        variant="primary"
        block
        disabled={chosen.length === 0}
        onClick={() => {
          onPutAway(chosen.map(refOf), addDaysToDayKey(today, -offset));
          setTicked(new Set());
        }}
      >
        {chosen.length ? `${WORDS.putAway} ${plural(chosen.length, "item")}` : "Tick what you bought"}
      </Button>
    </>
  ) : null;

  return (
    <Sheet
      open={open}
      onClose={close}
      variant="full"
      className="vault-pantry-dialog"
      eyebrow="Shopping for"
      title={name}
      footer={footer}
    >
      <div className="vault-pantry-shop">
        {items.length === 0 ? <p className="vault-pantry-empty">The list is empty.</p> : null}
        {[...byLocation].map(([location, entries]) => (
          <div key={location}>
            <p className="vault-pantry-eyebrow">{location}</p>
            <ul className="vault-pantry-list">
              {entries.map((item) => {
                const on = ticked.has(keyOf(item));
                const others = elsewhereOf(item.name);
                return (
                  <li key={keyOf(item)}>
                    <button
                      type="button"
                      className={cn("vault-pantry-shop-row", on && "is-on")}
                      aria-pressed={on}
                      onClick={() =>
                        setTicked((value) => {
                          const next = new Set(value);
                          if (next.has(keyOf(item))) next.delete(keyOf(item));
                          else next.add(keyOf(item));
                          return next;
                        })
                      }
                    >
                      <span className="vault-pantry-check" aria-hidden="true">
                        {on ? <Check /> : null}
                      </span>
                      <span className="vault-pantry-row-text">
                        <span className="vault-pantry-row-name">{item.name}</span>
                        {others.length ? (
                          <span className="vault-pantry-row-sub vault-pantry-hint">Have some at {others.map((k) => k.name).join(", ")}</span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {editable ? (
          <label className="vault-pantry-search vault-pantry-search--dashed">
            <Plus aria-hidden="true" />
            <span className="sr-only">Add to the list</span>
            <input
              value={text}
              placeholder="Add to the list…"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && text.trim()) {
                  onAdd(text.trim());
                  setText("");
                }
              }}
            />
          </label>
        ) : null}
      </div>
    </Sheet>
  );
}
