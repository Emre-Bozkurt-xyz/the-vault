/**
 * A recipe's ingredients against a kitchen (docs/32_KITCHEN_PLAN.md §5.5,
 * §6): per-line coverage for the ingredient card, and recipes ranked for a
 * kitchen for `matchRecipes`. Pure: callers pass parsed stock and rules.
 */
import { findBlocks } from "./blocks";
import { freshnessOf, isUrgent, withUserRules, type ShelfLifeRule } from "./freshness";
import { parseIngredients, type Ingredient, type IngredientGroup } from "./ingredients";
import { coreWords, matchIngredient, type IngredientMatch, type KitchenRules } from "./match";
import type { PantryItem } from "./pantry";

export type CoverageRow = {
  ingredient: Ingredient;
  match: IngredientMatch;
  /** A remark ("Additional cheese for topping as needed"), not an ingredient: shown, never counted or missing. */
  remark: boolean;
};

export type CoverageCounts = {
  /** Lines that count: everything not optional. */
  needed: number;
  /** Needed lines you have (have, low or a staple). */
  covered: number;
  missing: number;
  low: number;
  /** Likely matches waiting for a yes or no. */
  maybe: number;
};

export type Coverage = {
  groups: Array<{ name: string | null; rows: CoverageRow[] }>;
  counts: CoverageCounts;
};

/**
 * A line with no quantity that reads as a sentence (five or more words, three
 * or more of them saying what it is) and is not the name of something the
 * kitchen holds or assumes. A loose match (a word it shares with a stocked
 * item, a same-family suggestion) does not make it an ingredient.
 */
export function isRemark(ingredient: Ingredient, match: IngredientMatch): boolean {
  if (ingredient.quantity || match.status === "staple") return false;
  if (match.status === "missing" && (match.item || match.onList)) return false;
  const words = coreWords(ingredient.name);
  if (ingredient.name.split(/\s+/).length < 5 || words.length < 3) return false;
  const exact = match.item && coreWords(match.item.name).join(" ") === words.join(" ");
  return !exact;
}

export function coverageOf(
  groups: readonly IngredientGroup[],
  items: readonly PantryItem[],
  rules: KitchenRules,
): Coverage {
  const counts: CoverageCounts = { needed: 0, covered: 0, missing: 0, low: 0, maybe: 0 };
  const covered = groups.map((group) => ({
    name: group.name,
    rows: group.items.map((ingredient) => {
      const match = matchIngredient(ingredient.name, items, rules);
      const remark = isRemark(ingredient, match);
      if (!ingredient.optional && !remark) {
        counts.needed += 1;
        if (match.status === "have" || match.status === "low" || match.status === "staple") counts.covered += 1;
        if (match.status === "missing") counts.missing += 1;
        if (match.status === "low") counts.low += 1;
        if (match.status === "maybe") counts.maybe += 1;
      }
      return { ingredient, match, remark };
    }),
  }));
  return { groups: covered, counts };
}

const AMOUNT_WORDS = /^(?:(?:a|an|some|one)\s+)?(?:(?:small|big|large|good|generous)\s+)?(?:pinch(?:es)?|dash(?:es)?|splash(?:es)?|handful|bunch|knob|drizzle|squeeze|glug)\s+(?:of\s+)?/i;

/** What a missing line is called on a chip or the list: the thing, without its amount word ("Pinch of cayenne" is cayenne). */
export function shortName(name: string): string {
  const cut = name.replace(AMOUNT_WORDS, "").trim();
  return cut || name;
}

/** Names to put on the list for the missing lines: the pantry's own name when it has one. */
export function missingNames(coverage: Coverage): string[] {
  const names: string[] = [];
  for (const row of coverage.groups.flatMap((group) => group.rows)) {
    if (row.ingredient.optional || row.remark || row.match.status !== "missing" || row.match.onList) continue;
    const name = row.match.item?.name ?? shortName(row.ingredient.name);
    if (!names.some((existing) => existing.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  return names;
}

export type RecipeSource = { documentId: string; title: string; path: string; markdown: string };

export type Recipe = {
  documentId: string;
  title: string;
  path: string;
  /** Which `:::ingredients` block in the document. */
  index: number;
  attributes: Record<string, string>;
  groups: IngredientGroup[];
};

export function recipesIn(sources: readonly RecipeSource[]): Recipe[] {
  return sources.flatMap((source) =>
    findBlocks(source.markdown, "ingredients")
      .map((block) => ({
        documentId: source.documentId,
        title: source.title,
        path: source.path,
        index: block.index,
        attributes: block.attributes,
        groups: parseIngredients(block.body),
      }))
      .filter((recipe) => recipe.groups.length > 0),
  );
}

export type RankedRecipe = {
  recipe: Recipe;
  coverage: CoverageCounts;
  /** Share of needed lines covered, 0–1. */
  score: number;
  missing: string[];
  maybe: Array<{ ingredient: string; suggestion: string }>;
  /** Pantry items that should be used soon and that this recipe uses. */
  usesSoon: string[];
};

/**
 * Recipes ordered for a kitchen: most covered first, then those that use
 * more of what should be used soon, then fewer missing lines.
 */
export function rankRecipes(
  recipes: readonly Recipe[],
  items: readonly PantryItem[],
  rules: KitchenRules,
  today: string,
  shelfLife?: readonly ShelfLifeRule[],
): RankedRecipe[] {
  const lifeRules = withUserRules(shelfLife);
  const urgent = new Set(
    items.filter((item) => !item.out && isUrgent(freshnessOf(item, today, lifeRules).state)).map((item) => item.raw),
  );

  return recipes
    .map((recipe) => {
      const coverage = coverageOf(recipe.groups, items, rules);
      const rows = coverage.groups.flatMap((group) => group.rows);
      const usesSoon = [
        ...new Set(rows.filter(
            (row) =>
              !row.remark && (row.match.status === "have" || row.match.status === "low") && row.match.item && urgent.has(row.match.item.raw),
          ).map((row) => row.match.item!.name)),
      ];
      const { needed, covered } = coverage.counts;
      return {
        recipe,
        coverage: coverage.counts,
        score: needed === 0 ? 0 : covered / needed,
        missing: missingNames(coverage),
        maybe: rows
          .filter((row) => !row.remark && row.match.status === "maybe" && row.match.suggestion)
          .map((row) => ({ ingredient: row.ingredient.name, suggestion: row.match.suggestion! })),
        usesSoon,
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score || b.usesSoon.length - a.usesSoon.length || a.coverage.missing - b.coverage.missing ||
        a.recipe.title.localeCompare(b.recipe.title),
    );
}
