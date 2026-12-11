/**
 * How fresh an item is (docs/32_KITCHEN_PLAN.md §4): an effective "use by"
 * from the item's dates and a shelf life, and a state that says what to do.
 * Estimates are guidance, not food safety; a printed date always wins while
 * the item is sealed.
 */
import { timeLeftWords } from "../ui/words";
import { normalizeName, type PantryItem } from "./pantry";

/** Where something is kept, as far as shelf life cares. */
export type StorageKind = "fridge" | "freezer" | "shelf";

export type ShelfLife = {
  /** Days in the fridge (sealed, or raw). */
  fridge?: number;
  freezer?: number;
  shelf?: number;
  /** Days once opened, wherever it is kept. */
  opened?: number;
};

export type ShelfLifeRule = {
  /** A label for the rule ("raw poultry"). */
  kind: string;
  /** Normalised words; the rule applies when the item's name contains one. */
  keywords: readonly string[];
  life: ShelfLife;
};

/** Built-in estimates, most specific first; user rules go in front of them. */
export const DEFAULT_SHELF_LIFE: readonly ShelfLifeRule[] = [
  { kind: "leftovers", keywords: ["leftover", "leftovers"], life: { fridge: 4, freezer: 90 } },
  { kind: "raw poultry", keywords: ["chicken", "turkey", "thigh", "thighs", "drumstick", "drumsticks", "wings"], life: { fridge: 2, freezer: 120 } },
  { kind: "mince", keywords: ["mince", "ground beef", "ground pork", "ground turkey"], life: { fridge: 2, freezer: 120 } },
  { kind: "fish", keywords: ["fish", "salmon", "cod", "tuna steak", "prawns", "shrimp"], life: { fridge: 2, freezer: 120 } },
  { kind: "raw meat", keywords: ["beef", "pork", "lamb", "steak", "sausage", "sausages", "bacon"], life: { fridge: 4, freezer: 120 } },
  { kind: "eggs", keywords: ["egg", "eggs"], life: { fridge: 28 } },
  { kind: "milk", keywords: ["milk"], life: { fridge: 7, opened: 5, freezer: 90 } },
  { kind: "cream", keywords: ["cream"], life: { fridge: 10, opened: 5 } },
  { kind: "yogurt", keywords: ["yogurt", "yoghurt"], life: { fridge: 14, opened: 5 } },
  { kind: "shredded cheese", keywords: ["shredded cheese", "grated cheese"], life: { fridge: 21, opened: 7, freezer: 120 } },
  { kind: "soft cheese", keywords: ["mozzarella", "ricotta", "feta", "brie", "cream cheese"], life: { fridge: 14, opened: 5 } },
  { kind: "hard cheese", keywords: ["cheese", "cheddar", "gruyere", "parmesan", "colby"], life: { fridge: 60, opened: 28, freezer: 120 } },
  { kind: "butter", keywords: ["butter"], life: { fridge: 60, freezer: 180 } },
  { kind: "leafy greens", keywords: ["spinach", "lettuce", "salad", "rocket", "arugula", "kale", "herbs", "parsley", "coriander", "cilantro", "basil"], life: { fridge: 5 } },
  { kind: "berries", keywords: ["berries", "berry", "strawberries", "raspberries", "blueberries"], life: { fridge: 4, freezer: 240 } },
  { kind: "fermented", keywords: ["kimchi", "sauerkraut", "miso", "gochujang"], life: { fridge: 90, opened: 90 } },
  { kind: "jarred pasta sauce", keywords: ["pasta sauce", "tomato sauce", "passata", "pesto"], life: { shelf: 365, opened: 5 } },
  { kind: "bread", keywords: ["bread", "sourdough", "bagel", "bagels", "tortilla", "tortillas", "buns"], life: { shelf: 5, freezer: 90 } },
  { kind: "vegetables", keywords: ["cabbage", "carrot", "carrots", "bell pepper", "bell peppers", "broccoli", "cucumber", "zucchini", "courgette", "mushrooms", "tomato", "tomatoes", "onion", "onions", "potato", "potatoes"], life: { fridge: 7, shelf: 14, freezer: 240 } },
  { kind: "fruit", keywords: ["apple", "apples", "banana", "bananas", "orange", "oranges", "lemon", "lemons", "lime", "limes", "grapes"], life: { fridge: 14, shelf: 7, freezer: 240 } },
  { kind: "tins", keywords: ["tin", "tins", "can", "cans", "canned", "tinned"], life: { shelf: 730, opened: 3 } },
  { kind: "oils", keywords: ["oil"], life: { shelf: 365, opened: 180 } },
  { kind: "condiments", keywords: ["sauce", "mayo", "mayonnaise", "ketchup", "mustard", "sriracha", "vinegar", "jam", "jams", "honey", "syrup"], life: { fridge: 180, shelf: 365, opened: 30 } },
  { kind: "dry goods", keywords: ["pasta", "fusilli", "penne", "spaghetti", "rice", "flour", "oats", "granola", "cereal", "lentils", "beans", "sugar", "corn flour", "cornstarch"], life: { shelf: 365, opened: 180 } },
  { kind: "spices", keywords: ["spice", "spices", "salt", "black pepper", "peppercorns", "paprika", "cumin", "powder", "flakes", "seasoning"], life: { shelf: 365 } },
];

