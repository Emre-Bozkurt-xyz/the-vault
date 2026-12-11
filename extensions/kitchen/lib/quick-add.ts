/**
 * Free input from the find-or-add bar and from agents (docs/32_KITCHEN_PLAN.md
 * §5.1): "12 eggs exp dec 20, milk, spinach bought yesterday" becomes pantry
 * drafts with a guessed location. Dates go through the SDK's date grammar,
 * looking forward for expiry and back for purchase.
 */
import { parseNaturalDate } from "@/lib/extension-api/dates";

import { ruleFor, storageOf, type StorageKind } from "./freshness";
import { normalizeName, parseItemLine, type PantryItem, type PantryItemDraft } from "./pantry";

export type QuickAddEntry = {
  draft: PantryItemDraft;
  /** Where it goes: the location it lived in before, else a guess by kind. */
  location: string;
  /** A known item with the same name in this kitchen (adds a batch to it). */
  existing: PantryItem | null;
};

const FREEZER_WORDS = /\b(frozen|ice cream|peas)\b/;
const FRIDGE_WORDS =
  /\b(milk|eggs?|chees\w*|yog\w*|chicken|beef|pork|mince|cream|butter|spinach|lettuce|salad|kimchi|tofu|ham|bacon|fish|salmon|berr\w*|gruy\w*|mozzarella|cheddar|parsley|coriander|herbs?|sausages?|leftovers?)\b/;

/** The kitchen's own place of a storage kind, else that kind's usual name. */
function placeOfKind(want: StorageKind, locations: readonly string[]): string {
  const found = locations.find((location) => storageOf(location) === want);
  if (found) return found;
  return want === "freezer" ? "Freezer" : want === "fridge" ? "Fridge" : "Pantry";
}

/**
 * Where `name` goes when it is known: the place it lived before (any stock
 * line of that name), else by its kind (fridge words, freezer words, a
 * shelf-life rule that says only one place). Null when neither tells, so the
 * interface can ask (docs/33_KITCHEN_POLISH_PLAN.md §4.6, Put away).
 */
export function placeFor(name: string, locations: readonly string[], items: readonly PantryItem[]): string | null {
  const key = normalizeName(name);
  const before = items.find((item) => !item.toBuy && normalizeName(item.name) === key && item.location);
  if (before?.location) return before.location;
  if (FREEZER_WORDS.test(key)) return placeOfKind("freezer", locations);
  if (FRIDGE_WORDS.test(key)) return placeOfKind("fridge", locations);
  const life = ruleFor(name)?.life;
  if (life?.shelf !== undefined && life.fridge === undefined) return placeOfKind("shelf", locations);
  if (life?.fridge !== undefined && life.shelf === undefined) return placeOfKind("fridge", locations);
  return null;
}

/** The location a new item most likely goes in, among the kitchen's own: as `placeFor`, else a shelf. */
export function guessLocation(name: string, locations: readonly string[], items: readonly PantryItem[]): string {
  return placeFor(name, locations, items) ?? placeOfKind("shelf", locations);
}

const DATE_PHRASE = String.raw`((?:in |last |next )?[a-z0-9]+(?: [a-z0-9]+)?(?: ago)?)`;

/** Pulls `exp <date>` / `bought <date>` / `opened <date>` off the end of an entry. */
function takeDates(text: string, today: string): { rest: string; dates: PantryItemDraft["dates"] } {
  const dates: PantryItemDraft["dates"] = {};
  let rest = text;
  const pattern = new RegExp(String.raw`\s+(exp(?:ires)?|use by|best before|bought|opened)\s+${DATE_PHRASE}$`, "i");

  for (let guard = 0; guard < 3; guard += 1) {
    const match = pattern.exec(rest);
    if (!match) break;
    const word = match[1].toLowerCase();
    const past = word === "bought" || word === "opened";
    const parsed = parseNaturalDate(match[2], today, { direction: past ? "past" : "future" });
    if (!parsed) break;
    if (past) dates[word as "bought" | "opened"] = parsed.day;
    else dates.exp = parsed.day;
    rest = rest.slice(0, match.index);
  }

  return { rest, dates };
}

/**
 * Splits `input` on commas and new lines into entries for this kitchen.
 * Every entry gets a bought date (today unless it says otherwise).
 */
export function parseQuickAdd(
  input: string,
  today: string,
  kitchen: { locations: readonly string[]; items: readonly PantryItem[] },
): QuickAddEntry[] {
  return input
    .split(/[,\n]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const entry = parseQuickAddEntry(part, today, kitchen);
      return entry ? [entry] : [];
    });
}

/**
 * One entry: `12 eggs exp dec 20`. `location` overrides the guess (a pasted
 * list's heading); `dated: false` leaves the bought date empty when the text
 * gives none, for stock that was not bought today (date triage follows).
 */
export function parseQuickAddEntry(
  part: string,
  today: string,
  kitchen: { locations: readonly string[]; items: readonly PantryItem[] },
  options: { location?: string | null; dated?: boolean } = {},
): QuickAddEntry | null {
  const { rest, dates } = takeDates(part.trim(), today);
  const parsed = parseItemLine(`- ${rest}`, 0, null);
  if (!parsed) return null;
  const name = parsed.name.charAt(0).toUpperCase() + parsed.name.slice(1);
  const location = options.location || guessLocation(name, kitchen.locations, kitchen.items);
  const existing =
    kitchen.items.find((item) => !item.out && normalizeName(item.name) === normalizeName(name)) ?? null;
  const frozen = storageOf(location) === "freezer";
  const bought = dates.bought ?? parsed.dates.bought ?? (options.dated === false ? undefined : today);
  return {
    location,
    existing,
    draft: {
      name,
      amount: parsed.amount,
      dates: {
        ...parsed.dates,
        ...dates,
        ...(bought ? { bought } : {}),
        ...(frozen && bought ? { frozen: bought } : {}),
      },
      out: false,
      buy: false,
      note: parsed.note,
      members: parsed.members,
    },
  };
}
