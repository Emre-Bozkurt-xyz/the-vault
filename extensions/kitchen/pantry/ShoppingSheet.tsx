"use client";

import { Check, Plus } from "lucide-react";
import { useState } from "react";

import { addDaysToDayKey } from "@/lib/extension-api/dates";
import { cn } from "@/lib/utils";

import { refOf, type PantryOp } from "../lib/ops";
import { amountWords, normalizeName, type PantryItem } from "../lib/pantry";
import { placeFor } from "../lib/quick-add";
import { Button, Menu, Row, Segmented, Select, Sheet } from "../ui";
import { dayWords, plural, WORDS } from "../ui/words";
import { displayName, type OtherKitchen } from "./shared";

/** "2 lb Ground beef": what a To-buy line says, as one line of text to edit. */
function buyText(item: PantryItem): string {
  const amount = amountWords(item.amount);
  return `${amount ? `${amount} ` : ""}${item.name}${item.note ? ` — ${item.note}` : ""}`;
}

/**
 * The shopping list (docs/33_KITCHEN_POLISH_PLAN.md §4.6): stock marked to
 * buy and the To buy section, one list. A tick is written to the document
 * (`:got`), so it survives a reload and is shared with whoever else shops.
 * Full screen on a phone: big rows, the add field pinned at the bottom, and
 * "Put away N" above it once something is ticked. Put away asks where a new
 * thing goes only when neither its past nor its kind says.
 */
