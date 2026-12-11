"use client";

import { ClipboardList, Search, ShoppingCart, X } from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";

import type { BlockProps } from "@/lib/extension-api";
import { ExtensionDock } from "@/lib/extension-api/react";

import type { QuickAddEntry } from "../lib/quick-add";
import { dayWords, plural, WORDS } from "../ui/words";
import { amountText } from "./shared";

/**
 * The pantry's find-or-add bar and cart, in the host's dock: fixed at the
 * bottom of the screen (above the phone navigation and the keyboard) while
 * the pantry is on screen, in Live and Read mode alike. Step 3 of
 * docs/33_KITCHEN_POLISH_PLAN.md (§4.5) adds the suggestions panel.
 */
export function PantryDock({
  ctx,
  anchorRef,
  name,
  today,
  query,
  quickAdd,
  buyCount,
  onQuery,
  onAdd,
  onPasteList,
  onShop,
}: {
  ctx: BlockProps["ctx"];
  anchorRef: RefObject<HTMLElement | null>;
  name: string;
  today: string;
  query: string;
  quickAdd: QuickAddEntry[];
  buyCount: number;
  onQuery: (query: string) => void;
  onAdd: () => void;
  /** Opens the paste sheet, with a pasted list or empty. */
  onPasteList: (text?: string) => void;
  onShop: () => void;
}) {
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onAdd();
    } else if (event.key === "Escape") {
      onQuery("");
    }
  };

  return (
    <ExtensionDock ctx={ctx} anchorRef={anchorRef} label={`Add to ${name}`} className="vault-pantry-dock">
      <div className="vault-pantry-bar">
        {quickAdd.length > 0 ? (
          <div className="vault-pantry-preview" role="status">
            <p className="vault-pantry-preview-title">
              {quickAdd.length === 1 && quickAdd[0].existing ? "You have some already" : `Add to ${name}`}
            </p>
            {quickAdd.map((entry, index) => (
              <p key={index} className="vault-pantry-preview-line">
                <strong>{entry.draft.name}</strong>
                {entry.draft.amount.kind !== "none" ? <span className="vault-pantry-pill">{amountText(entry.draft.amount)}</span> : null}
                <span className="vault-pantry-pill">{entry.location}</span>
                <span className="vault-pantry-pill">bought {dayWords(entry.draft.dates.bought ?? today, today)}</span>
                {entry.draft.dates.exp ? (
                  <span className="vault-pantry-pill">best before {dayWords(entry.draft.dates.exp, today)}</span>
                ) : null}
              </p>
            ))}
            <button type="button" className="vault-pantry-primary" onClick={onAdd}>
              {quickAdd.length > 1 ? `${WORDS.add} ${plural(quickAdd.length, "item")}` : WORDS.add}
            </button>
          </div>
        ) : null}
        <div className="vault-pantry-bar-row">
          <label className="vault-pantry-search">
            <Search aria-hidden="true" />
            <span className="sr-only">Find or add</span>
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
              placeholder="Find or add… e.g. 12 eggs exp dec 20"
              enterKeyHint="done"
              autoComplete="off"
            />
            {query ? (
              <button type="button" className="vault-pantry-clear" aria-label="Clear" onClick={() => onQuery("")}>
                <X aria-hidden="true" />
              </button>
            ) : null}
          </label>
          <button
            type="button"
            className="vault-pantry-icon-button"
            aria-label="Paste a list"
            title="Paste a list"
            onClick={() => onPasteList()}
          >
            <ClipboardList aria-hidden="true" />
          </button>
          <button
            type="button"
            className="vault-pantry-icon-button vault-pantry-cart"
            aria-label={`Shopping list, ${plural(buyCount, "item")}`}
            title="Shopping list"
            onClick={onShop}
          >
            <ShoppingCart aria-hidden="true" />
            {buyCount ? <span className="vault-pantry-badge">{buyCount}</span> : null}
          </button>
        </div>
      </div>
    </ExtensionDock>
  );
}
