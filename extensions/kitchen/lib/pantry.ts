/**
 * The pantry format (docs/32_KITCHEN_PLAN.md §3.1): the body of a `:::pantry`
 * container. Headings are locations, list items are things in stock, and
 * small tokens carry amounts, dates and flags:
 *
 *   ### Fridge
 *   - 12 Eggs :bought[2026-12-01]
 *   - Pasta sauce :level[half] :opened[2026-12-05] — the good one
 *   - Gruyère :out :buy
 *
 *   ### To buy
 *   - 2lb Ground beef — one for meat sauce
 *   - Cucumber :got
 *
 * A `### To buy` heading is reserved (docs/33_KITCHEN_POLISH_PLAN.md §4.6):
 * its lines are things to buy that are not stock (an amount, a name, a note,
 * and `:got` once ticked), never a location and never counted as stock. They
 * parse as items with `toBuy` set, `out` and `buy` true, so everything that
 * reads stock already skips them. `:got` also ticks a stock line's `:buy`.
 *
 * Parsing is forgiving (any line that is not a heading or a list item is kept
 * as it is), and every edit rewrites only the lines it touches, so a person's
 * own notes inside the block survive the extension's changes.
 */
import { isPantryUnit, parseNumber, readLeadingUnit } from "./quantity";

export type PantryLevel = "full" | "half" | "low";
export const PANTRY_LEVELS: readonly PantryLevel[] = ["full", "half", "low"];

export type PantryAmount =
  | { kind: "none" }
  | { kind: "count"; count: number; size: { value: number; unit: string } | null }
  | { kind: "measure"; value: number; unit: string }
  | { kind: "level"; level: PantryLevel };

export const PANTRY_DATE_KEYS = ["bought", "opened", "exp", "frozen", "thawed"] as const;
export type PantryDateKey = (typeof PANTRY_DATE_KEYS)[number];
export type PantryDates = Partial<Record<PantryDateKey, string>>;

export type PantryItem = {
  /** 0-based index of the item's line in the body: its handle for edits. */
  line: number;
  /** The heading above it, or null before the first heading. */
  location: string | null;
  name: string;
  amount: PantryAmount;
  dates: PantryDates;
  out: boolean;
  buy: boolean;
  note: string | null;
  /** `Spices: Salt, Pepper` holds several unquantified things in one line. */
  members: string[] | null;
  raw: string;
  /** A line in the `### To buy` section: something to buy, never stock. */
  toBuy: boolean;
  /** `:got`: ticked on the shopping list, not yet put away. */
  got: boolean;
};

export type PantryLocation = { name: string; line: number };

export type Pantry = {
  lines: string[];
  /** Places stock is kept: every heading but `To buy`. */
  locations: PantryLocation[];
  /** Stock lines, then To-buy lines (`toBuy`), in document order. */
  items: PantryItem[];
  /** The `### To buy` heading, when the pantry has one. */
  toBuy: PantryLocation | null;
};

/** The reserved heading for the shopping list's own lines. */
export const TO_BUY = "To buy";

export function isToBuyHeading(name: string | null | undefined): boolean {
  return normalizeName(name ?? "") === "to buy";
}

const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const ITEM = /^(\s*)[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/;
const DATE_TOKEN = /(?:^|\s):(bought|opened|exp|frozen|thawed|level)\[([^\]]*)\]/gi;
const FLAG_TOKEN = /(?:^|\s):(out|buy|got)(?=\s|$)/gi;
const NOTE_SEPARATOR = /\s+(?:—|--)\s+/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parsePantry(body: string): Pantry {
  const lines = body.split("\n");
  const locations: PantryLocation[] = [];
  const items: PantryItem[] = [];
  let location: string | null = null;
  let toBuy: PantryLocation | null = null;
  let inToBuy = false;

  lines.forEach((text, line) => {
    const heading = HEADING.exec(text);
    if (heading) {
      location = heading[1].trim();
      inToBuy = isToBuyHeading(location);
      if (inToBuy) toBuy ??= { name: location, line };
      else locations.push({ name: location, line });
      return;
    }
    const item = parseItemLine(text, line, location);
    if (!item) return;
    // A To-buy line is never stock: out, on the list, whatever its tokens say.
    items.push(inToBuy ? { ...item, toBuy: true, out: true, buy: true } : item);
  });

  return { lines, locations, items, toBuy };
}

