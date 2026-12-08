/**
 * Matching a recipe's ingredients to what a kitchen holds
 * (docs/32_KITCHEN_PLAN.md §5.5): have, low, missing, a staple, or a likely
 * match ("maybe") for the user to confirm once. Deterministic and cautious:
 * a wrong "have" is worse than a "maybe", so loose matches are only ever
 * suggestions, and a confirmed alias decides from then on.
 */
import { normalizeName, type PantryItem } from "./pantry";

export type MatchStatus = "have" | "low" | "missing" | "staple" | "maybe";

export type KitchenRules = {
  /** Always assumed in stock ("salt", "water"). */
  staples: readonly string[];
  /** Confirmed: recipe name → pantry name. */
  aliases: ReadonlyArray<{ from: string; to: string }>;
  /** Rejected suggestions: recipe name ≠ pantry name. */
  rejected: ReadonlyArray<{ from: string; to: string }>;
};

export const DEFAULT_STAPLES: readonly string[] = ["salt", "black pepper", "pepper", "water", "ice"];

export const EMPTY_RULES: KitchenRules = { staples: DEFAULT_STAPLES, aliases: [], rejected: [] };

/** Words that describe an ingredient without changing what it is. */
const DESCRIPTORS = new Set([
  "dry", "dried", "fresh", "freshly", "unsalted", "salted", "whole", "low", "moisture",
  "sharp", "mild", "large", "small", "medium", "extra", "virgin", "chopped", "diced", "minced",
  "sliced", "grated", "shredded", "finely", "roughly", "coarsely", "kosher", "sea", "flaky",
  "boneless", "skinless", "ripe", "cold", "warm", "softened", "melted", "room", "temperature",
  "packed", "loosely", "about", "plus", "more", "the", "a", "an", "of", "and", "or", "for",
  "to", "taste", "optional", "organic", "good", "quality", "ground",
]);

/** Kinds of thing, for suggesting a substitute: cheddar is a cheese. */
const FAMILIES: Record<string, readonly string[]> = {
  cheese: ["cheese", "cheddar", "mozzarella", "gruyere", "colby", "jack", "parmesan", "feta", "brie", "gouda", "emmental", "halloumi"],
  pasta: ["pasta", "cavatappi", "fusilli", "penne", "macaroni", "rigatoni", "spaghetti", "linguine", "farfalle", "orzo", "noodles"],
  rice: ["rice", "basmati", "jasmine", "arborio"],
  oil: ["oil"],
  vinegar: ["vinegar"],
  flour: ["flour"],
  sugar: ["sugar"],
  onion: ["onion", "onions", "shallot", "shallots", "scallion", "scallions"],
  chicken: ["chicken", "thigh", "thighs", "breast", "breasts", "drumsticks", "wings"],
  cream: ["cream"],
};

function singular(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("es") && /(?:ch|sh|x|ss|o)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** The words that say what something is: "2 lb dry cavatappi" → ["cavatappi"]. */
export function coreWords(name: string): string[] {
  return normalizeName(name)
    .split(" ")
    .filter((word) => word && !DESCRIPTORS.has(word) && !/^\d/.test(word))
    .map(singular);
}

function key(name: string): string {
  return coreWords(name).join(" ");
}

function familyOf(words: readonly string[]): string | null {
  for (const [family, members] of Object.entries(FAMILIES)) {
    if (words.some((word) => members.includes(word) || members.includes(`${word}s`))) return family;
  }
  return null;
}

export type IngredientMatch = {
  status: MatchStatus;
  /** The pantry item it matched (or is suggested to), when any. */
  item: PantryItem | null;
  /** For "maybe": the suggested pantry name. */
  suggestion: string | null;
  /** True when the matched item is out but on the shopping list. */
  onList: boolean;
};

function fromItem(item: PantryItem): IngredientMatch {
  if (item.out) return { status: "missing", item, suggestion: null, onList: item.buy };
  const low = item.amount.kind === "level" && item.amount.level === "low";
  return { status: low ? "low" : "have", item, suggestion: null, onList: item.buy };
}

/** Names an item answers to: its own, and each member of a group line. */
function namesOf(item: PantryItem): string[] {
  return item.members ? [item.name, ...item.members] : [item.name];
}

/**
 * How `ingredient` stands against `items` (one kitchen's stock). Order: a
 * confirmed alias, a staple, an exact match, a containment match ("flour" in
 * "all-purpose flour"), then a same-family suggestion that was not rejected.
 */
export function matchIngredient(
  ingredient: string,
  items: readonly PantryItem[],
  rules: KitchenRules = EMPTY_RULES,
): IngredientMatch {
  const wanted = key(ingredient);
  if (!wanted) return { status: "missing", item: null, suggestion: null, onList: false };
  const wantedWords = wanted.split(" ");
  const missing: IngredientMatch = { status: "missing", item: null, suggestion: null, onList: false };

  const findByName = (name: string) => {
    const target = key(name);
    return items.find((item) => namesOf(item).some((candidate) => key(candidate) === target)) ?? null;
  };

  const alias = rules.aliases.find((entry) => key(entry.from) === wanted);
  if (alias) {
    const item = findByName(alias.to);
    return item ? fromItem(item) : missing;
  }

  const exact = findByName(ingredient);
  if (exact && !exact.out) return fromItem(exact);

  if (rules.staples.some((staple) => key(staple) === wanted)) {
    return { status: "staple", item: null, suggestion: null, onList: false };
  }
  if (exact) return fromItem(exact);

  const contained = items
    .filter((item) => !item.out)
    .find((item) =>
      namesOf(item).some((candidate) => {
        const words = key(candidate).split(" ").filter(Boolean);
        if (words.length === 0) return false;
        const theirsInOurs = words.every((word) => wantedWords.includes(word));
        const oursInTheirs = wantedWords.every((word) => words.includes(word));
        return theirsInOurs || oursInTheirs;
      }),
    );
  if (contained) return fromItem(contained);

  const isRejected = (name: string) =>
    rules.rejected.some((entry) => key(entry.from) === wanted && key(entry.to) === key(name));
  const family = familyOf(wantedWords);
  if (family) {
    const suggestion = items
      .filter((item) => !item.out)
      .find((item) => familyOf(key(item.name).split(" ")) === family && !isRejected(item.name));
    if (suggestion) return { status: "maybe", item: suggestion, suggestion: suggestion.name, onList: suggestion.buy };
  }

  return missing;
}
