"use client";

import { ClipboardList, Search, ShoppingCart, X } from "lucide-react";
import { useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";

import { addDaysToDayKey } from "@/lib/extension-api/dates";
import type { BlockProps } from "@/lib/extension-api";
import { ExtensionDock, useViewportInsets } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import type { AddPlan } from "../lib/ops";
import { amountWords } from "../lib/pantry";
import type { QuickAddEntry } from "../lib/quick-add";
import { Button, IconButton, Select } from "../ui";
import { dayWords, plural, WORDS } from "../ui/words";

export type DockEntry = { entry: QuickAddEntry; plan: AddPlan };
export type EntryChange = { location?: string; bought?: string | null };

const KIND_WORDS: Record<AddPlan["kind"], string> = {
  new: "new",
  topUp: "",
  apart: "",
  restock: "back in stock",
  here: "",
};

/**
 * The pantry's dock (docs/33_KITCHEN_POLISH_PLAN.md §4.5): "Add or find",
 * fixed at the bottom of the screen above the phone navigation and the
 * keyboard while the pantry is on screen, in Live and Read mode alike.
 * Typing filters the list in place; a panel above the field shows each
 * entry as it will be added, with its place and date as chips that can be
 * changed first, and what happens to stock already there ("Eggs: 6 → 18").
 * Focused and empty, the panel offers "Paste a list".
 */
export function PantryDock({
  ctx,
  anchorRef,
  name,
  today,
  query,
  entries,
  locations,
  buyCount,
  onQuery,
  onChange,
  onAdd,
  onPasteList,
  onShop,
}: {
  ctx: BlockProps["ctx"];
  anchorRef: RefObject<HTMLElement | null>;
  name: string;
  today: string;
  query: string;
  entries: DockEntry[];
  locations: string[];
  buyCount: number;
  onQuery: (query: string) => void;
  onChange: (index: number, change: EntryChange) => void;
  onAdd: () => void;
  /** Opens the paste sheet, with a pasted list or empty. */
  onPasteList: (text?: string) => void;
  onShop: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const insets = useViewportInsets();
  const adding = entries.filter((entry) => entry.plan.kind !== "here" || entry.plan.ops.length > 0);
  const panel = entries.length > 0 || (focused && !query.trim());
  // The panel never covers more than about half of what is visible (less with the keyboard up).
  const style = { "--pantry-panel-max": `${Math.round((insets.visibleHeight || 640) * 0.45)}px` } as CSSProperties;

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onAdd();
    } else if (event.key === "Escape") {
      onQuery("");
    }
  };
  /** Keeps the field focused (and the keyboard up) when a panel button is tapped. */
  const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();
  const yesterday = addDaysToDayKey(today, -1);

  return (
    <ExtensionDock ctx={ctx} anchorRef={anchorRef} label={`Add to ${name}`} className="vault-pantry-dock">
      <div
        className="vault-pantry-bar"
        style={style}
        // The field, not the cart: focus coming back to the cart as the
        // shopping sheet closes must not open the panel.
        onFocus={(event) => {
          if (event.target instanceof HTMLInputElement) setFocused(true);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
        }}
      >
        {panel ? (
          <div className="vault-pantry-preview" role="status">
            {entries.length === 0 ? (
              <div className="vault-pantry-panel-empty">
                <p>Type to find something, or to add it: “12 eggs exp dec 20, milk”.</p>
                <Button onPointerDown={keepFocus} onClick={() => onPasteList()}>
                  <ClipboardList aria-hidden="true" /> Paste a list
                </Button>
              </div>
            ) : (
              <>
                <ul className="vault-pantry-suggest-list" aria-label={`Add to ${name}`}>
                  {entries.map(({ entry, plan }, index) => {
                    const bought = entry.draft.dates.bought ?? "";
                    const dayOptions = [
                      { value: today, label: "bought today" },
                      { value: yesterday, label: "bought yesterday" },
                      ...(bought && bought !== today && bought !== yesterday ? [{ value: bought, label: `bought ${dayWords(bought, today)}` }] : []),
                      { value: "", label: "no date" },
                    ];
                    const amount = amountWords(entry.draft.amount);
                    // The name is on the line already: "topped up: 4 → 7", "now 12".
                    const change = plan.kind === "topUp" && plan.note ? plan.note.slice(plan.note.indexOf(": ") + 2) : null;
                    const note = change
                      ? change.includes("→")
                        ? `topped up: ${change}`
                        : "fills in the amount" // the amount is on the line already
                      : (plan.note ?? KIND_WORDS[plan.kind]);
                    return (
                      <li key={index} className="vault-pantry-suggest">
                        <p className="vault-pantry-suggest-name">
                          <strong>{entry.draft.name}</strong>
                          {amount ? <span className="vault-pantry-suggest-amount">{amount}</span> : null}
                          {note ? <span className={cn("vault-pantry-suggest-note", plan.kind === "topUp" && "is-good", plan.kind === "apart" && "is-apart")}>{note}</span> : null}
                        </p>
                        <p className="vault-pantry-suggest-chips">
                          <Select
                            className="vault-pantry-pick"
                            label={`Where ${entry.draft.name} goes`}
                            value={entry.location}
                            options={[...new Set([...locations, entry.location])]}
                            onChange={(location) => onChange(index, { location })}
                          />
                          <Select
                            className="vault-pantry-pick"
                            label={`When ${entry.draft.name} was bought`}
                            value={bought}
                            options={dayOptions}
                            onChange={(day) => onChange(index, { bought: day || null })}
                          />
                          {entry.draft.dates.exp ? <span className="vault-pantry-pill">best before {dayWords(entry.draft.dates.exp, today)}</span> : null}
                        </p>
                      </li>
                    );
                  })}
                </ul>
                <Button variant="primary" block disabled={adding.length === 0} onPointerDown={keepFocus} onClick={onAdd}>
                  {adding.length === 0 ? "Already here" : adding.length > 1 ? `${WORDS.add} ${plural(adding.length, "item")}` : WORDS.add}
                </Button>
              </>
            )}
          </div>
        ) : null}
        <div className="vault-pantry-bar-row">
          <label className="vault-pantry-search">
            <Search aria-hidden="true" />
            <span className="sr-only">Add or find</span>
            <input
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              onKeyDown={onKey}
              onPaste={(event) => {
                // A whole list goes to the paste sheet, where each line can be checked.
                const text = event.clipboardData.getData("text");
                if (!text.trim().includes("\n")) return;
                event.preventDefault();
                onPasteList(text);
              }}
              placeholder="Add or find…"
              enterKeyHint="done"
              autoComplete="off"
            />
            {query ? (
              <button type="button" className="vault-pantry-clear" aria-label="Clear" onPointerDown={keepFocus} onClick={() => onQuery("")}>
                <X aria-hidden="true" />
              </button>
            ) : null}
          </label>
          <IconButton label={`Shopping list, ${plural(buyCount, "item")}`} className="vault-pantry-cart" onClick={onShop}>
            <ShoppingCart aria-hidden="true" />
            {buyCount ? <span className="vault-pantry-badge">{buyCount}</span> : null}
          </IconButton>
        </div>
      </div>
    </ExtensionDock>
  );
}
