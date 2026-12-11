"use client";

import { useMemo, useState } from "react";

import { cn } from "@/lib/utils";

import { planAdd, type AddPlan, type PantryOp } from "../lib/ops";
import type { PantryItem } from "../lib/pantry";
import { cleanLine, parsePastedList, pasteRowOf, type PasteRow } from "../lib/paste";
import { Button, Checkbox, Segmented, Select, Sheet } from "../ui";
import { dayWords, plural } from "../ui/words";

type RowEdit = { text?: string; location?: string; include?: boolean };

/**
 * Moving in (docs/32_KITCHEN_PLAN.md §5.4): paste a list, a note or a
 * receipt; every line becomes a row whose wording (amount, `exp …`) and place
 * can be fixed before saving. A count the kitchen already has is topped up
 * ("Eggs: 6 → 18", docs/33_KITCHEN_POLISH_PLAN.md §4.5); anything else it
 * already has starts unticked, so nothing is counted twice. Opened from the
 * dock's panel and from the empty pantry.
 */
export function PasteSheet({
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
  const rows = parsed.map((row, index): { row: PasteRow; plan: AddPlan; include: boolean; text: string } => {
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
    const plan = planAdd(current, kitchen.items, today);
    const fresh = plan.kind === "new" || plan.kind === "topUp" || plan.kind === "restock";
    return { row: current, plan, include: edit.include ?? fresh, text: edit.text ?? row.text };
  });
  const chosen = rows.filter((entry) => entry.include);
  const locations = [...new Set([...kitchen.locations, ...parsed.map((row) => row.location)])];

  const edit = (index: number, patch: RowEdit) =>
    setEdits((value) => ({ ...value, [index]: { ...value[index], ...patch } }));

  const save = () => {
    // "Already here" ticked anyway is added beside what is there.
    const ops: PantryOp[] = chosen.flatMap(({ row, plan }) =>
      plan.ops.length ? plan.ops : [{ op: "add" as const, location: row.location, drafts: [row.draft] }],
    );
    if (chosen.length) onSave(ops, chosen.length, dated);
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      className="vault-pantry-dialog"
      eyebrow={`Add to ${kitchen.name}`}
      title="Paste a list"
      footer={
        <Button variant="primary" block disabled={!chosen.length} onClick={save}>
          {chosen.length ? `Add ${plural(chosen.length, "item")}` : "Nothing to add yet"}
        </Button>
      }
    >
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
        <Segmented
          label="Bought"
          value={dated ? "today" : "earlier"}
          onChange={(value) => setDated(value === "today")}
          options={[
            { value: "today", label: "Today" },
            { value: "earlier", label: "Earlier · date them after" },
          ]}
        />
      </div>
      {rows.length ? (
        <ul className="vault-pantry-paste-rows" aria-label="Items to add">
          {rows.map(({ row, plan, include, text: rowText }, index) => (
            <li key={index} className={cn("vault-pantry-paste-row", !include && "is-skipped")}>
              <Checkbox checked={include} aria-label={`Add ${row.draft.name}`} onChange={(checked) => edit(index, { include: checked })} />
              <span className="vault-pantry-paste-main">
                <input
                  className="vault-pantry-paste-text"
                  value={rowText}
                  aria-label="Item"
                  onChange={(event) => edit(index, { text: event.target.value })}
                />
                {plan.kind === "topUp" || plan.kind === "restock" ? (
                  <span className="vault-pantry-paste-hint is-good">{plan.note}</span>
                ) : plan.kind === "apart" || plan.kind === "here" ? (
                  <span className="vault-pantry-paste-hint">{include && plan.kind === "apart" ? plan.note : "Already here"}</span>
                ) : null}
                {row.draft.amount.kind === "level" ? <span className="vault-pantry-paste-hint">Low</span> : null}
                {row.draft.note ? <span className="vault-pantry-paste-hint">{row.draft.note}</span> : null}
                {row.draft.dates.exp ? (
                  <span className="vault-pantry-paste-hint">best before {dayWords(row.draft.dates.exp, today)}</span>
                ) : null}
              </span>
              <Select
                className="vault-pantry-paste-place"
                value={row.location}
                label={`Where ${row.draft.name} goes`}
                options={locations}
                onChange={(location) => edit(index, { location })}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </Sheet>
  );
}
