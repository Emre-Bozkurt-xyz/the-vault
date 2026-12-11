"use client";

import { CalendarDays, Check, ChevronRight, Pencil, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { addDaysToDayKey } from "@/lib/extension-api/dates";
import { cn } from "@/lib/utils";

import { freshnessLabel, freshnessOf, goesOff, isUrgent, storageOf, type ShelfLifeRule } from "../lib/freshness";
import { refOf, type PantryOp } from "../lib/ops";
import { amountWords, type PantryAmount, type PantryDateKey, type PantryItem } from "../lib/pantry";
import { formatNumber, isPantryUnit, parseNumber } from "../lib/quantity";
import { Button, Chip, Menu, Segmented, Select, Sheet, Stepper } from "../ui";
import { capitalize, dayWords, plural, WORDS } from "../ui/words";
import { dateLine, displayName, LEVEL_LABEL, type OtherKitchen } from "./shared";

type Counted = "count" | "amount" | "level" | "none";
const COUNTED: ReadonlyArray<{ value: Counted; label: string }> = [
  { value: "count", label: "A count" },
  { value: "amount", label: "An amount" },
  { value: "level", label: "A level" },
  { value: "none", label: "Just have it" },
];
const UNITS = ["g", "kg", "ml", "L", "oz", "lb"];

function countedOf(amount: PantryAmount): Counted {
  return amount.kind === "measure" ? "amount" : amount.kind;
}

/** The amount an item gets when it is counted another way: the number carries over. */
export function convertAmount(amount: PantryAmount, to: Counted): PantryAmount {
  const number = amount.kind === "count" ? amount.count : amount.kind === "measure" ? amount.value : 1;
  switch (to) {
    case "count":
      return { kind: "count", count: Math.max(1, Math.round(number)), size: null };
    case "amount":
      return { kind: "measure", value: number, unit: amount.kind === "count" && amount.size ? amount.size.unit : "g" };
    case "level":
      return { kind: "level", level: "full" };
    case "none":
      return { kind: "none" };
  }
}

/** Text that commits on Enter or when it loses focus; Escape puts it back. */
function InlineField({
  value,
  label,
  placeholder,
  className,
  inputMode,
  onCommit,
  onDone,
}: {
  value: string;
  label: string;
  placeholder?: string;
  className?: string;
  inputMode?: "decimal" | "text";
  onCommit: (value: string) => void;
  onDone?: () => void;
}) {
  const [text, setText] = useState(value);
  const commit = () => {
    if (text.trim() !== value.trim()) onCommit(text);
    onDone?.();
  };
  return (
    <input
      className={cn("vault-pantry-field", className)}
      value={text}
      aria-label={label}
      placeholder={placeholder}
      inputMode={inputMode}
      enterKeyHint="done"
      autoComplete="off"
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.stopPropagation();
          setText(value);
          onDone?.();
        }
      }}
    />
  );
}

/**
 * One date: a line that opens a small picker (Today, Yesterday, a calendar,
 * Clear). A date ahead (best before) offers Tomorrow instead of Yesterday.
 */
