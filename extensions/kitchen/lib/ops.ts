/**
 * Changes to a pantry body, shared by the widget (through `editBody`) and the
 * agent actions (through `documents.update`). Each takes the body as it is
 * *now* and finds its item again by the line it rendered, so a change made
 * against a slightly stale view still lands on the right line or does nothing.
 */
import { dayWords as dayPhrase } from "../ui/words";

import { storageOf } from "./freshness";
import { guessLocation, placeFor, type QuickAddEntry } from "./quick-add";
import {
  amountWords,
  formatItemLine,
  normalizeName,
  PANTRY_LEVELS,
  addItems,
  addToBuy,
  moveItem,
  parseItemLine,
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
  /** Back in stock, dated `bought` (today); a To-buy line is put away. `amount` replaces the old one. */
  | { op: "restock"; ref: ItemRef; today: string; bought?: string; amount?: PantryAmount }
  | { op: "setBuy"; ref: ItemRef; buy: boolean }
  | { op: "setDates"; ref: ItemRef; dates: PantryDates }
  | { op: "move"; ref: ItemRef; location: string; today: string }
  | { op: "rename"; ref: ItemRef; name: string; note?: string | null }
  | { op: "setNote"; ref: ItemRef; note: string | null }
  /** A group line's members ("Spices: Salt, Pepper"). */
  | { op: "setMembers"; ref: ItemRef; members: string[] }
  | { op: "remove"; ref: ItemRef }
  /**
   * Puts things on the shopping list by name (each may carry an amount and a
   * note: "2 lb ground beef — for sauce"): a stock line of that name gets
   * `:buy`, anything else becomes a To-buy line. Listed ones are left alone.
   */
  | { op: "list"; names: string[] }
  /** Ticks (or unticks) a shopping-list line: `:got`. */
  | { op: "got"; ref: ItemRef; got: boolean }
  /** Rewrites a To-buy line from text: "2 lb Ground beef — one for meat sauce". */
  | { op: "editBuy"; ref: ItemRef; text: string }
  /**
   * Everything ticked becomes stock: To-buy lines at `places[normalizedName]`
   * (what the sheet asked), else where `putAwayPlace` says; ticked stock lines
   * are restocked. Amounts carry over; nothing stays ticked.
   */
  | { op: "putAway"; today: string; bought?: string; places?: Record<string, string> }
  /** Moves never-stocked `:out :buy` lines into To buy (the first interface edit). */
  | { op: "migrate" };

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
    got: item.got,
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
      const count = Math.round((amount.count - (by ?? 1)) * 1000) / 1000;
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
      return { ...amount, count: Math.round((amount.count + (by ?? 1)) * 1000) / 1000 };
    case "measure":
      return { ...amount, value: Math.round((amount.value + (by ?? 0)) * 1000) / 1000 };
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

/** Fresh stock dates in `location`: bought, and frozen the same day in a freezer. */
function stockDates(location: string | null, bought: string): PantryDates {
  return storageOf(location) === "freezer" ? { bought, frozen: bought } : { bought };
}

/** Applies `op` to `body`; returns `body` unchanged when its item is gone. */
export function applyPantryOp(body: string, op: PantryOp): string {
  if (op.op === "add") return addItems(body, op.location, op.drafts);
  if (op.op === "list") return op.names.reduce(listOne, body);
  if (op.op === "putAway") return putAway(body, op.today, op.bought ?? op.today, op.places ?? {});
  if (op.op === "migrate") return migrateNeverStocked(body);

  const item = findItem(body, op.ref);
  if (!item) return body;
  const draft = draftOf(item);
  if (item.toBuy) return applyToBuyOp(body, item, draft, op);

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
      // A new jar is full; a count or a measure keeps what it said, unless told.
      const amount: PantryAmount = op.amount ?? (draft.amount.kind === "level" ? { kind: "level", level: "full" } : draft.amount);
      return replaceItem(body, item.line, {
        ...draft,
        out: false,
        buy: false,
        got: false,
        amount,
        dates: stockDates(item.location, bought),
      });
    }
    case "setBuy":
      return replaceItem(body, item.line, { ...draft, buy: op.buy, got: op.buy ? draft.got : false });
    case "got":
      return item.buy ? replaceItem(body, item.line, { ...draft, got: op.got }) : body;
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
    case "setNote":
      return replaceItem(body, item.line, { ...draft, note: op.note?.trim() || null });
    case "setMembers": {
      const members = cleanMembers(op.members);
      return replaceItem(body, item.line, { ...draft, members: members.length ? members : null });
    }
    case "editBuy":
      return body;
    case "remove":
      return removeItem(body, item.line);
  }
}