/** Fallback days per storage kind when no rule matches. */
const FALLBACK: Record<StorageKind, number> = { fridge: 7, freezer: 120, shelf: 365 };
/** A thawed item keeps about this long in the fridge. */
const THAWED_DAYS = 2;

/** What a location name means for storage: "Freezer" → freezer, "Spices" → shelf. */
export function storageOf(location: string | null): StorageKind {
  const name = normalizeName(location ?? "");
  if (/freez/.test(name)) return "freezer";
  if (/fridge|refrigerator|chill|leftover|dairy/.test(name)) return "fridge";
  return "shelf";
}

/** The words of the longest keyword of `rule` that appears in the padded name, or 0. */
function matchLength(padded: string, rule: ShelfLifeRule): number {
  let best = 0;
  for (const keyword of rule.keywords) {
    const normal = normalizeName(keyword);
    if (normal.length > best && padded.includes(` ${normal} `)) best = normal.length;
  }
  return best;
}

/**
 * The rule for `name`: among rules with a keyword in it (whole words), the one
 * with the longest keyword, so "pasta sauce" beats "cheese" for "Pasta sauce
 * (4 cheese)"; a tie goes to the earlier rule. A user's own rule (any not in
 * the built-ins) always beats a built-in one.
 */
export function ruleFor(name: string, rules: readonly ShelfLifeRule[] = DEFAULT_SHELF_LIFE): ShelfLifeRule | null {
  const padded = ` ${normalizeName(name)} `;
  let best: ShelfLifeRule | null = null;
  let bestUser = false;
  let bestLength = 0;
  for (const rule of rules) {
    const length = matchLength(padded, rule);
    if (length === 0) continue;
    const user = !DEFAULT_SHELF_LIFE.includes(rule);
    if (!best || (user && !bestUser) || (user === bestUser && length > bestLength)) {
      best = rule;
      bestUser = user;
      bestLength = length;
    }
  }
  return best;
}

/**
 * The user's shelf-life overrides (from the rules note) in front of the
 * built-in rules. An override fills in only what it says: "kimchi · opened ·
 * 3 months" keeps the built-in fridge estimate for kimchi.
 */
export function withUserRules(user: readonly ShelfLifeRule[] | null | undefined): readonly ShelfLifeRule[] {
  if (!user || user.length === 0) return DEFAULT_SHELF_LIFE;
  const merged = user.map((rule) => ({
    ...rule,
    life: { ...ruleFor(rule.keywords[0] ?? rule.kind)?.life, ...rule.life },
  }));
  return [...merged, ...DEFAULT_SHELF_LIFE];
}

export type FreshnessState = "fresh" | "soon" | "today" | "check" | "past" | "none";

export type Freshness = {
  state: FreshnessState;
  /** The effective use-by day, or null with nothing to go on. */
  useBy: string | null;
  /** Whole days from today to `useBy` (negative once past). */
  daysLeft: number | null;
  /** True for an estimate, false for a printed date. */
  estimated: boolean;
  /** The length of the item's life in days, for the ring. */
  lifeDays: number | null;
  /** Share of life left, 0..1. */
  remaining: number | null;
  /** Which date the estimate counts from. */
  basis: "printed" | "opened" | "frozen" | "thawed" | "bought" | null;
};

const NONE: Freshness = { state: "none", useBy: null, daysLeft: null, estimated: true, lifeDays: null, remaining: null, basis: null };

function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function between(from: string, to: string): number {
  const [a, b] = [from, to].map((day) => {
    const [y, m, d] = day.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  });
  return Math.round((b - a) / 86_400_000);
}

/**
 * The item's freshness on `today`. `rules` are tried in order; pass the user's
 * overrides followed by `DEFAULT_SHELF_LIFE`.
 */
