/**
 * "I made this" (docs/32_KITCHEN_PLAN.md §5.6): what cooking a recipe takes
 * from a kitchen. Each matched ingredient gets a few choices (keep it, less,
 * used up) and a suggested one; nothing is written until the user (or an
 * agent with `apply`) says so. Cautious by design: only exact arithmetic is
 * preselected; levels, spoonfuls, packs and unconvertible units stay on Keep,
 * and a level is never preselected as used up.
 */
import { dayWords } from "../ui/words";

import type { Ingredient } from "./ingredients";
import { refOf, type ItemRef } from "./ops";
import { PANTRY_LEVELS, type PantryAmount, type PantryItem } from "./pantry";
import { convert, formatNumber, pluralUnit, unitInfo } from "./quantity";
import type { Coverage } from "./recipes";

export type CookChoice = "keep" | "less" | "out";

export type CookLine = {
  ingredient: Ingredient;
  item: PantryItem;
  ref: ItemRef;
  /** The amount now, as the pantry shows it: "4", "900 g", "half", "". */
  now: string;
  /** What "less" leaves, when there is a "less": an amount the pantry reads. */
  less: { amount: PantryAmount; label: string } | null;
  suggested: CookChoice;
};

/** Units too small to dent a jar or a bag: a spoonful of flour is not "less flour". */
const SMALL_UNITS = new Set(["tsp", "tbsp", "pinch", "sprig", "slice", "handful"]);

export function amountLabel(amount: PantryAmount): string {
  switch (amount.kind) {
    case "count":
      return amount.size ? `${formatNumber(amount.count)} × ${formatNumber(amount.size.value)} ${amount.size.unit}` : formatNumber(amount.count);
    case "measure":
      return `${formatNumber(amount.value)} ${pluralUnit(amount.unit, amount.value)}`;
    case "level":
      return amount.level;
    case "none":
      return "";
  }
}

/** The amount of `ingredient` scaled by `factor`, in `unit`, or null when it cannot be said. */
function needIn(ingredient: Ingredient, factor: number, unit: string | null): number | null {
  if (!ingredient.quantity) return null;
  const amount = ingredient.quantity.max * factor;
  if (unit === null) {
    // A plain count: "4 chicken thighs" against "4x Chicken thighs".
    const info = ingredient.unit ? unitInfo(ingredient.unit) : null;
    return !ingredient.unit || info?.dimension === "count" ? amount : null;
  }
  return ingredient.unit ? convert(amount, ingredient.unit, unit) : null;
}

/** What is left after using `ingredient` from `item`: an amount, "out", or null (cannot tell). */
function after(item: PantryItem, ingredient: Ingredient, factor: number): PantryAmount | "out" | null {
  const { amount } = item;
  switch (amount.kind) {
    case "count": {
      let used: number | null;
      if (amount.size && ingredient.unit && unitInfo(ingredient.unit)?.dimension !== "count") {
        // "200 g tuna" from "4x80g cans": whole cans, rounded up.
        const need = needIn(ingredient, factor, amount.size.unit);
        used = need === null ? null : Math.ceil(need / amount.size.value - 0.05);
      } else {
        const need = needIn(ingredient, factor, null);
        used = need === null ? null : Math.max(1, Math.round(need));
      }
      if (used === null) return null;
      const left = amount.count - used;
      return left <= 0 ? "out" : { ...amount, count: left };
    }
    case "measure": {
      const need = needIn(ingredient, factor, amount.unit);
      if (need === null) return null;
      const left = Math.round((amount.value - need) * 100) / 100;
      return left <= 0 ? "out" : { ...amount, value: left };
    }
    case "level": {
      const index = PANTRY_LEVELS.indexOf(amount.level) + 1;
      return index >= PANTRY_LEVELS.length ? "out" : { kind: "level", level: PANTRY_LEVELS[index] };
    }
    case "none":
      return null;
  }
}

function isSmall(ingredient: Ingredient): boolean {
  return !ingredient.quantity || (ingredient.unit !== null && SMALL_UNITS.has(ingredient.unit));
}

/**
 * Whether the subtraction is exact enough to preselect: a whole count taken
 * from a count, or an amount in units that convert. A level, a sized pack
 * ("4x80g"), a fraction of a thing and a spoonful are guesses, so the default
 * stays Keep (docs/33_KITCHEN_POLISH_PLAN.md §4.7).
 */
function isCertain(item: PantryItem, ingredient: Ingredient, factor: number): boolean {
  if (isSmall(ingredient)) return false;
  const { amount } = item;
  if (amount.kind === "measure") {
    const need = needIn(ingredient, factor, amount.unit);
    // A counting word ("2 cans", "1.5 heads") is certain only in whole ones.
    return need !== null && (unitInfo(amount.unit)?.base !== undefined || Math.abs(need - Math.round(need)) < 0.01);
  }
  if (amount.kind === "count" && !amount.size) {
    const need = needIn(ingredient, factor, null);
    return need !== null && Math.abs(need - Math.round(need)) < 0.01;
  }
  return false;
}

/** The lines "I made this" offers for a recipe's coverage, scaled by `factor`. */
export function cookPlan(coverage: Coverage, factor: number): CookLine[] {
  const lines: CookLine[] = [];
  const seen = new Set<string>();

  for (const { ingredient, match, remark } of coverage.groups.flatMap((group) => group.rows)) {
    if (remark || (match.status !== "have" && match.status !== "low") || !match.item) continue;
    const item = match.item;
    // A group line ("Spices: …, Garlic powder") has no amount to take from, and
    // "Used up" would mark every member out.
    if (item.members) continue;
    // Two lines of one item ("butter" for the sauce and for the dish) adjust it once.
    if (seen.has(item.raw)) continue;
    seen.add(item.raw);

    const next = after(item, ingredient, factor);
    let less: CookLine["less"] = null;
    let suggested: CookChoice;

    const certain = isCertain(item, ingredient, factor);
    if (next === "out") {
      suggested = certain ? "out" : "keep";
    } else if (next === null) {
      // The units do not convert ("3 tbsp" of a "1 kg" bag), or the line has no amount.
      if (item.amount.kind === "level") {
        const index = PANTRY_LEVELS.indexOf(item.amount.level) + 1;
        less = index < PANTRY_LEVELS.length ? { amount: { kind: "level", level: PANTRY_LEVELS[index] }, label: PANTRY_LEVELS[index] } : null;
      }
      suggested = "keep";
    } else {
      less = { amount: next, label: amountLabel(next) };
      suggested = certain ? "less" : "keep";
    }

    lines.push({ ingredient, item, ref: refOf(item), now: amountLabel(item.amount), less, suggested });
  }

  return lines;
}

/** A leftover line's name: "Leftover mac and cheese", which the shelf-life rules know. */
export function leftoverName(title: string): string {
  const clean = title.trim();
  return `Leftover ${clean.charAt(0).toLowerCase()}${clean.slice(1)}`;
}

/**
 * The cook log as words: "Made twice · last today", "Made 3 times · last
 * 21 Nov" (Kitchen's date words, docs/33_KITCHEN_POLISH_PLAN.md §4.1); null
 * before the first cook.
 */
export function madeSummary(made: number, last: string | null | undefined, today: string): string | null {
  if (!(made > 0)) return null;
  const times = made === 1 ? "once" : made === 2 ? "twice" : `${made} times`;
  if (!last) return `Made ${times}`;
  return `Made ${times} · last ${dayWords(last, today)}`;
}
