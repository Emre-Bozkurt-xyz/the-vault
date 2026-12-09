/**
 * "What can I make with X?" (docs/32_KITCHEN_PLAN.md §6): the material for an
 * agent to invent a dish around one ingredient. Where X is, in every kitchen
 * and how fresh; everything else the chosen kitchen holds; the staples; and
 * the saved recipes that use X, with what each would still need. The agent
 * comes up with the dish; a saved recipe is offered only when it fits.
 *
 * Finding X is loose on purpose: "fish fillets" is the "Tilapia fillet" in
 * the freezer (a shared word, or the same kind of thing).
 */
import { freshnessLabel, freshnessOf, isUrgent, storageOf, withUserRules, type ShelfLifeRule } from "./freshness";
import { resolveKitchen, type Kitchen } from "./kitchens";
import { coreWords, familyOf, headOf, matchIngredient, type KitchenRules } from "./match";
import type { PantryAmount, PantryItem } from "./pantry";
import { rankRecipes, type Recipe } from "./recipes";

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

export type Ideas = {
  ingredient: string;
  /** Every kitchen that has it, with the matching items. */
  found: Array<{ kitchen: string; items: IdeaItem[] }>;
  /** The kitchen the rest is about: the one asked for, else the current one if it has X, else the one that has the most of it. */
  kitchen: string | null;
  /** Everything else in stock there, by location, as a person would say it. */
  stock: Record<string, string[]>;
  staples: string[];
  /** Saved recipes that use the ingredient, best covered first. */
  recipes: Array<{ documentId: string; title: string; path: string; have: number; needed: number; missing: string[] }>;
};

function amountText(amount: PantryAmount): string | null {
  switch (amount.kind) {
    case "count":
      return amount.size ? `${amount.count} × ${amount.size.value} ${amount.size.unit}` : String(amount.count);
    case "measure":
      return `${amount.value} ${amount.unit}`;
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

  const holding = input.kitchens.map((kitchen) => {
    const scored = kitchen.pantry.items
      .filter((item) => !item.out)
      .map((item) => ({ item, score: answersTo(item, input.ingredient) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score);
    return { kitchen, items: scored.map((entry) => entry.item), best: scored[0]?.score ?? 0 };
  });
  const found = holding.filter((entry) => entry.items.length > 0);

  // The kitchen asked for; else the one with the closest match (the current
  // one on a tie, then the one with more of it); else the current one.
  const asked = input.kitchenRef ? resolveKitchen(input.kitchens, input.kitchenRef, null) : null;
  const current = resolveKitchen(input.kitchens, null, input.current);
  const best = [...found].sort(
    (a, b) =>
      b.best - a.best ||
      Number(b.kitchen.id === current?.id) - Number(a.kitchen.id === current?.id) ||
      b.items.length - a.items.length,
  )[0];
  const chosen: Kitchen | null = asked ?? best?.kitchen ?? current;

  const stock: Record<string, string[]> = {};
  for (const item of chosen?.pantry.items ?? []) {
    if (item.out) continue;
    const entry = describe(item);
    const text = [entry.amount && entry.amount !== "full" ? entry.amount : null, entry.name, entry.label ? `(${entry.label})` : null]
      .filter(Boolean)
      .join(" ");
    (stock[item.location ?? "Other"] ??= []).push(text);
  }

  // Recipes with an ingredient line that is X (or what X was found as).
  const focus = chosen ? holding.find((entry) => entry.kitchen.id === chosen.id)?.items ?? [] : [];
  const noStaples: KitchenRules = { ...input.rules, staples: [] };
  const usesIt = (recipe: Recipe) =>
    recipe.groups.some((group) =>
      group.items.some((line) => {
        const status = matchIngredient(line.name, focus, noStaples).status;
        if (status === "have" || status === "low") return true;
        const words = new Set(coreWords(line.name));
        return coreWords(input.ingredient).some((word) => words.has(word));
      }),
    );
  const ranked = rankRecipes(input.recipes.filter(usesIt), chosen?.pantry.items ?? [], input.rules, input.today, input.shelfLife);

  return {
    ingredient: input.ingredient,
    found: found.map((entry) => ({ kitchen: entry.kitchen.name, items: entry.items.map(describe) })),
    kitchen: chosen?.name ?? null,
    stock,
    staples: [...input.rules.staples],
    recipes: ranked.map((entry) => ({
      documentId: entry.recipe.documentId,
      title: entry.recipe.title,
      path: entry.recipe.path,
      have: entry.coverage.covered,
      needed: entry.coverage.needed,
      missing: entry.missing,
    })),
  };
}