/** One list line, or null when the line is not a list item with a name. */
export function parseItemLine(text: string, line: number, location: string | null): PantryItem | null {
  const match = ITEM.exec(text);
  if (!match) return null;
  let rest = match[2];

  let note: string | null = null;
  const separator = NOTE_SEPARATOR.exec(rest);
  if (separator) {
    note = rest.slice(separator.index + separator[0].length).trim() || null;
    rest = rest.slice(0, separator.index);
  }

  const dates: PantryDates = {};
  let level: PantryLevel | null = null;
  rest = rest.replace(DATE_TOKEN, (_all, key: string, value: string) => {
    const k = key.toLowerCase();
    const v = value.trim().toLowerCase();
    if (k === "level") {
      if ((PANTRY_LEVELS as readonly string[]).includes(v)) level = v as PantryLevel;
    } else if (DAY.test(v)) {
      dates[k as PantryDateKey] = v;
    }
    return "";
  });

  let out = false;
  let buy = false;
  let got = false;
  rest = rest.replace(FLAG_TOKEN, (_all, flag: string) => {
    const key = flag.toLowerCase();
    if (key === "out") out = true;
    else if (key === "got") got = true;
    else buy = true;
    return "";
  });

  rest = rest.replace(/\s+/g, " ").trim();
  const { amount, name: afterAmount } = readAmount(rest);
  const groupMatch = /^([^:]{1,40}):\s+(.+)$/.exec(afterAmount);
  const members = groupMatch
    ? groupMatch[2].split(/\s*[,·]\s*/).map((part) => part.trim()).filter(Boolean)
    : null;
  const name = (groupMatch && members && members.length > 1 ? groupMatch[1] : afterAmount).trim();
  if (!name) return null;

  return {
    line,
    location,
    name,
    amount: level ? { kind: "level", level } : amount,
    dates,
    out,
    buy,
    note,
    members: members && members.length > 1 ? members : null,
    raw: text,
    toBuy: false,
    got,
  };
}

/**
 * Words that count things the way a unit would: "1.5 heads garlic", "2 cans
 * tuna". Kept as a measure in that word (never converted), so the name is
 * the thing itself.
 */
const COUNT_NOUNS: Record<string, string> = {
  head: "head", heads: "head", clove: "clove", cloves: "clove", can: "can", cans: "can", tin: "tin", tins: "tin",
  jar: "jar", jars: "jar", bottle: "bottle", bottles: "bottle", pack: "pack", packs: "pack", packet: "packet",
  packets: "packet", bag: "bag", bags: "bag", box: "box", boxes: "box", loaf: "loaf", loaves: "loaf",
  bunch: "bunch", bunches: "bunch", block: "block", blocks: "block", carton: "carton", cartons: "carton",
  tub: "tub", tubs: "tub", bulb: "bulb", bulbs: "bulb", stick: "stick", sticks: "stick", slice: "slice", slices: "slice",
};

/** "heads" for 1.5 head, "head" for 1. */
export function nounFor(unit: string, value: number): string {
  if (value <= 1) return unit;
  if (unit === "loaf") return "loaves";
  if (/(?:x|ch|sh|s)$/.test(unit)) return `${unit}es`;
  return `${unit}s`;
}

const DECIMAL = String.raw`\d+(?:[.,]\d+)?`;

