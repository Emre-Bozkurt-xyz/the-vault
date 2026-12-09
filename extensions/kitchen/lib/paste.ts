/**
 * Moving in (docs/32_KITCHEN_PLAN.md §5.4): any list pasted into a pantry, or
 * selected and turned into one. Today's bullet lists, a note app's export and a
 * receipt's text all work: headings (or `Fridge:` lines) set the location,
 * list markers and prices are dropped, and remarks in brackets become a level
 * ("almost out") or a note ("close to expiry").
 */
import { storageOf } from "./freshness";
import { normalizeName, type PantryItem } from "./pantry";
import { parseQuickAddEntry, type QuickAddEntry } from "./quick-add";

export type CleanLine =
  | { kind: "heading"; name: string }
  | { kind: "item"; text: string; low: boolean; note: string | null };

const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const MARKER = /^\s*(?:[-*+•·▪◦]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/;
const LABEL = /^([A-Za-z][A-Za-z &'/-]{0,30}):\s*$/;
const PRICE = /\s+(?:[$€£]\s?)?\d{1,4}[.,]\d{2}(?:\s*[A-Z]{1,2})?\s*$/;
const RECEIPT_NOISE =
  /^(?:sub\s?total|total|tax|hst|gst|pst|vat|visa|master\s?card|amex|debit|credit|change|balance|cash|tender|thank|points|savings|you saved|items? sold|store|cashier|receipt|approved|auth)\b/i;
const LOW = /^(?:almost (?:out|gone|empty|done)|nearly (?:out|gone|empty)|running (?:out|low)|going low(?: on (?:this|it))?|low|finishing|last one|a little left)$/i;
const STORAGE_HEADINGS = /^(?:fridge|refrigerator|freezer|pantry|cupboards?|shelf|shelves|counter|spices?|cellar|larder)$/i;

/** "MILK 2%" → "Milk 2%": receipts shout. */
function calm(text: string): string {
  if (text !== text.toUpperCase() || !/[A-Z]{2}/.test(text)) return text;
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * One pasted line, cleaned; null for a blank line, a link-only line or (with
 * `receipt`) a receipt's totals and payment lines.
 */
export function cleanLine(raw: string, options: { receipt?: boolean } = {}): CleanLine | null {
  const line = raw.replace(/\t/g, " ").trimEnd();
  if (!line.trim()) return null;

  const heading = HEADING.exec(line);
  if (heading) return { kind: "heading", name: heading[1].replace(/:$/, "").trim() };

  const bare = line.replace(MARKER, "").trim();
  if (!bare || /^[-*+•]$/.test(bare)) return null;
  const label = LABEL.exec(bare);
  if (label && !MARKER.test(line)) return { kind: "heading", name: label[1].trim() };
  if (!MARKER.test(line) && STORAGE_HEADINGS.test(bare)) return { kind: "heading", name: bare };
  // A link back to another page, a URL: not food.
  if (/^\[\[[^\]]*\]\]$|^\[[^\]]*\]\([^)]*\)$|^https?:\/\//.test(bare)) return null;
  if (options.receipt && RECEIPT_NOISE.test(bare)) return null;

  let text = options.receipt ? bare.replace(PRICE, "").trim() : bare;
  if (!/[a-z]/i.test(text)) return null;
  if (options.receipt) text = calm(text);

  let low = false;
  const notes: string[] = [];
  // "(4 cheese tomato, almost out)": the level and the note come out, the rest stays.
  text = text.replace(/\s*\(([^()]*)\)/g, (all, inner: string) => {
    const parts = inner.split(/\s*,\s*/).filter(Boolean);
    const kept = parts.filter((part) => {
      if (LOW.test(part.trim())) {
        low = true;
        return false;
      }
      if (/\b(?:expir\w*|use soon|use first|going off|past|old)\b/i.test(part)) {
        notes.push(part.trim());
        return false;
      }
      return true;
    });
    if (kept.length === parts.length) return all;
    return kept.length ? ` (${kept.join(", ")})` : "";
  });

  return { kind: "item", text: text.trim(), low, note: notes.length ? notes.join(", ") : null };
}

/** The kitchen's location a pasted heading means: same name, else same kind. */
export function matchLocation(name: string, locations: readonly string[]): string {
  const key = normalizeName(name);
  const same = locations.find((location) => normalizeName(location) === key);
  if (same) return same;
  // "Pantry" into a kitchen whose only cupboard is "Shelf": the same place.
  const kind = storageOf(name);
  const similar = locations.filter((location) => storageOf(location) === kind);
  return similar.length === 1 ? similar[0] : name.trim();
}

export type PasteRow = QuickAddEntry & {
  /** The cleaned text the row was read from, for editing. */
  text: string;
  /** The heading it came under, when there was one. */
  heading: string | null;
};

/** A row from one cleaned line, under `location` (or a guess). */
export function pasteRowOf(
  line: Extract<CleanLine, { kind: "item" }>,
  today: string,
  kitchen: { locations: readonly string[]; items: readonly PantryItem[] },
  options: { location?: string | null; dated?: boolean } = {},
): PasteRow | null {
  const entry = parseQuickAddEntry(line.text, today, kitchen, options);
  if (!entry) return null;
  const draft = { ...entry.draft };
  if (line.low && draft.amount.kind === "none") draft.amount = { kind: "level", level: "low" };
  if (line.note) draft.note = draft.note ? `${draft.note}; ${line.note}` : line.note;
  return { ...entry, draft, text: line.text, heading: options.location ?? null };
}

/** Every item in a pasted list, each with its location and whether the kitchen has it. */
export function parsePastedList(
  input: string,
  today: string,
  kitchen: { locations: readonly string[]; items: readonly PantryItem[] },
  options: { dated?: boolean } = {},
): PasteRow[] {
  const receipt = PRICE.test(input.split("\n").find((line) => PRICE.test(line)) ?? "");
  let location: string | null = null;
  const rows: PasteRow[] = [];
  for (const raw of input.split(/\r?\n/)) {
    const line = cleanLine(raw, { receipt });
    if (!line) continue;
    if (line.kind === "heading") {
      location = matchLocation(line.name, kitchen.locations);
      continue;
    }
    const row = pasteRowOf(line, today, kitchen, { location, dated: options.dated });
    if (row) rows.push(row);
  }
  return rows;
}

/**
 * A selected list as a pantry block: the existing list keeps its wording,
 * with headings for `Fridge:` lines and tokens for remarks the widget can read.
 */
export function wrapAsPantry(selected: string): string {
  const body: string[] = [];
  for (const raw of selected.replace(/\s+$/, "").split(/\r?\n/)) {
    const line = cleanLine(raw);
    if (!line) {
      if (!raw.trim() && body.length && body[body.length - 1] !== "") body.push("");
      continue;
    }
    if (line.kind === "heading") {
      if (body.length && body[body.length - 1] !== "") body.push("");
      body.push(`### ${line.name}`);
      continue;
    }
    body.push(`- ${line.text}${line.low ? " :level[low]" : ""}${line.note ? ` — ${line.note}` : ""}`);
  }
  while (body.length && body[0] === "") body.shift();
  return `:::pantry\n${body.join("\n").trim()}\n:::`;
}
