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
};

export type PantryLocation = { name: string; line: number };

export type Pantry = {
  lines: string[];
  locations: PantryLocation[];
  items: PantryItem[];
};

const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const ITEM = /^(\s*)[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/;
const DATE_TOKEN = /(?:^|\s):(bought|opened|exp|frozen|thawed|level)\[([^\]]*)\]/gi;
const FLAG_TOKEN = /(?:^|\s):(out|buy)(?=\s|$)/gi;
const NOTE_SEPARATOR = /\s+(?:—|--)\s+/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parsePantry(body: string): Pantry {
  const lines = body.split("\n");
  const locations: PantryLocation[] = [];
  const items: PantryItem[] = [];
  let location: string | null = null;

  lines.forEach((text, line) => {
    const heading = HEADING.exec(text);
    if (heading) {
      location = heading[1].trim();
      locations.push({ name: location, line });
      return;
    }
    const item = parseItemLine(text, line, location);
    if (item) items.push(item);
  });

  return { lines, locations, items };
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
  rest = rest.replace(FLAG_TOKEN, (_all, flag: string) => {
    if (flag.toLowerCase() === "out") out = true;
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
  };
}

/** `12 Eggs`, `12x Eggs`, `7x100g Yogurt`, `900g Fusilli`, `1.5 L Milk`. */
function readAmount(text: string): { amount: PantryAmount; name: string } {
  const sized = /^(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\s+(.+)$/.exec(text);
  if (sized) {
    const unit = readLeadingUnit(sized[3]);
    const value = parseNumber(sized[2]);
    if (unit && isPantryUnit(unit.unit) && value !== null) {
      return { amount: { kind: "count", count: Number(sized[1]), size: { value, unit: unit.unit } }, name: sized[4] };
    }
  }

  const measured = /^(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\.?\s+(.+)$/.exec(text);
  if (measured) {
    const unit = readLeadingUnit(measured[2]);
    const value = parseNumber(measured[1]);
    if (unit && isPantryUnit(unit.unit) && value !== null) {
      return { amount: { kind: "measure", value, unit: unit.unit }, name: measured[3] };
    }
  }

  const counted = /^(\d+)\s*[x×]?\s+(.+)$/.exec(text);
  if (counted) {
    return { amount: { kind: "count", count: Number(counted[1]), size: null }, name: counted[2] };
  }

  return { amount: { kind: "none" }, name: text };
}

function trimNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** The canonical line for an item, without the list marker's indentation. */
export function formatItemLine(item: Omit<PantryItem, "line" | "location" | "raw">): string {
  const parts: string[] = [];
  const { amount } = item;
  if (amount.kind === "count") {
    parts.push(amount.size ? `${amount.count}x${trimNumber(amount.size.value)}${amount.size.unit}` : String(amount.count));
  } else if (amount.kind === "measure") {
    parts.push(`${trimNumber(amount.value)}${amount.unit}`);
  }

  parts.push(item.members ? `${item.name}: ${item.members.join(", ")}` : item.name);
  if (amount.kind === "level") parts.push(`:level[${amount.level}]`);
  for (const key of PANTRY_DATE_KEYS) {
    const value = item.dates[key];
    if (value) parts.push(`:${key}[${value}]`);
  }
  if (item.out) parts.push(":out");
  if (item.buy) parts.push(":buy");

  return `- ${parts.join(" ")}${item.note ? ` — ${item.note}` : ""}`;
}

function indentOf(raw: string): string {
  return /^(\s*)/.exec(raw)?.[1] ?? "";
}

export type PantryItemDraft = Omit<PantryItem, "line" | "location" | "raw">;

/** Rewrites one item's line in `body`, keeping its indentation. */
export function replaceItem(body: string, line: number, next: PantryItemDraft): string {
  const lines = body.split("\n");
  if (line < 0 || line >= lines.length) return body;
  lines[line] = indentOf(lines[line]) + formatItemLine(next);
  return lines.join("\n");
}

export function removeItem(body: string, line: number): string {
  const lines = body.split("\n");
  if (line < 0 || line >= lines.length) return body;
  lines.splice(line, 1);
  return lines.join("\n");
}

/**
 * Adds items under `location`: after that location's last item, or under its
 * heading, or under a new `### location` heading at the end. A null location
 * puts them before the first heading.
 */
export function addItems(body: string, location: string | null, drafts: PantryItemDraft[]): string {
  if (drafts.length === 0) return body;
  const pantry = parsePantry(body);
  const lines = [...pantry.lines];
  const newLines = drafts.map((draft) => formatItemLine(draft));
  const key = location?.toLowerCase() ?? null;

  if (key === null) {
    const firstHeading = pantry.locations[0]?.line ?? lines.length;
    const lastBefore = pantry.items.filter((item) => item.line < firstHeading).at(-1);
    const at = lastBefore ? lastBefore.line + 1 : firstHeading;
    lines.splice(at, 0, ...newLines);
    return lines.join("\n");
  }

  const heading = pantry.locations.find((entry) => entry.name.toLowerCase() === key);
  if (!heading) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
    const spacer = lines.length > 0 ? [""] : [];
    return [...lines, ...spacer, `### ${location}`, ...newLines].join("\n");
  }

  const nextHeading = pantry.locations.find((entry) => entry.line > heading.line)?.line ?? lines.length;
  const lastInSection = pantry.items.filter((item) => item.line > heading.line && item.line < nextHeading).at(-1);
  lines.splice(lastInSection ? lastInSection.line + 1 : heading.line + 1, 0, ...newLines);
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
    const key = `${normalizeName(item.location ?? "")}|${normalizeName(item.name)}|${item.out}`;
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
