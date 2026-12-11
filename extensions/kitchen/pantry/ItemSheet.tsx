"use client";

import { Check, X } from "lucide-react";
import { useState } from "react";

import { addDaysToDayKey, parseNaturalDate } from "@/lib/extension-api/dates";
import { cn } from "@/lib/utils";

import { freshnessLabel, freshnessOf, storageOf, type ShelfLifeRule } from "../lib/freshness";
import { refOf, type PantryOp } from "../lib/ops";
import type { PantryItem } from "../lib/pantry";
import { Button, Menu, Sheet } from "../ui";
import { capitalize, dayWords, timeLeftWords, WORDS } from "../ui/words";
import { amountText, LEVEL_LABEL, type OtherKitchen } from "./shared";

function DateField({
  label,
  value,
  today,
  direction,
  chips,
  editable,
  onChange,
}: {
  label: string;
  value: string | undefined;
  today: string;
  direction: "past" | "future";
  chips: Array<{ label: string; day: string }>;
  editable: boolean;
  onChange: (day: string | undefined) => void;
}) {
  const [text, setText] = useState("");
  const parsed = text.trim() ? parseNaturalDate(text, today, { direction }) : null;
  return (
    <div className="vault-pantry-date">
      <span className="vault-pantry-date-label">{label}</span>
      <span className="vault-pantry-date-value">{value ? capitalize(dayWords(value, today)) : "—"}</span>
      {editable ? (
        <span className="vault-pantry-date-actions">
          {chips.map((chip) => (
            <button key={chip.label} type="button" className="vault-pantry-chip" onClick={() => onChange(chip.day)}>
              {chip.label}
            </button>
          ))}
          <input
            className="vault-pantry-date-input"
            value={text}
            aria-label={`${label}: type a date`}
            placeholder={direction === "past" ? "e.g. last fri" : "e.g. dec 20"}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && parsed) {
                onChange(parsed.day);
                setText("");
              }
            }}
          />
          {value ? (
            <button type="button" className="vault-pantry-chip" aria-label={`Clear ${label}`} onClick={() => onChange(undefined)}>
              <X aria-hidden="true" />
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/**
 * One item: where it is, how much, its dates and note; Used up (or Restock)
 * and the shopping list pinned at the bottom, the rest under ⋯. Step 4 of
 * docs/33_KITCHEN_POLISH_PLAN.md (§4.4) redesigns the body.
 */
export function ItemSheet({
  item,
  today,
  lifeRules,
  locations,
  editable,
  otherKitchens,
  onClose,
  onOp,
  onToss,
  onMove,
}: {
  item: PantryItem | null;
  today: string;
  lifeRules: readonly ShelfLifeRule[];
  locations: string[];
  editable: boolean;
  otherKitchens: OtherKitchen[];
  onClose: () => void;
  onOp: (op: PantryOp, message?: string) => void;
  onToss: () => void;
  onMove: (kitchen: OtherKitchen) => void;
}) {
  const freshness = item ? freshnessOf(item, today, lifeRules) : null;
  const ref = item ? refOf(item) : null;
  const yesterday = addDaysToDayKey(today, -1);

  const status =
    !item || !freshness
      ? ""
      : item.out
        ? WORDS.ranOut
        : freshness.state === "none"
          ? "No date yet"
          : freshness.state === "fresh" && freshness.useBy
            ? freshness.estimated && freshness.daysLeft !== null
              ? capitalize(timeLeftWords(freshness.daysLeft, true))
              : `Good until ${dayWords(freshness.useBy, today)}`
            : capitalize(freshnessLabel(freshness));

  const footer =
    editable && item && ref ? (
      <>
        {item.out ? (
          <Button
            variant="primary"
            onClick={() => {
              onOp({ op: "restock", ref, today }, `${item.name} restocked`);
              onClose();
            }}
          >
            {WORDS.restock}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              onOp({ op: "out", ref }, `${item.name} used up`);
              onClose();
            }}
          >
            {WORDS.usedUp}
          </Button>
        )}
        <Button onClick={() => onOp({ op: "setBuy", ref, buy: !item.buy })}>
          {item.buy ? (
            <>
              <Check aria-hidden="true" /> On the list
            </>
          ) : (
            "Add to list"
          )}
        </Button>
        <Menu
          label={`More for ${item.name}`}
          items={[
            ...(!item.out
              ? [
                  {
                    label: WORDS.tossed,
                    onSelect: () => {
                      onToss();
                      onClose();
                    },
                  },
                ]
              : []),
            ...otherKitchens.map((kitchen) => ({ label: `Move to ${kitchen.name}`, onSelect: () => onMove(kitchen) })),
            {
              label: WORDS.delete,
              danger: true,
              separated: true,
              onSelect: () => {
                onOp({ op: "remove", ref }, `Deleted ${item.name}`);
                onClose();
              },
            },
          ]}
        />
      </>
    ) : null;

  return (
    <Sheet
      open={item !== null}
      onClose={onClose}
      className="vault-pantry-dialog"
      title={item?.name ?? ""}
      subtitle={status}
      subtitleClassName={freshness ? cn("vault-pantry-state", `vault-pantry-state--${freshness.state}`) : undefined}
      footer={footer}
    >
      {item && ref && freshness ? (
        <>
          {locations.length > 1 ? (
            <div className="vault-pantry-segment" role="group" aria-label="Location">
              {locations.map((location) => (
                <button
                  key={location}
                  type="button"
                  disabled={!editable}
                  aria-pressed={item.location === location}
                  className={cn(item.location === location && "is-active")}
                  onClick={() =>
                    onOp(
                      { op: "move", ref, location, today },
                      storageOf(location) === "freezer" ? `Frozen · its clock is paused` : `Moved to ${location}`,
                    )
                  }
                >
                  {location}
                </button>
              ))}
            </div>
          ) : null}

          {editable && !item.out ? (
            <div className="vault-pantry-dialog-group">
              <p className="vault-pantry-dialog-label">Amount</p>
              <div className="vault-pantry-chips">
                {item.amount.kind === "count" ? (
                  <>
                    <button type="button" className="vault-pantry-chip" onClick={() => onOp({ op: "use", ref })}>
                      − 1
                    </button>
                    <span className="vault-pantry-chip is-active">{amountText(item.amount)}</span>
                    <button type="button" className="vault-pantry-chip" onClick={() => onOp({ op: "more", ref })}>
                      + 1
                    </button>
                  </>
                ) : item.amount.kind === "measure" ? (
                  <>
                    <span className="vault-pantry-chip is-active">{amountText(item.amount)}</span>
                    <button
                      type="button"
                      className="vault-pantry-chip"
                      onClick={() => onOp({ op: "use", ref, by: item.amount.kind === "measure" ? item.amount.value / 4 : undefined })}
                    >
                      Used a quarter
                    </button>
                    <button type="button" className="vault-pantry-chip" onClick={() => onOp({ op: "use", ref })}>
                      Used half
                    </button>
                  </>
                ) : (
                  (["full", "half", "low"] as const).map((level) => (
                    <button
                      key={level}
                      type="button"
                      className={cn("vault-pantry-chip", item.amount.kind === "level" && item.amount.level === level && "is-active")}
                      onClick={() => onOp({ op: "setAmount", ref, amount: { kind: "level", level } })}
                    >
                      {LEVEL_LABEL[level]}
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}

          <div className="vault-pantry-dates">
            <DateField
              label={storageOf(item.location) === "freezer" ? "Frozen" : "Bought"}
              value={storageOf(item.location) === "freezer" ? (item.dates.frozen ?? item.dates.bought) : item.dates.bought}
              today={today}
              direction="past"
              editable={editable}
              chips={[
                { label: "Today", day: today },
                { label: "Yesterday", day: yesterday },
              ]}
              onChange={(day) =>
                onOp({ op: "setDates", ref, dates: storageOf(item.location) === "freezer" ? { frozen: day } : { bought: day } })
              }
            />
            <DateField
              label="Opened"
              value={item.dates.opened}
              today={today}
              direction="past"
              editable={editable}
              chips={item.dates.opened ? [] : [{ label: "Today", day: today }]}
              onChange={(day) => onOp({ op: "setDates", ref, dates: { opened: day } }, day ? `${item.name} opened ${dayWords(day, today)}` : undefined)}
            />
            <DateField
              label="Best before"
              value={item.dates.exp}
              today={today}
              direction="future"
              editable={editable}
              chips={[]}
              onChange={(day) => onOp({ op: "setDates", ref, dates: { exp: day } })}
            />
          </div>

          {item.note ? <p className="vault-pantry-note">{item.note}</p> : null}
        </>
      ) : null}
    </Sheet>
  );
}
