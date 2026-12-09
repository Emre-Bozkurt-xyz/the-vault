"use client";

import { useMemo, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

import type { PantryOp } from "./lib/ops";
import { refOf } from "./lib/ops";
import { normalizeName, type PantryItem } from "./lib/pantry";
import { cleanLine, parsePastedList, pasteRowOf, type PasteRow } from "./lib/paste";

/** A bottom sheet on phones (the pantry's other dialogs use the same classes). */
const SHEET =
  "vault-pantry-dialog max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full max-sm:rounded-b-none max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]";
const TITLE = "vault-pantry-dialog-title font-heading text-[1.6rem] font-normal leading-tight";

type RowEdit = { text?: string; location?: string; include?: boolean };

/**
 * Moving in (plan §5.4): paste a list, a note or a receipt; every line becomes
 * a row whose wording (amount, `exp …`) and place can be fixed before saving.
 * Things the kitchen already has start unticked, so nothing is counted twice.
 */
export function PasteDialog({
  open,
  initialText,
  kitchen,
  today,
  onClose,
  onSave,
}: {
  open: boolean;
  initialText: string;
  kitchen: { name: string; locations: string[]; items: PantryItem[] };
  today: string;
  onClose: () => void;
  onSave: (ops: PantryOp[], count: number, dated: boolean) => void;
}) {
  const [text, setText] = useState(initialText);
  const [dated, setDated] = useState(true);
  const [edits, setEdits] = useState<Record<number, RowEdit>>({});
  // Each opening starts from what was pasted (state adjusted during render).
  const [opened, setOpened] = useState<{ open: boolean; text: string }>({ open, text: initialText });
  if (opened.open !== open || opened.text !== initialText) {
    setOpened({ open, text: initialText });
    if (open) {
      setText(initialText);
      setEdits({});
    }
  }

  const parsed = useMemo(() => parsePastedList(text, today, kitchen, { dated }), [text, today, kitchen, dated]);
  const rows = parsed.map((row, index): { row: PasteRow; include: boolean; text: string } => {
    const edit = edits[index] ?? {};
    let current = row;
    if (edit.text !== undefined || edit.location !== undefined) {
      const line = cleanLine(edit.text ?? row.text);
      const again =
        line?.kind === "item"
          ? pasteRowOf(line, today, kitchen, { location: edit.location ?? row.location, dated })
          : null;
      if (again) current = again;
    }
    return { row: current, include: edit.include ?? !current.existing, text: edit.text ?? row.text };
  });
  const chosen = rows.filter((entry) => entry.include);
  const locations = [...new Set([...kitchen.locations, ...parsed.map((row) => row.location)])];

  const edit = (index: number, patch: RowEdit) =>
    setEdits((value) => ({ ...value, [index]: { ...value[index], ...patch } }));

  const save = () => {
    const ops: PantryOp[] = chosen.map(({ row }) => {
      const out = kitchen.items.find((item) => item.out && normalizeName(item.name) === normalizeName(row.draft.name));
      return out
        ? { op: "restock", ref: refOf(out), today, bought: row.draft.dates.bought }
        : { op: "add", location: row.location, drafts: [row.draft] };
    });
    if (ops.length) onSave(ops, ops.length, dated);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className={SHEET}>
        <div className="vault-pantry-dialog-head">
          <DialogDescription>Add to {kitchen.name}</DialogDescription>
          <DialogTitle className={TITLE}>Paste a list</DialogTitle>
        </div>
        <textarea
          className="vault-pantry-paste-input"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setEdits({});
          }}
          rows={rows.length ? 4 : 8}
          placeholder={"A list, a note or a receipt's text, one thing a line.\nFridge:\n- 2L milk\n- 12 eggs exp dec 20"}
          aria-label="List to add"
        />
        <div className="vault-pantry-dialog-group">
          <p className="vault-pantry-dialog-label">Bought</p>
          <div className="vault-pantry-segment" role="group" aria-label="Bought">
            <button type="button" className={cn(dated && "is-active")} aria-pressed={dated} onClick={() => setDated(true)}>
              Today
            </button>
            <button type="button" className={cn(!dated && "is-active")} aria-pressed={!dated} onClick={() => setDated(false)}>
              Earlier · date them after
            </button>
          </div>
        </div>
        {rows.length ? (
          <ul className="vault-pantry-paste-rows" aria-label="Items to add">
            {rows.map(({ row, include, text: rowText }, index) => (
              <li key={index} className={cn("vault-pantry-paste-row", !include && "is-skipped")}>
                <input
                  type="checkbox"
                  checked={include}
                  aria-label={`Add ${row.draft.name}`}
                  onChange={(event) => edit(index, { include: event.target.checked })}
                />
                <span className="vault-pantry-paste-main">
                  <input
                    className="vault-pantry-paste-text"
                    value={rowText}
                    aria-label="Item"
                    onChange={(event) => edit(index, { text: event.target.value })}
                  />
                  {row.existing ? <span className="vault-pantry-paste-hint">Already here</span> : null}
                  {row.draft.amount.kind === "level" ? <span className="vault-pantry-paste-hint">Low</span> : null}
                  {row.draft.note ? <span className="vault-pantry-paste-hint">{row.draft.note}</span> : null}
                  {row.draft.dates.exp ? <span className="vault-pantry-paste-hint">exp {row.draft.dates.exp}</span> : null}
                </span>
                <select
                  className="vault-pantry-paste-place"
                  value={row.location}
                  aria-label={`Where ${row.draft.name} goes`}
                  onChange={(event) => edit(index, { location: event.target.value })}
                >
                  {locations.map((location) => (
                    <option key={location} value={location}>
                      {location}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        ) : null}
        <button type="button" className="vault-pantry-primary" disabled={!chosen.length} onClick={save}>
          {chosen.length ? `Add ${chosen.length} ${chosen.length === 1 ? "item" : "items"}` : "Nothing to add yet"}
        </button>
      </DialogContent>
    </Dialog>
  );
}