export function ShoppingSheet({
  open,
  name,
  items,
  stock,
  locations,
  today,
  editable,
  elsewhereOf,
  onClose,
  onOp,
}: {
  open: boolean;
  name: string;
  /** The list: stock lines with `:buy`, then To-buy lines. */
  items: PantryItem[];
  /** Every line of the pantry, to know where a new thing goes. */
  stock: PantryItem[];
  locations: string[];
  today: string;
  editable: boolean;
  elsewhereOf: (name: string) => OtherKitchen[];
  onClose: () => void;
  onOp: (ops: PantryOp[], message?: string) => void;
}) {
  const [offset, setOffset] = useState("0");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [places, setPlaces] = useState<Record<string, string>>({});
  const keyOf = (item: PantryItem) => `${item.line}:${item.raw}`;

  const ticked = items.filter((item) => item.got);
  const unknown = ticked.filter((item) => item.toBuy && placeFor(item.name, locations, stock) === null);
  const unplaced = unknown.filter((item) => !places[normalizeName(item.name)]);
  const bought = addDaysToDayKey(today, -Number(offset));

  const putAway = () => {
    const chosen: Record<string, string> = {};
    for (const item of unknown) {
      const place = places[normalizeName(item.name)];
      if (place) chosen[normalizeName(item.name)] = place;
    }
    onOp(
      [{ op: "putAway", today, bought, places: chosen }],
      `${plural(ticked.length, "item")} put away · bought ${dayWords(bought, today)}`,
    );
    setPlaces({});
    onClose();
  };

  const add = () => {
    if (!text.trim()) return;
    onOp([{ op: "list", names: [text.trim()] }]);
    setText("");
  };

  const footer = editable ? (
    <div className="vault-pantry-shop-foot">
      {ticked.length ? (
        <div className="vault-pantry-shop-put">
          <Select
            className="vault-pantry-shop-when"
            label="Bought"
            value={offset}
            onChange={setOffset}
            options={[
              { value: "0", label: "Bought today" },
              { value: "1", label: "Yesterday" },
              { value: "2", label: "2 days ago" },
            ]}
          />
          <Button variant="primary" disabled={unplaced.length > 0} onClick={putAway}>
            {unplaced.length ? `Where ${unplaced.length === 1 ? "does 1 go" : `do ${unplaced.length} go`}?` : `${WORDS.putAway} ${plural(ticked.length, "item")}`}
          </Button>
        </div>
      ) : null}
      <label className="vault-pantry-search vault-pantry-shop-add">
        <Plus aria-hidden="true" />
        <span className="sr-only">Add to the list</span>
        <input
          value={text}
          placeholder="Add to the list… e.g. 2 lb ground beef"
          enterKeyHint="done"
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
      </label>
    </div>
  ) : null;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      variant="full"
      className="vault-pantry-dialog vault-pantry-shopping"
      eyebrow="Shopping for"
      title={name}
      subtitle={
        items.length === 0
          ? undefined
          : items.length === ticked.length
            ? "Everything is in the basket"
            : `${plural(items.length - ticked.length, "thing")} to get${ticked.length ? ` · ${ticked.length} in the basket` : ""}`
      }
      footer={footer}
    >
      {items.length === 0 ? (
        <p className="vault-pantry-empty">
          <Check aria-hidden="true" /> Nothing to buy. Add something below, or from an item&apos;s sheet.
        </p>
      ) : (
        <ul className="vault-pantry-shop" aria-label="Shopping list">
          {items.map((item) => {
            const key = keyOf(item);
            const others = elsewhereOf(item.name);
            const amount = item.toBuy ? amountWords(item.amount) : "";
            const detail = [
              item.toBuy ? item.note : item.out ? `ran out · ${item.location ?? ""}`.replace(/ · $/, "") : item.amount.kind === "level" ? `${amountWords(item.amount).toLowerCase()} · ${item.location ?? ""}` : item.location,
              others.length ? `${others.map((kitchen) => kitchen.name).join(", ")} has some` : null,
            ].filter(Boolean);
            const asking = unknown.includes(item);
            if (editing === key) {
              return (
                <li key={key} className="vault-pantry-shop-item is-editing">
                  <input
                    className="vault-pantry-field"
                    value={editText}
                    aria-label={`Change ${item.name}`}
                    autoFocus
                    enterKeyHint="done"
                    onChange={(event) => setEditText(event.target.value)}
                    onBlur={() => {
                      if (editText.trim() && editText.trim() !== buyText(item)) onOp([{ op: "editBuy", ref: refOf(item), text: editText }]);
                      setEditing(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                      if (event.key === "Escape") {
                        event.stopPropagation();
                        setEditing(null);
                      }
                    }}
                  />
                </li>
              );
            }
            return (
              <li key={key} className={cn("vault-pantry-shop-item", item.got && "is-got")}>
                <Row
                  as="div"
                  className="vault-pantry-shop-row"
                  pressed={item.got}
                  openLabel={`${amount ? `${amount} ` : ""}${displayName(item.name)}`}
                  onOpen={editable ? () => onOp([{ op: "got", ref: refOf(item), got: !item.got }]) : undefined}
                  leading={<span className="vault-pantry-check">{item.got ? <Check aria-hidden="true" /> : null}</span>}
                  title={
                    <>
                      {amount ? <span className="vault-pantry-shop-amount">{amount} </span> : null}
                      {displayName(item.name)}
                    </>
                  }
                  detail={detail.length ? detail.join(" · ") : null}
                  trailing={
                    editable ? (
                      <Menu
                        label={`More for ${item.name}`}
                        items={[
                          ...(item.toBuy
                            ? [
                                {
                                  label: "Change amount or note",
                                  onSelect: () => {
                                    setEditText(buyText(item));
                                    setEditing(key);
                                  },
                                },
                              ]
                            : []),
                          { label: "Take off the list", onSelect: () => onOp([{ op: "setBuy", ref: refOf(item), buy: false }]) },
                        ]}
                      />
                    ) : null
                  }
                />
                {asking && editable ? (
                  <div className="vault-pantry-shop-place">
                    <span>Where does it go?</span>
                    <Segmented
                      label={`Where ${item.name} goes`}
                      value={places[normalizeName(item.name)] ?? null}
                      options={locations.map((location) => ({ value: location, label: location }))}
                      onChange={(location) => setPlaces((value) => ({ ...value, [normalizeName(item.name)]: location }))}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