/** Ops on a To-buy line: it is a name, an amount, a note and a tick, nothing else. */
function applyToBuyOp(body: string, item: PantryItem, draft: PantryItemDraft, op: Exclude<PantryOp, { op: "add" | "list" | "putAway" | "migrate" }>): string {
  switch (op.op) {
    case "rename":
      return replaceItem(body, item.line, { ...draft, name: op.name.trim() || draft.name, note: op.note === undefined ? draft.note : op.note });
    case "setNote":
      return replaceItem(body, item.line, { ...draft, note: op.note?.trim() || null });
    case "setAmount":
      return replaceItem(body, item.line, { ...draft, amount: op.amount.kind === "level" ? { kind: "none" } : op.amount });
    case "got":
      return replaceItem(body, item.line, { ...draft, got: op.got });
    case "editBuy": {
      const parsed = parseItemLine(`- ${op.text.trim()}`, 0, null);
      if (!parsed) return body;
      return replaceItem(body, item.line, {
        ...draft,
        name: capitalise(parsed.name),
        amount: parsed.amount.kind === "level" ? { kind: "none" } : parsed.amount,
        note: parsed.note,
        members: parsed.members,
      });
    }
    case "setBuy":
    case "remove":
      // Off the list is gone: a To-buy line is nothing but the list.
      return op.op === "setBuy" && op.buy ? body : removeItem(body, item.line);
    case "restock":
      return putAwayOne(body, item, putAwayPlace(body, item.name).place, op.today, op.bought ?? op.today);
    default:
      return body;
  }
}