function DateRow({
  label,
  value,
  today,
  open,
  editable,
  ahead = false,
  onToggle,
  onChange,
}: {
  label: string;
  ahead?: boolean;
  value: string | undefined;
  today: string;
  open: boolean;
  editable: boolean;
  onToggle: () => void;
  onChange: (day: string | undefined) => void;
}) {
  return (
    <div className={cn("vault-pantry-line", open && "is-open")}>
      <button type="button" className="vault-pantry-line-main" disabled={!editable} aria-expanded={open} onClick={onToggle}>
        <span className="vault-pantry-line-label">{label}</span>
        <span className={cn("vault-pantry-line-value", !value && "is-empty")}>{value ? capitalize(dayWords(value, today)) : "—"}</span>
        {editable ? <ChevronRight aria-hidden="true" className="vault-pantry-line-chevron" /> : null}
      </button>
      {open ? (
        <div className="vault-pantry-line-picker" role="group" aria-label={label}>
          <Chip active={value === today} onClick={() => onChange(today)}>
            Today
          </Chip>
          <Chip active={value === addDaysToDayKey(today, ahead ? 1 : -1)} onClick={() => onChange(addDaysToDayKey(today, ahead ? 1 : -1))}>
            {ahead ? "Tomorrow" : "Yesterday"}
          </Chip>
          <label className="vault-kitchen-chip vault-pantry-calendar">
            <CalendarDays aria-hidden="true" />
            <span>Pick a day</span>
            <input
              type="date"
              aria-label={`${label}: pick a day`}
              value={value ?? ""}
              onClick={(event) => event.currentTarget.showPicker?.()}
              onChange={(event) => {
                if (event.target.value) onChange(event.target.value);
              }}
            />
          </label>
          {value ? (
            <Chip onClick={() => onChange(undefined)}>
              <X aria-hidden="true" /> Clear
            </Chip>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A labelled line of the sheet: "Where", "Note". */
function Line({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("vault-pantry-line vault-pantry-line--static", className)}>
      <span className="vault-pantry-line-label">{label}</span>
      <div className="vault-pantry-line-control">{children}</div>
    </div>
  );
}

/**
 * One thing (docs/33_KITCHEN_POLISH_PLAN.md §4.4): everything on its line can
 * be fixed here. Tap the name to rename; the amount is a number with its unit
 * and fraction shortcuts; how it is counted; where it is; each date opens a
 * small picker (one "Dates" line for things that keep); the note. Several
 * batches are listed with their own steppers. A group line ("Spices: …") gets
 * its members instead. Used up · Add to list · ⋯ are pinned at the bottom.
 */
export function ItemSheet({
  batches,
  today,
  lifeRules,
  locations,
  editable,
  otherKitchens,
  onClose,
  onOp,
  onRename,
  onToss,
  onMove,
}: {
  /** The row's batches, oldest first; null when closed. */
  batches: PantryItem[] | null;
  today: string;
  lifeRules: readonly ShelfLifeRule[];
  locations: string[];
  editable: boolean;
  otherKitchens: OtherKitchen[];
  onClose: () => void;
  onOp: (ops: PantryOp[], message?: string) => void;
  /** After a rename, so the sheet follows its item. */
  onRename: (name: string) => void;
  onToss: (item: PantryItem) => void;
  onMove: (item: PantryItem, kitchen: OtherKitchen) => void;
}) {
  const [picked, setPicked] = useState(0);
  const [renaming, setRenaming] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [openDate, setOpenDate] = useState<PantryDateKey | "all" | null>(null);
  const [adding, setAdding] = useState("");
  // A new item starts fresh (state adjusted during render).
  const identity = batches ? `${batches[0].location}|${batches[0].name}` : null;
  const [shown, setShown] = useState(identity);
  if (shown !== identity) {
    setShown(identity);
    setPicked(0);
    setRenaming(false);
    setEditingNote(false);
    setOpenDate(null);
    setAdding("");
  }

  const item = batches ? (batches[Math.min(picked, batches.length - 1)] ?? null) : null;
  const first = batches?.[0] ?? null;
  const freshness = item ? freshnessOf(item, today, lifeRules) : null;
  const offs = item ? goesOff(item, lifeRules) : false;
  const name = first ? displayName(first.name) : "";
  const all = batches ?? [];

  const rename = (next: string) => {
    const clean = next.trim();
    if (!clean || !first || clean === first.name) return;
    onOp(all.map((batch) => ({ op: "rename", ref: refOf(batch), name: clean })));
    onRename(clean);
  };

  const status = (() => {
    if (!item || !freshness) return "";
    if (item.out) return [item.location, WORDS.ranOut].filter(Boolean).join(" · ");
    if (item.members) return [item.location, plural(item.members.length, "thing")].filter(Boolean).join(" · ");
    const parts = [item.location ?? "", dateLine(item, today, 1)];
    if (freshness.state !== "none" && (offs || freshness.state !== "fresh")) parts.push(freshnessLabel(freshness));
    return parts.filter(Boolean).join(" · ");
  })();

  const title = !first ? (
    ""
  ) : renaming && editable ? (
    <InlineField value={first.name} label="Name" className="vault-pantry-field--title" onCommit={rename} onDone={() => setRenaming(false)} />
  ) : editable ? (
    <button type="button" className="vault-pantry-rename" onClick={() => setRenaming(true)}>
      {name}
      <span className="sr-only"> (rename)</span>
      <Pencil aria-hidden="true" />
    </button>
  ) : (
    name
  );

  const ref = item ? refOf(item) : null;
  const footer =
    editable && item && ref && first ? (
      item.members ? (
        <Button
          variant="danger"
          onClick={() => {
            onOp([{ op: "remove", ref }], `Deleted ${name}`);
            onClose();
          }}
        >
          {WORDS.delete}
        </Button>
      ) : (
        <>
          {item.out ? (
            <Button
              variant="primary"
              onClick={() => {
                onOp([{ op: "restock", ref, today }], `${name} restocked`);
                onClose();
              }}
            >
              {WORDS.restock}
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={() => {
                onOp(all.map((batch) => ({ op: "out", ref: refOf(batch) })), `${name} ${WORDS.usedUp.toLowerCase()}`);
                onClose();
              }}
            >
              {WORDS.usedUp}
            </Button>
          )}
          <Button onClick={() => onOp([{ op: "setBuy", ref: refOf(first), buy: !first.buy }])}>
            {first.buy ? (
              <>
                <Check aria-hidden="true" /> On the list
              </>
            ) : (
              "Add to list"
            )}
          </Button>
          <Menu
            label={`More for ${name}`}
            items={[
              ...(!item.out
                ? [
                    {
                      label: WORDS.tossed,
                      onSelect: () => {
                        onToss(item);
                        onClose();
                      },
                    },
                  ]
                : []),
              ...otherKitchens.map((kitchen) => ({ label: `Move to ${kitchen.name}`, onSelect: () => onMove(item, kitchen) })),
              {
                label: WORDS.delete,
                danger: true,
                separated: true,
                onSelect: () => {
                  onOp([{ op: "remove", ref }], `Deleted ${name}`);
                  onClose();
                },
              },
            ]}
          />
        </>
      )
    ) : null;

  const where =
    locations.length > 1 && first ? (
      <Line label="Where">
        <Segmented
          label="Where"
          value={first.location}
          disabled={!editable}
          options={locations.map((location) => ({ value: location, label: location }))}
          onChange={(location) =>
            onOp(
              all.map((batch) => ({ op: "move", ref: refOf(batch), location, today })),
              storageOf(location) === "freezer" && storageOf(first.location) !== "freezer" ? "Frozen · its clock is paused" : `Moved to ${location}`,
            )
          }
        />
      </Line>
    ) : null;

  return (
    <Sheet
      open={batches !== null}
      onClose={onClose}
      className="vault-pantry-dialog vault-pantry-item"
      title={title}
      subtitle={status}
      subtitleClassName={freshness && isUrgent(freshness.state) ? cn("vault-pantry-state", `vault-pantry-state--${freshness.state}`) : undefined}
      footer={footer}
    >
      {item && ref && first ? (
        item.members ? (
          <>
            <div className="vault-pantry-members" aria-label="In this group">
              {item.members.map((member) => (
                <Chip
                  key={member}
                  className="vault-pantry-member"
                  aria-label={editable ? `Remove ${member}` : undefined}
                  onClick={
                    editable
                      ? () => onOp([{ op: "setMembers", ref, members: item.members!.filter((entry) => entry !== member) }], `Took ${member} out of ${name}`)
                      : undefined
                  }
                >
                  {member}
                  {editable ? <X aria-hidden="true" /> : null}
                </Chip>
              ))}
            </div>
            {editable ? (
              <input
                className="vault-pantry-field"
                value={adding}
                aria-label={`Add to ${name}`}
                placeholder={`Add to ${name}…`}
                enterKeyHint="done"
                autoComplete="off"
                onChange={(event) => setAdding(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || !adding.trim()) return;
                  event.preventDefault();
                  onOp([{ op: "setMembers", ref, members: [...item.members!, capitalize(adding.trim())] }]);
                  setAdding("");
                }}
              />
            ) : null}
            {where}
          </>
        ) : (
          <>
            {all.length > 1 ? (
              <div className="vault-pantry-batches">
                <p className="vault-pantry-dialog-label">Batches</p>
                <ul role="list" aria-label="Batches">
                  {all.map((batch, index) => (
                    <li key={`${batch.line}:${batch.raw}`} className={cn("vault-pantry-batch", index === picked && "is-picked")}>
                      <button type="button" className="vault-pantry-batch-main" aria-pressed={index === picked} onClick={() => setPicked(index)}>
                        {[amountWords(batch.amount), dateLine(batch, today, 1) || "no date"].filter(Boolean).join(" · ")}
                      </button>
                      {editable && batch.amount.kind === "count" ? (
                        <Stepper
                          value={formatNumber(batch.amount.count)}
                          lessLabel={`One less from batch ${index + 1}`}
                          moreLabel={`One more in batch ${index + 1}`}
                          onLess={() => onOp([{ op: "use", ref: refOf(batch) }])}
                          onMore={() => onOp([{ op: "more", ref: refOf(batch) }])}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {editable && !item.out ? (
              <AmountEditor key={`${item.line}:${item.raw}`} item={item} onOp={onOp} name={name} />
            ) : !item.out && item.amount.kind !== "none" ? (
              <Line label="How much">
                <span>{amountWords(item.amount)}</span>
              </Line>
            ) : null}

            {where}

            <div className="vault-pantry-lines">
              {offs || openDate !== null ? (
                <>
                  <DateRow
                    label={storageOf(item.location) === "freezer" ? "Frozen" : "Bought"}
                    value={storageOf(item.location) === "freezer" ? (item.dates.frozen ?? item.dates.bought) : item.dates.bought}
                    today={today}
                    editable={editable}
                    open={openDate === "bought"}
                    onToggle={() => setOpenDate((value) => (value === "bought" ? (offs ? null : "all") : "bought"))}
                    onChange={(day) =>
                      onOp([{ op: "setDates", ref, dates: storageOf(item.location) === "freezer" ? { frozen: day } : { bought: day } }])
                    }
                  />
                  <DateRow
                    label="Opened"
                    value={item.dates.opened}
                    today={today}
                    editable={editable}
                    open={openDate === "opened"}
                    onToggle={() => setOpenDate((value) => (value === "opened" ? (offs ? null : "all") : "opened"))}
                    onChange={(day) => onOp([{ op: "setDates", ref, dates: { opened: day } }], day ? `${name} opened ${dayWords(day, today)}` : undefined)}
                  />
                  <DateRow
                    label="Best before"
                    value={item.dates.exp}
                    today={today}
                    editable={editable}
                    ahead
                    open={openDate === "exp"}
                    onToggle={() => setOpenDate((value) => (value === "exp" ? (offs ? null : "all") : "exp"))}
                    onChange={(day) => onOp([{ op: "setDates", ref, dates: { exp: day } }])}
                  />
                  {item.dates.thawed ? (
                    <DateRow
                      label="Thawed"
                      value={item.dates.thawed}
                      today={today}
                      editable={editable}
                      open={openDate === "thawed"}
                      onToggle={() => setOpenDate((value) => (value === "thawed" ? (offs ? null : "all") : "thawed"))}
                      onChange={(day) => onOp([{ op: "setDates", ref, dates: { thawed: day } }])}
                    />
                  ) : null}
                </>
              ) : (
                <div className="vault-pantry-line">
                  <button type="button" className="vault-pantry-line-main" disabled={!editable} aria-expanded={false} onClick={() => setOpenDate("all")}>
                    <span className="vault-pantry-line-label">Dates</span>
                    <span className={cn("vault-pantry-line-value", !dateLine(item, today, 1) && "is-empty")}>
                      {capitalize(dateLine(item, today, 1)) || "None needed"}
                    </span>
                    {editable ? <ChevronRight aria-hidden="true" className="vault-pantry-line-chevron" /> : null}
                  </button>
                </div>
              )}

              <div className="vault-pantry-line">
                {editingNote && editable ? (
                  <div className="vault-pantry-line-main is-editing">
                    <span className="vault-pantry-line-label">Note</span>
                    <InlineField
                      value={item.note ?? ""}
                      label="Note"
                      placeholder="close to expiry, from mum…"
                      onCommit={(note) => onOp([{ op: "setNote", ref, note: note.trim() || null }])}
                      onDone={() => setEditingNote(false)}
                    />
                  </div>
                ) : (
                  <button type="button" className="vault-pantry-line-main" disabled={!editable} onClick={() => setEditingNote(true)}>
                    <span className="vault-pantry-line-label">Note</span>
                    <span className={cn("vault-pantry-line-value", !item.note && "is-empty")}>{item.note ?? (editable ? "Add a note" : "—")}</span>
                    {editable ? <Pencil aria-hidden="true" className="vault-pantry-line-chevron" /> : null}
                  </button>
                )}
              </div>
            </div>
          </>
        )
      ) : null}
    </Sheet>
  );
}

/** How much: the number (a field), its unit, fraction shortcuts, and how it is counted. */
function AmountEditor({ item, name, onOp }: { item: PantryItem; name: string; onOp: (ops: PantryOp[], message?: string) => void }) {
  const ref = refOf(item);
  const { amount } = item;
  const counted = countedOf(amount);
  const number = amount.kind === "count" ? amount.count : amount.kind === "measure" ? amount.value : null;

  const setNumber = (text: string) => {
    const value = parseNumber(text.replace(/\s/g, ""));
    if (value === null || value < 0) return;
    if (value === 0) {
      onOp([{ op: "out", ref }], `${name} ${WORDS.usedUp.toLowerCase()}`);
      return;
    }
    if (amount.kind === "count") onOp([{ op: "setAmount", ref, amount: { ...amount, count: value } }]);
    else if (amount.kind === "measure") onOp([{ op: "setAmount", ref, amount: { ...amount, value } }]);
  };
  const used = (share: number) => {
    if (number === null) return;
    const by = amount.kind === "count" ? Math.max(1, Math.round(number * share)) : Math.round(number * share * 1000) / 1000;
    onOp([{ op: "use", ref, by }], by >= number ? `${name} ${WORDS.usedUp.toLowerCase()}` : undefined);
  };
  const units = amount.kind === "measure" ? [...new Set([...UNITS, amount.unit])] : UNITS;

  return (
    <div className="vault-pantry-how">
      {amount.kind !== "none" ? <p className="vault-pantry-dialog-label">How much</p> : null}
      {amount.kind === "level" ? (
        <Segmented
          label="How much"
          value={amount.level}
          options={(["full", "half", "low"] as const).map((level) => ({ value: level, label: LEVEL_LABEL[level] }))}
          onChange={(level) => onOp([{ op: "setAmount", ref, amount: { kind: "level", level } }])}
        />
      ) : number !== null ? (
        <div className="vault-pantry-how-row">
          <InlineField
            key={String(number)}
            value={formatNumberPlain(number)}
            label={`How much ${name}`}
            inputMode="decimal"
            className="vault-pantry-field--number"
            onCommit={setNumber}
          />
          {amount.kind === "measure" ? (
            <Select
              label="Unit"
              value={amount.unit}
              options={units.map((unit) => ({ value: unit, label: isPantryUnit(unit) ? unit : amountWords({ kind: "measure", value: 2, unit }).replace(/^2 /, "") }))}
              onChange={(unit) => onOp([{ op: "setAmount", ref, amount: { ...amount, unit } }])}
            />
          ) : amount.kind === "count" && amount.size ? (
            <span className="vault-pantry-how-unit">× {formatNumber(amount.size.value)} {amount.size.unit}</span>
          ) : null}
          <span className="vault-pantry-how-shortcuts">
            <Chip aria-label="Used a quarter" title="Used a quarter" onClick={() => used(0.25)}>
              −¼
            </Chip>
            <Chip aria-label="Used half" title="Used half" onClick={() => used(0.5)}>
              −½
            </Chip>
          </span>
        </div>
      ) : null}
      <div className="vault-pantry-how-row">
        <span className="vault-pantry-line-label">Counted as</span>
        <Select
          label="Counted as"
          value={counted}
          options={COUNTED}
          onChange={(next) => {
            if (next !== counted) onOp([{ op: "setAmount", ref, amount: convertAmount(amount, next as Counted) }]);
          }}
        />
      </div>
    </div>
  );
}

/** 1.5 stays "1.5" in a field (not "1½"), so it can be typed over. */
function formatNumberPlain(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}
