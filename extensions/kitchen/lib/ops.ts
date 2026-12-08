/**
 * Changes to a pantry body, shared by the widget (through `editBody`) and the
 * agent actions (through `documents.update`). Each takes the body as it is
 * *now* and finds its item again by the line it rendered, so a change made
 * against a slightly stale view still lands on the right line or does nothing.
 */
import { storageOf } from "./freshness";
import { guessLocation } from "./quick-add";
import {
  normalizeName,
  PANTRY_LEVELS,
  addItems,
  moveItem,
  parsePantry,
  removeItem,
  replaceItem,
  type PantryAmount,
  type PantryDates,
  type PantryItem,
  type PantryItemDraft,
} from "./pantry";

/** How an operation names its item: the line it saw, and that line's text. */
export type ItemRef = { line: number; raw: string };

export type PantryOp =
  | { op: "add"; location: string; drafts: PantryItemDraft[] }
  /** One less (count), 100 units less (measure, or `by`), a level lower. */
  | { op: "use"; ref: ItemRef; by?: number }
  | { op: "more"; ref: ItemRef; by?: number }
  | { op: "setAmount"; ref: ItemRef; amount: PantryAmount }
  | { op: "out"; ref: ItemRef; buy?: boolean }
  | { op: "restock"; ref: ItemRef; today: string; bought?: string }
  | { op: "setBuy"; ref: ItemRef; buy: boolean }
  | { op: "setDates"; ref: ItemRef; dates: PantryDates }
  | { op: "move"; ref: ItemRef; location: string; today: string }
  | { op: "rename"; ref: ItemRef; name: string; note?: string | null }
  | { op: "remove"; ref: ItemRef }
  /**
   * Puts things on the shopping list by name: an item already there gets
   * `:buy`, anything new is added as out and to buy, in a guessed location.
   */
  | { op: "list"; names: string[] };

export function refOf(item: Pick<PantryItem, "line" | "raw">): ItemRef {
  return { line: item.line, raw: item.raw };
}

/** The item `ref` names in `body`: same line and text, else the same text anywhere. */
export function findItem(body: string, ref: ItemRef): PantryItem | null {
  const { items } = parsePantry(body);
  return (
    items.find((item) => item.line === ref.line && item.raw === ref.raw) ??
    items.find((item) => item.raw === ref.raw) ??
    null
  );
}

function draftOf(item: PantryItem): PantryItemDraft {
  return {
    name: item.name,
    amount: item.amount,
    dates: { ...item.dates },
    out: item.out,
    buy: item.buy,
    note: item.note,
    members: item.members,
  };
}

function markOut(draft: PantryItemDraft): PantryItemDraft {
  return { ...draft, out: true, amount: { kind: "none" } };
}

function lower(amount: PantryAmount, by: number | undefined): PantryAmount | "out" {
  switch (amount.kind) {
    case "count": {
      const count = amount.count - (by ?? 1);
      return count <= 0 ? "out" : { ...amount, count };
    }
    case "measure": {
      const value = Math.round((amount.value - (by ?? amount.value / 2)) * 1000) / 1000;
      return value <= 0 ? "out" : { ...amount, value };
    }
    case "level": {
      const index = PANTRY_LEVELS.indexOf(amount.level) + (by ?? 1);
      return index >= PANTRY_LEVELS.length ? "out" : { kind: "level", level: PANTRY_LEVELS[index] };
    }
    case "none":
      return "out";
  }
}

function raise(amount: PantryAmount, by: number | undefined): PantryAmount {
  switch (amount.kind) {
    case "count":
      return { ...amount, count: amount.count + (by ?? 1) };
    case "measure":
      return { ...amount, value: amount.value + (by ?? 0) };
    case "level": {
      const index = Math.max(0, PANTRY_LEVELS.indexOf(amount.level) - (by ?? 1));
      return { kind: "level", level: PANTRY_LEVELS[index] };
    }
    case "none":
      return amount;
  }
}

/** The dates an item gets when it moves between storage kinds. */
function datesForMove(item: PantryItem, location: string, today: string): PantryDates {
  const from = storageOf(item.location);
  const to = storageOf(location);
  const dates = { ...item.dates };
  if (to === "freezer" && from !== "freezer") {
    dates.frozen = today;
    delete dates.thawed;
  } else if (from === "freezer" && to !== "freezer") {
    dates.thawed = today;
  }
  return dates;
}

/** Applies `op` to `body`; returns `body` unchanged when its item is gone. */
export function applyPantryOp(body: string, op: PantryOp): string {
  if (op.op === "add") return addItems(body, op.location, op.drafts);
  if (op.op === "list") return op.names.reduce(listOne, body);

  const item = findItem(body, op.ref);
  if (!item) return body;
  const draft = draftOf(item);

  switch (op.op) {
    case "use": {
      const next = lower(item.amount, op.by);
      return replaceItem(body, item.line, next === "out" ? markOut(draft) : { ...draft, amount: next });
    }
    case "more":
      return replaceItem(body, item.line, { ...draft, amount: raise(item.amount, op.by) });
    case "setAmount":
      return replaceItem(body, item.line, { ...draft, amount: op.amount, out: false });
    case "out":
      return replaceItem(body, item.line, { ...markOut(draft), buy: op.buy ?? draft.buy });
    case "restock": {
      const bought = op.bought ?? op.today;
      const frozen = storageOf(item.location) === "freezer";
      return replaceItem(body, item.line, {
        ...draft,
        out: false,
        buy: false,
        amount: draft.amount.kind === "none" ? { kind: "none" } : draft.amount,
        dates: frozen ? { bought, frozen: bought } : { bought },
      });
    }
    case "setBuy":
      return replaceItem(body, item.line, { ...draft, buy: op.buy });
    case "setDates": {
      const dates: PantryDates = { ...draft.dates };
      for (const [key, value] of Object.entries(op.dates) as [keyof PantryDates, string | undefined][]) {
        if (value) dates[key] = value;
        else delete dates[key];
      }
      return replaceItem(body, item.line, { ...draft, dates });
    }
    case "move":
      if (item.location?.toLowerCase() === op.location.toLowerCase()) return body;
      return moveItem(body, item.line, op.location, { ...draft, dates: datesForMove(item, op.location, op.today) });
    case "rename":
      return replaceItem(body, item.line, { ...draft, name: op.name.trim() || draft.name, note: op.note === undefined ? draft.note : op.note });
    case "remove":
      return removeItem(body, item.line);
  }
}

/** The draft to add in another kitchen when an item moves there. */
export function draftForOtherKitchen(item: PantryItem): PantryItemDraft {
  return { ...draftOf(item), buy: false };
}

/** "evaporated milk" → "Evaporated milk", the way pantry lines read. */
function capitalise(name: string): string {
  const trimmed = name.trim();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function listOne(body: string, name: string): string {
  const key = normalizeName(name);
  if (!key) return body;
  const pantry = parsePantry(body);
  const matches = pantry.items.filter(
    (item) => normalizeName(item.name) === key || item.members?.some((member) => normalizeName(member) === key),
  );
  // Already listed: nothing to do. A group line ("Spices: …") cannot carry a
  // flag for one member, so a member gets a line of its own.
  if (matches.some((item) => item.buy)) return body;
  const own = matches.find((item) => normalizeName(item.name) === key);
  if (own) return replaceItem(body, own.line, { ...draftOf(own), buy: true });

  const location = guessLocation(name, pantry.locations.map((entry) => entry.name), pantry.items);
  return addItems(body, location, [
    { name: capitalise(name), amount: { kind: "none" }, dates: {}, out: true, buy: true, note: null, members: null },
  ]);
}