function cleanMembers(members: readonly string[]): string[] {
  const seen = new Set<string>();
  return members
    .map((member) => member.replace(/[,·]/g, " ").replace(/\s+/g, " ").trim())
    .filter((member) => {
      const key = normalizeName(member);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** The draft to add in another kitchen when an item moves there. */
export function draftForOtherKitchen(item: PantryItem): PantryItemDraft {
  return { ...draftOf(item), buy: false, got: false };
}

/** "evaporated milk" → "Evaporated milk", the way pantry lines read. */
export function capitalise(name: string): string {
  const trimmed = name.trim();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function listOne(body: string, text: string): string {
  const parsed = parseItemLine(`- ${text.trim()}`, 0, null);
  const name = parsed?.name ?? text.trim();
  const key = normalizeName(name);
  if (!key) return body;
  const pantry = parsePantry(body);
  const matches = pantry.items.filter(
    (item) => normalizeName(item.name) === key || (!item.toBuy && item.members?.some((member) => normalizeName(member) === key)),
  );
  // Already listed: nothing to do. A group line ("Spices: …") cannot carry a
  // flag for one member, so a member gets a To-buy line of its own.
  if (matches.some((item) => item.buy)) return body;
  const own = matches.find((item) => !item.toBuy && normalizeName(item.name) === key);
  if (own) return replaceItem(body, own.line, { ...draftOf(own), buy: true, got: false });
  return addToBuy(body, [
    {
      name: capitalise(name),
      amount: parsed && parsed.amount.kind !== "level" ? parsed.amount : { kind: "none" },
      note: parsed?.note ?? null,
      members: null,
    },
  ]);
}

/** A line never stocked: `:out :buy` with no dates, no amount and no members. */
export function isNeverStocked(item: PantryItem): boolean {
  return !item.toBuy && item.out && item.buy && item.amount.kind === "none" && Object.keys(item.dates).length === 0 && !item.members;
}

/**
 * The To buy section, made from never-stocked `:out :buy` lines
 * (docs/33_KITCHEN_POLISH_PLAN.md §4.6). Done on the first edit through the
 * interface, never on read, so nothing changes hands silently in Source.
 */
export function migrateNeverStocked(body: string): string {
  const pantry = parsePantry(body);
  const moving = pantry.items.filter(isNeverStocked);
  if (moving.length === 0) return body;
  let next = body;
  for (const item of [...moving].sort((a, b) => b.line - a.line)) next = removeItem(next, item.line);
  return addToBuy(
    next,
    moving.map((item) => ({ name: item.name, amount: item.amount, note: item.note, members: null, got: item.got })),
  );
}

export type AddPlan = {
  /** new: a line of its own; topUp: added to a line; apart: a line beside one; restock: one that ran out; here: nothing to add. */
  kind: "new" | "topUp" | "apart" | "restock" | "here";
  ops: PantryOp[];
  /** What the panel says about it: "Eggs: 6 → 18", "kept apart: bought on a different day". */
  note: string | null;
};

function dayOf(dates: PantryDates): string | undefined {
  return dates.frozen ?? dates.bought;
}

function sameKind(a: PantryAmount, b: PantryAmount): boolean {
  if (a.kind === "count" && b.kind === "count") {
    return (a.size === null && b.size === null) || (a.size !== null && b.size !== null && a.size.unit === b.size.unit && a.size.value === b.size.value);
  }
  return a.kind === "measure" && b.kind === "measure" && a.unit === b.unit;
}

/**
 * How adding `entry` lands in a kitchen that may have it already
 * (docs/33_KITCHEN_POLISH_PLAN.md §4.5): a count or a measure is topped up
 * when the line there has no date or the same one ("Eggs: 6 → 18"); else it
 * is kept apart, saying why. Something that ran out is restocked.
 */
export function planAdd(entry: Pick<QuickAddEntry, "draft" | "location">, items: readonly PantryItem[], today: string): AddPlan {
  const { draft } = entry;
  const key = normalizeName(draft.name);
  const same = items.filter((item) => !item.toBuy && !item.members && normalizeName(item.name) === key);
  const here = same.filter((item) => !item.out && (item.location ?? "").toLowerCase() === entry.location.toLowerCase());
  const add: AddPlan = { kind: "new", ops: [{ op: "add", location: entry.location, drafts: [draft] }], note: null };
  const newDay = dayOf(draft.dates);

  if (here.length === 0) {
    const out = same.find((item) => item.out);
    if (!out || (out.location ?? "").toLowerCase() !== entry.location.toLowerCase()) return add;
    return {
      kind: "restock",
      ops: [
        {
          op: "restock",
          ref: refOf(out),
          today,
          bought: newDay ?? today,
          ...(draft.amount.kind !== "none" ? { amount: draft.amount } : {}),
        },
      ],
      note: "back in stock",
    };
  }

  const undated = (item: PantryItem) => Object.keys(item.dates).length === 0;
  const sameDay = (item: PantryItem) => newDay !== undefined && dayOf(item.dates) === newDay && !item.dates.opened && !item.dates.thawed;

  const target = here.find((item) => sameKind(item.amount, draft.amount) && (undated(item) || sameDay(item)));
  if (target) {
    const by = draft.amount.kind === "count" ? draft.amount.count : draft.amount.kind === "measure" ? draft.amount.value : 0;
    const after = raise(target.amount, by);
    // With several batches here, say which one grows.
    const batch = here.length > 1 ? ` (the batch ${dayOf(target.dates) ? `bought ${dayPhrase(dayOf(target.dates)!, today)}` : "with no date"})` : "";
    return {
      kind: "topUp",
      ops: [{ op: "more", ref: refOf(target), by }],
      note: `${target.name}: ${amountWords(target.amount)} → ${amountWords(after)}${batch}`,
    };
  }

  // "12 eggs" where the line just says "Eggs": that line gets the amount (and the date).
  const plainLine = here.find((item) => item.amount.kind === "none" && Object.keys(item.dates).length === 0);
  if (draft.amount.kind !== "none" && plainLine && draft.amount.kind !== "level") {
    const ops: PantryOp[] = [{ op: "setAmount", ref: refOf(plainLine), amount: draft.amount }];
    const dates = Object.fromEntries(Object.entries(draft.dates).filter(([, value]) => Boolean(value))) as PantryDates;
    if (Object.keys(dates).length) {
      const indent = /^\s*/.exec(plainLine.raw)?.[0] ?? "";
      const raw = indent + formatItemLine({ ...draftOf(plainLine), amount: draft.amount, out: false });
      ops.push({ op: "setDates", ref: { line: plainLine.line, raw }, dates });
    }
    return { kind: "topUp", ops, note: `${plainLine.name}: now ${amountWords(draft.amount)}` };
  }

  if (draft.amount.kind === "none") {
    const plain = here.find((item) => item.amount.kind === "none" && undated(item));
    if (plain) {
      return newDay
        ? { kind: "here", ops: [{ op: "setDates", ref: refOf(plain), dates: { bought: newDay } }], note: "already here · adds the date" }
        : { kind: "here", ops: [], note: "already here" };
    }
  }

  // The reason a person would give: an open one, a different day, no amount, then the unit.
  const compatible = here.some((item) => sameKind(item.amount, draft.amount) || item.amount.kind === draft.amount.kind);
  const opened = here.some((item) => item.dates.opened || item.dates.thawed);
  const otherDay = here.some((item) => dayOf(item.dates) !== undefined && dayOf(item.dates) !== newDay);
  return {
    ...add,
    kind: "apart",
    note: opened
      ? "kept apart: one is open"
      : otherDay
        ? "kept apart: bought on a different day"
        : draft.amount.kind === "none"
          ? "kept apart: no amount given"
          : !compatible
            ? "kept apart: counted differently"
            : "kept apart: bought on a different day",
  };
}

/** One To-buy line into stock at `place`: restocks a line that ran out, tops one up, or adds one. */
function putAwayOne(body: string, item: PantryItem, place: string, today: string, bought: string): string {
  const removed = removeItem(body, item.line);
  const frozen = storageOf(place) === "freezer";
  const draft: PantryItemDraft = {
    name: item.name,
    amount: item.amount,
    dates: frozen ? { bought, frozen: bought } : { bought },
    out: false,
    buy: false,
    note: item.note,
    members: null,
  };
  const plan = planAdd({ draft, location: place }, parsePantry(removed).items, today);
  return plan.ops.reduce(applyPantryOp, removed);
}

/**
 * Where a To-buy line goes when it is put away: where that item lived, else
 * by its kind (`placeFor`); when neither says, the kitchen's shelf place (its
 * first shelf heading, else "Pantry"), with `known: false` so whoever put it
 * there can say so. The pantry's shopping sheet asks instead; agents cannot be
 * asked, so every path agrees on this fallback.
 */
export function putAwayPlace(body: string, name: string): { place: string; known: boolean } {
  const pantry = parsePantry(body);
  const locations = pantry.locations.map((location) => location.name);
  const known = placeFor(name, locations, pantry.items);
  return known ? { place: known, known: true } : { place: guessLocation(name, locations, pantry.items), known: false };
}

/**
 * Put away (docs/33_KITCHEN_POLISH_PLAN.md §4.6): every ticked line becomes
 * stock, so nothing stays ticked. A To-buy line goes to `places` when the
 * sheet asked, else `putAwayPlace`.
 */
function putAway(body: string, today: string, bought: string, places: Record<string, string>): string {
  let next = body;
  for (let guard = 0; guard < 500; guard += 1) {
    const item = parsePantry(next).items.find((entry) => entry.buy && entry.got);
    if (!item) break;
    if (!item.toBuy) {
      next = applyPantryOp(next, { op: "restock", ref: refOf(item), today, bought });
      continue;
    }
    const place = places[normalizeName(item.name)] ?? putAwayPlace(next, item.name).place;
    next = putAwayOne(next, item, place, today, bought);
  }
  return next;
}

/** Ticked To-buy lines whose place is not known: Put away asks for these. */
export function placesToAsk(items: readonly PantryItem[], locations: readonly string[]): PantryItem[] {
  return items.filter((item) => item.toBuy && item.got && placeFor(item.name, locations, items) === null);
}
