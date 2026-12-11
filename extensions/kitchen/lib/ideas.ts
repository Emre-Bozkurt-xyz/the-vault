/**
 * "What can I make with X?" (docs/32_KITCHEN_PLAN.md §6): the material for an
 * agent to invent a dish around one ingredient. Where X is, in every kitchen
 * and how fresh; everything else the chosen kitchen holds; the staples; and
 * the saved recipes that use X, with what each would still need. The agent
 * comes up with the dish (and, from what the user said, which kitchen they
 * are in); a saved recipe is offered only when it fits.
 *
 * Finding X is loose on purpose: "fish fillets" is the "Tilapia fillet" in
 * the freezer (a shared word, or the same kind of thing).
 */
import { freshnessLabel, freshnessOf, isUrgent, storageOf, withUserRules, type ShelfLifeRule } from "./freshness";
import { resolveKitchen, type Kitchen } from "./kitchens";
import { coreWords, familyOf, headOf, matchIngredient, type KitchenRules } from "./match";
import type { PantryAmount, PantryItem } from "./pantry";
import { isRemark, rankRecipes, type Recipe } from "./recipes";
import { pluralUnit } from "./quantity";

export type IdeaItem = {
  name: string;
  location: string | null;
  amount: string | null;
  /** fresh, soon, today, check, past or none. */
  state: string;
  /** "2d left", "past date", "check it"; null while fresh. */
  label: string | null;
  frozen: boolean;
};

export type IdeaRecipe = { documentId: string; title: string; path: string; have: number; needed: number; missing: string[] };

export type IdeaKitchen = {
  name: string;
  /** The user's current kitchen setting; it may be stale, so what they say wins. */
  current: boolean;
  /** Items here that answer to the ingredient, closest first (none when it is not here). */
  matches: IdeaItem[];
  /** Everything in stock, by location, as a person would say it. */
  stock: Record<string, string[]>;
  /** Saved recipes that use the ingredient, ranked for this kitchen. */
  recipes: IdeaRecipe[];
};

export type Ideas = {
  ingredient: string;
  /**
   * The kitchen asked for; else every kitchen that has the ingredient; else
   * every kitchen. Choosing between them is the agent's call, from what the
   * user said about where they are.
   */
  kitchens: IdeaKitchen[];
  staples: string[];
};

function amountText(amount: PantryAmount): string | null {
  switch (amount.kind) {
    case "count":
      return amount.size ? `${amount.count} × ${amount.size.value} ${amount.size.unit}` : String(amount.count);
    case "measure":
      return `${amount.value} ${pluralUnit(amount.unit, amount.value)}`;
    case "level":
      return amount.level;
    case "none":
      return null;
  }
}

/**
 * How well `item` answers to `ingredient`: 2 for a shared word ("fillets" and
 * "Tilapia fillet"), 1 for the same kind of thing (fish), 0 for neither.
 */
export function answersTo(item: PantryItem, ingredient: string): number {
  const wanted = new Set(coreWords(ingredient));
  const family = familyOf(headOf(ingredient)) ?? familyOf([...wanted]);
  const names = item.members ? [item.name, ...item.members] : [item.name];
  return Math.max(
    ...names.map((name) => {
      const words = coreWords(name.replace(/\([^)]*\)/g, " "));
      if (words.some((word) => wanted.has(word))) return 2;
      return family !== null && familyOf(headOf(name)) === family ? 1 : 0;
    }),
  );
}

export function ideasFor(input: {
  ingredient: string;
  kitchens: readonly Kitchen[];
  recipes: readonly Recipe[];
  rules: KitchenRules;
  shelfLife?: readonly ShelfLifeRule[];
  today: string;
  kitchenRef: string | null;
  current: string | null;
}): Ideas {
  const life = withUserRules(input.shelfLife);
  const describe = (item: PantryItem): IdeaItem => {
    const freshness = freshnessOf(item, input.today, life);
    return {
      name: item.members ? `${item.name}: ${item.members.join(", ")}` : item.name,
      location: item.location,
      amount: amountText(item.amount),
      state: freshness.state,
      label: isUrgent(freshness.state) || freshness.state === "check" ? freshnessLabel(freshness) : null,
      frozen: storageOf(item.location) === "freezer",
    };
  };
  const line = (item: PantryItem): string => {
    const entry = describe(item);
    const level = item.amount.kind === "level";
    const notes = [level && item.amount.kind === "level" && item.amount.level !== "full" ? item.amount.level : null, entry.label].filter(Boolean);
    return [level ? null : entry.amount, entry.name, notes.length ? `(${notes.join(", ")})` : null].filter(Boolean).join(" ");
  };

  const current = resolveKitchen(input.kitchens, null, input.current);
  const noStaples: KitchenRules = { ...input.rules, staples: [] };
  const words = coreWords(input.ingredient);

  const all = input.kitchens.map((kitchen) => {
    const matches = kitchen.pantry.items
      .filter((item) => !item.out)
      .map((item) => ({ item, score: answersTo(item, input.ingredient) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);
    return { kitchen, matches };
  });

  const asked = input.kitchenRef ? resolveKitchen(input.kitchens, input.kitchenRef, null) : null;
  const holding = all.filter((entry) => entry.matches.length > 0);
  const chosen = asked ? all.filter((entry) => entry.kitchen.id === asked.id) : holding.length ? holding : all;

  return {
    ingredient: input.ingredient,
    staples: [...input.rules.staples],
    kitchens: chosen.map(({ kitchen, matches }) => {
      // Recipes with an ingredient line that is X, or what X was found as here.
      const usesIt = (recipe: Recipe) =>
        recipe.groups.some((group) =>
          group.items.some((ingredient) => {
            // A remark ("more cheese for topping, as needed") is not an ingredient.
            if (isRemark(ingredient, matchIngredient(ingredient.name, kitchen.pantry.items, input.rules))) return false;
            const status = matchIngredient(ingredient.name, matches, noStaples).status;
            if (status === "have" || status === "low") return true;
            const own = new Set(coreWords(ingredient.name));
            return words.some((word) => own.has(word));
          }),
        );
      const stock: Record<string, string[]> = {};
      for (const item of kitchen.pantry.items) {
        if (!item.out) (stock[item.location ?? "Other"] ??= []).push(line(item));
      }
      return {
        name: kitchen.name,
        current: kitchen.id === current?.id,
        matches: matches.map(describe),
        stock,
        recipes: rankRecipes(input.recipes.filter(usesIt), kitchen.pantry.items, input.rules, input.today, input.shelfLife).map(
          (entry) => ({
            documentId: entry.recipe.documentId,
            title: entry.recipe.title,
            path: entry.recipe.path,
            have: entry.coverage.covered,
            needed: entry.coverage.needed,
            missing: entry.missing,
          }),
        ),
      };
    }),
  };
}