export function freshnessOf(
  item: Pick<PantryItem, "name" | "location" | "dates" | "out">,
  today: string,
  rules: readonly ShelfLifeRule[] = DEFAULT_SHELF_LIFE,
): Freshness {
  if (item.out) return NONE;
  const { dates } = item;
  const storage = storageOf(item.location);
  const life = ruleFor(item.name, rules)?.life ?? {};
  const inFreezer = storage === "freezer" && !dates.thawed;

  let start: string | null = null;
  let days: number | null = null;
  let basis: Freshness["basis"] = null;
  let estimated = true;

  if (dates.thawed) {
    start = dates.thawed;
    days = THAWED_DAYS;
    basis = "thawed";
  } else if (inFreezer && (dates.frozen ?? dates.bought)) {
    start = (dates.frozen ?? dates.bought) as string;
    days = life.freezer ?? FALLBACK.freezer;
    basis = "frozen";
  } else if (dates.opened) {
    start = dates.opened;
    days = life.opened ?? life[storage] ?? Math.min(30, FALLBACK[storage]);
    basis = "opened";
  } else if (dates.exp) {
    const total = dates.bought ? Math.max(1, between(dates.bought, dates.exp)) : (life[storage] ?? FALLBACK[storage]);
    return finish(dates.exp, total, today, false, "printed");
  } else if (dates.bought) {
    start = dates.bought;
    days = life[storage] ?? FALLBACK[storage];
    basis = "bought";
  }

  if (start === null || days === null) return NONE;
  let useBy = addDays(start, days);

  // An opened item never outlives its printed date.
  if (basis === "opened" && dates.exp && dates.exp < useBy) {
    useBy = dates.exp;
    estimated = false;
  }

  return finish(useBy, days, today, estimated, estimated ? basis : "printed");
}

function finish(useBy: string, lifeDays: number, today: string, estimated: boolean, basis: Freshness["basis"]): Freshness {
  const daysLeft = between(today, useBy);
  const remaining = Math.max(0, Math.min(1, daysLeft / Math.max(1, lifeDays)));
  let state: FreshnessState;
  if (daysLeft < 0) state = estimated ? "check" : "past";
  else if (daysLeft === 0) state = "today";
  else if (daysLeft <= 3 || remaining <= 0.25) state = "soon";
  else state = "fresh";
  return { state, useBy, daysLeft, estimated, lifeDays, remaining, basis };
}

/** A life this short or shorter is worth dating (docs/33_KITCHEN_POLISH_PLAN.md §3, principle 2). */
const SHORT_LIFE_DAYS = 30;

/**
 * Whether `item` is a thing that goes off, so its dates matter: anything in
 * the freezer; in the fridge, anything but long keepers (mayo, mustard, hard
 * cheese, butter, ferments); on a shelf, only kinds with a short shelf life
 * (bread, fruit, vegetables). Only these get a ring, a dated second line and
 * date triage; salt never asks.
 */
export function goesOff(item: Pick<PantryItem, "name" | "location">, rules: readonly ShelfLifeRule[] = DEFAULT_SHELF_LIFE): boolean {
  const storage = storageOf(item.location);
  if (storage === "freezer") return true;
  const life = ruleFor(item.name, rules)?.life;
  // A jar kept on a shelf until opened (pasta sauce) is in the fridge because it is open.
  if (storage === "fridge") return (life?.fridge ?? life?.opened ?? life?.shelf ?? FALLBACK.fridge) <= SHORT_LIFE_DAYS;
  const days = life?.shelf ?? life?.fridge;
  return days !== undefined && days <= SHORT_LIFE_DAYS;
}

/** Whether a state belongs in "use soon". */
export function isUrgent(state: FreshnessState): boolean {
  return state === "soon" || state === "today" || state === "check" || state === "past";
}

/** Urgency for sorting: lower is more urgent; items with no date last. */
export function urgencyRank(freshness: Freshness): number {
  return freshness.daysLeft ?? Number.POSITIVE_INFINITY;
}

/** The short label under an item: "about 2 days left", "check it", "past date". */
export function freshnessLabel(freshness: Freshness): string {
  switch (freshness.state) {
    case "past":
      return "past date";
    case "check":
      return "check it";
    case "today":
      return "use today";
    case "soon":
    case "fresh":
      return freshness.daysLeft === null ? "" : timeLeftWords(freshness.daysLeft, freshness.estimated);
    case "none":
      return "";
  }
}

/**
 * A window event the pantry widget fires after a write that went through the
 * server (a toss's waste-log line, a Read-mode edit): dashboard blocks on the
 * page reload when they hear it.
 */
export const KITCHEN_CHANGED = "vault-kitchen:changed";
