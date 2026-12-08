/**
 * The ingredient card (docs/32_KITCHEN_PLAN.md §3.2): the body of an
 * `:::ingredients` container, read leniently because recipes arrive as pasted
 * captions. A line is a quantity, a unit, the ingredient, then notes:
 *
 *   ### For the sauce
 *   - 1 lb (16 oz / 454 g) dry cavatappi
 *   - 2½ tsp garlic powder
 *   - Fresh parsley, to garnish
 */
import { formatAmount, readLeadingQuantity, readLeadingUnit, type Quantity, type UnitSystem } from "./quantity";

export type Ingredient = {
  /** 0-based line in the body. */
  line: number;
  group: string | null;
  /** The whole line as written, list marker removed. */
  text: string;
  quantity: Quantity | null;
  unit: string | null;
  /** What to buy or look for: "dry cavatappi", "garlic powder". */
  name: string;
  /** Everything after the name: parentheticals and ", to garnish". */
  note: string | null;
  optional: boolean;
};

export type IngredientGroup = { name: string | null; items: Ingredient[] };

const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

/** Removes Markdown escapes (`\~`) and emphasis a caption may carry. */
function plain(text: string): string {
  return text.replace(/\\([\\`*_{}[\]()#+\-.!~>])/g, "$1").replace(/(\*\*|__)(.*?)\1/g, "$2").trim();
}

export function parseIngredients(body: string): IngredientGroup[] {
  const groups: IngredientGroup[] = [{ name: null, items: [] }];

  body.split("\n").forEach((text, line) => {
    const heading = HEADING.exec(text);
    if (heading) {
      groups.push({ name: plain(heading[1]).replace(/:$/, ""), items: [] });
      return;
    }
    const item = ITEM.exec(text);
    if (!item) return;
    const parsed = parseIngredientLine(plain(item[1]));
    if (!parsed) return;
    const group = groups[groups.length - 1];
    group.items.push({ ...parsed, line, group: group.name });
  });

  return groups.filter((group) => group.items.length > 0);
}

export function parseIngredientLine(text: string): Omit<Ingredient, "line" | "group"> | null {
  if (!text) return null;
  let rest = text;
  let quantity: Quantity | null = null;
  let unit: string | null = null;
  const notes: string[] = [];

  const leading = readLeadingQuantity(rest);
  if (leading) {
    quantity = leading.quantity;
    rest = leading.rest;
    const leadingUnit = readLeadingUnit(rest);
    if (leadingUnit) {
      unit = leadingUnit.unit;
      rest = leadingUnit.rest;
    }
  }

  // "1 lb (16 oz / 454 g) dry cavatappi": the parenthetical right after the
  // amount restates it; keep it as a note.
  while (rest.startsWith("(")) {
    const close = rest.indexOf(")");
    if (close === -1) break;
    notes.push(rest.slice(0, close + 1));
    rest = rest.slice(close + 1).trimStart();
  }
  rest = rest.replace(/^of\s+/i, "");

  const cut = rest.search(/\s*(?:,|\(|;|\s[-–—]\s)/);
  let name = cut === -1 ? rest : rest.slice(0, cut);
  if (cut !== -1) notes.push(rest.slice(cut).replace(/^\s*[,;]\s*/, "").trim());
  name = name.trim();
  if (!name) return null;

  const note = notes.filter(Boolean).join(" ").trim() || null;
  const optional = /\boptional\b|\bto (?:garnish|serve)\b|\bfor (?:garnish|serving)\b|\bif desired\b/i.test(text);
  return { text, quantity, unit, name, note, optional };
}

/** The quantity scaled by `factor`, formatted in `system`; "" without one. */
export function formatIngredientAmount(
  ingredient: Pick<Ingredient, "quantity" | "unit">,
  factor: number,
  system: UnitSystem,
): string {
  const { quantity, unit } = ingredient;
  if (!quantity) return "";
  const min = formatAmount(quantity.min * factor, unit, system);
  if (quantity.max === quantity.min) return min;
  const max = formatAmount(quantity.max * factor, unit, system);
  // "2–3 tbsp", not "2 tbsp–3 tbsp", when the units agree.
  const unitPart = max.replace(/^[\d.,¼½¾⅓⅔⅛]+\s*/, "");
  const minNumber = min.replace(/\s.*$/, "");
  return unitPart && min.endsWith(unitPart) ? `${minNumber}–${max}` : `${min}–${max}`;
}