/** `12 Eggs`, `12x Eggs`, `7x100g Yogurt`, `900g Fusilli`, `1.5 L Milk`, `1.5 heads garlic`. */
function readAmount(text: string): { amount: PantryAmount; name: string } {
  const sized = /^(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\s+(.+)$/.exec(text);
  if (sized) {
    const unit = readLeadingUnit(sized[3]);
    const value = parseNumber(sized[2]);
    if (unit && isPantryUnit(unit.unit) && value !== null) {
      return { amount: { kind: "count", count: Number(sized[1]), size: { value, unit: unit.unit } }, name: sized[4] };
    }
  }

  const measured = new RegExp(String.raw`^(${DECIMAL})\s*([a-zA-Z]+)\.?\s+(.+)$`).exec(text);
  if (measured) {
    const value = parseNumber(measured[1]);
    const unit = readLeadingUnit(measured[2]);
    if (unit && isPantryUnit(unit.unit) && value !== null) {
      return { amount: { kind: "measure", value, unit: unit.unit }, name: measured[3] };
    }
    const noun = COUNT_NOUNS[measured[2].toLowerCase()];
    const name = measured[3].replace(/^of\s+/i, "");
    if (noun && value !== null && value > 0 && name) {
      return { amount: { kind: "measure", value, unit: noun }, name };
    }
  }

  const counted = new RegExp(String.raw`^(${DECIMAL})\s*[x×]?\s+(.+)$`).exec(text);
  if (counted) {
    const count = parseNumber(counted[1]);
    if (count !== null) return { amount: { kind: "count", count, size: null }, name: counted[2] };
  }

  return { amount: { kind: "none" }, name: text };
}

function trimNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** An amount as a line starts with it: "12", "7x100g", "900g", "1.5 heads"; "" for none or a level. */
function amountPrefix(amount: PantryAmount): string {
  if (amount.kind === "count") {
    return amount.size ? `${trimNumber(amount.count)}x${trimNumber(amount.size.value)}${amount.size.unit}` : trimNumber(amount.count);
  }
  if (amount.kind === "measure") {
    return isPantryUnit(amount.unit) ? `${trimNumber(amount.value)}${amount.unit}` : `${trimNumber(amount.value)} ${nounFor(amount.unit, amount.value)}`;
  }
  return "";
}

/**
 * An amount as it reads in the interface: "12", "6 × 330 ml", "2 L",
 * "1.5 heads", "Low"; "" for none.
 */
export function amountWords(amount: PantryAmount): string {
  switch (amount.kind) {
    case "count":
      return amount.size ? `${trimNumber(amount.count)} × ${trimNumber(amount.size.value)} ${amount.size.unit}` : trimNumber(amount.count);
    case "measure":
      return `${trimNumber(amount.value)} ${isPantryUnit(amount.unit) ? amount.unit : nounFor(amount.unit, amount.value)}`;
    case "level":
      return amount.level.charAt(0).toUpperCase() + amount.level.slice(1);
    case "none":
      return "";
  }
}

/** The canonical line for an item, without the list marker's indentation. */
export function formatItemLine(item: PantryItemDraft): string {
  const parts: string[] = [];
  const { amount } = item;
  const prefix = amountPrefix(amount);
  if (prefix) parts.push(prefix);

  parts.push(item.members ? `${item.name}: ${item.members.join(", ")}` : item.name);
  if (amount.kind === "level") parts.push(`:level[${amount.level}]`);
  for (const key of PANTRY_DATE_KEYS) {
    const value = item.dates[key];
    if (value) parts.push(`:${key}[${value}]`);
  }
  if (item.out) parts.push(":out");
  if (item.buy) parts.push(":buy");
  if (item.buy && item.got) parts.push(":got");

  return `- ${parts.join(" ")}${item.note ? ` — ${item.note}` : ""}`;
}

/** A To-buy line: an amount, the name, `:got` once ticked, a note. Nothing else. */
export function formatBuyLine(item: Pick<PantryItemDraft, "name" | "amount" | "note" | "members"> & { got?: boolean }): string {
  const prefix = amountPrefix(item.amount);
  const name = item.members ? `${item.name}: ${item.members.join(", ")}` : item.name;
  return `- ${prefix ? `${prefix} ` : ""}${name}${item.got ? " :got" : ""}${item.note ? ` — ${item.note}` : ""}`;
}

/** Whether `line` sits under the `### To buy` heading. */
function lineInToBuy(lines: readonly string[], line: number): boolean {
  for (let index = line - 1; index >= 0; index -= 1) {
    const heading = HEADING.exec(lines[index]);
    if (heading) return isToBuyHeading(heading[1].trim());
  }
  return false;
}

function indentOf(raw: string): string {
  return /^(\s*)/.exec(raw)?.[1] ?? "";
}

/** What a line says, without where it is: what ops write. `got` defaults to false. */
export type PantryItemDraft = Omit<PantryItem, "line" | "location" | "raw" | "toBuy" | "got"> & { got?: boolean };

/** Rewrites one item's line in `body`, keeping its indentation (and its section's format). */
export function replaceItem(body: string, line: number, next: PantryItemDraft): string {
  const lines = body.split("\n");
  if (line < 0 || line >= lines.length) return body;
  lines[line] = indentOf(lines[line]) + (lineInToBuy(lines, line) ? formatBuyLine(next) : formatItemLine(next));
  return lines.join("\n");
}

export function removeItem(body: string, line: number): string {
  const lines = body.split("\n");
  if (line < 0 || line >= lines.length) return body;
  lines.splice(line, 1);
  return lines.join("\n");
}

/** Every heading's line, To buy included: where one section ends. */
function headingLines(lines: readonly string[]): number[] {
  return lines.flatMap((text, line) => (HEADING.test(text) ? [line] : []));
}

/**
 * Adds items under `location`: after that location's last item, or under its
 * heading, or under a new `### location` heading (at the end, before a To
 * buy section). A null location puts them before the first heading; the
 * `To buy` location adds To-buy lines.
 */
export function addItems(body: string, location: string | null, drafts: PantryItemDraft[]): string {
  if (drafts.length === 0) return body;
  if (isToBuyHeading(location)) return addToBuy(body, drafts);
  const pantry = parsePantry(body);
  const lines = [...pantry.lines];
  const newLines = drafts.map((draft) => formatItemLine(draft));
  const key = location?.toLowerCase() ?? null;
  const headings = headingLines(lines);

  if (key === null) {
    const firstHeading = headings[0] ?? lines.length;
    const lastBefore = pantry.items.filter((item) => item.line < firstHeading).at(-1);
    const at = lastBefore ? lastBefore.line + 1 : firstHeading;
    lines.splice(at, 0, ...newLines);
    return lines.join("\n");
  }

  const heading = pantry.locations.find((entry) => entry.name.toLowerCase() === key);
  if (!heading) {
    if (pantry.toBuy) {
      // A new place goes before the shopping list, which stays last.
      let at = pantry.toBuy.line;
      while (at > 0 && lines[at - 1].trim() === "") at -= 1;
      lines.splice(at, 0, ...(at > 0 ? [""] : []), `### ${location}`, ...newLines);
      return lines.join("\n");
    }
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
    const spacer = lines.length > 0 ? [""] : [];
    return [...lines, ...spacer, `### ${location}`, ...newLines].join("\n");
  }

  const nextHeading = headings.find((line) => line > heading.line) ?? lines.length;
  const lastInSection = pantry.items.filter((item) => item.line > heading.line && item.line < nextHeading).at(-1);
  lines.splice(lastInSection ? lastInSection.line + 1 : heading.line + 1, 0, ...newLines);
  return lines.join("\n");
}

/** Adds To-buy lines at the end of the To buy section, making one (last) when there is none. */
export function addToBuy(body: string, drafts: ReadonlyArray<Pick<PantryItemDraft, "name" | "amount" | "note" | "members"> & { got?: boolean }>): string {
  if (drafts.length === 0) return body;
  const pantry = parsePantry(body);
  const lines = [...pantry.lines];
  const newLines = drafts.map((draft) => formatBuyLine(draft));
  if (!pantry.toBuy) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
    const spacer = lines.length > 0 ? [""] : [];
    return [...lines, ...spacer, `### ${TO_BUY}`, ...newLines].join("\n");
  }
  const start = pantry.toBuy.line;
  const next = headingLines(lines).find((line) => line > start) ?? lines.length;
  const last = pantry.items.filter((item) => item.toBuy && item.line > start && item.line < next).at(-1);
  lines.splice(last ? last.line + 1 : start + 1, 0, ...newLines);
  return lines.join("\n");
}

/** Moves an item to another location in the same body. */
export function moveItem(body: string, line: number, location: string, next: PantryItemDraft): string {
  return addItems(removeItem(body, line), location, [next]);
}

/** A name compared loosely: case, accents and punctuation ignored. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Items with the same name and location, oldest batch first: one row in the UI. */
export function groupBatches(items: readonly PantryItem[]): PantryItem[][] {
  const groups = new Map<string, PantryItem[]>();
  for (const item of items) {
    const key = `${item.toBuy ? "to buy" : normalizeName(item.location ?? "")}|${normalizeName(item.name)}|${item.out}|${item.toBuy ? item.line : ""}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].map((group) =>
    [...group].sort((a, b) => (batchDate(a) ?? "9999").localeCompare(batchDate(b) ?? "9999")),
  );
}

function batchDate(item: PantryItem): string | undefined {
  return item.dates.frozen ?? item.dates.bought ?? item.dates.opened ?? item.dates.exp;
}
