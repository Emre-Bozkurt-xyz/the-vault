/**
 * The `Food` dashboard (docs/32_KITCHEN_PLAN.md §5.7): one snapshot of every
 * kitchen and recipe, built on the server and shared by the dashboard blocks
 * (`:::kitchens`, `:::use-soon`, `:::shopping`, `:::cookable`, `:::recipes`).
 */
import type { WasteSummary } from "./rules";
import type { Freshness, ShelfLifeRule } from "./freshness";
import { elsewhere, resolveKitchen, stockOf, useSoonOf, type Kitchen } from "./kitchens";
import type { ItemRef } from "./ops";
import { amountWords } from "./pantry";
import { rankRecipes, type Recipe } from "./recipes";
import type { KitchenRules } from "./match";

export type DashboardKitchen = {
  id: string;
  documentId: string;
  name: string;
  canEdit: boolean;
  items: number;
  useSoon: number;
  toBuy: number;
};

export type DashboardUseSoonItem = {
  ref: ItemRef;
  name: string;
  location: string | null;
  freshness: Freshness;
  /** Where Freeze moves it; null when it is already frozen or past saving. */
  freezeTo: string | null;
};

/**
 * One line of a kitchen's shopping list: a stock line marked `:buy`, or a
 * To-buy line (`toBuy`). `got` is its tick; `ref` finds it to tick it.
 */
export type DashboardShoppingItem = {
  ref: ItemRef;
  name: string;
  /** "2 lb", "6"; "" when none. */
  amount: string;
  note: string | null;
  toBuy: boolean;
  got: boolean;
  elsewhere: string[];
};

export type DashboardRecipe = {
  documentId: string;
  title: string;
  /** The folder the recipe sits in, for the gallery's filter. */
  folder: string | null;
  image: string | null;
  time: string | null;
  serves: string | null;
  made: number;
  last: string | null;
  have: number;
  needed: number;
  missing: string[];
  usesSoon: string[];
};

export type Dashboard = {
  today: string;
  /** The kitchen coverage is measured against (the block's, else the current one). */
  kitchen: { id: string; name: string } | null;
  current: string | null;
  kitchens: DashboardKitchen[];
  useSoon: Array<{ kitchenId: string; kitchen: string; canEdit: boolean; items: DashboardUseSoonItem[] }>;
  shopping: Array<{ kitchenId: string; kitchen: string; documentId: string; canEdit: boolean; items: DashboardShoppingItem[] }>;
  /** Every recipe, ranked for `kitchen` (title order when there is none). */
  recipes: DashboardRecipe[];
  /** The waste log's summary; the action adds it, `buildDashboard` does not. */
  waste?: WasteSummary;
};

/** The whole `Food` page (docs/32_KITCHEN_PLAN.md §5.7); each block also stands alone. */
export const NEW_DASHBOARD = [
  ":::kitchens",
  "",
  "## Cook tonight",
  "",
  ":::cookable",
  "",
  "## Use soon",
  "",
  ":::use-soon",
  "",
  "## Shopping",
  "",
  ":::shopping",
  "",
  "## Recipes",
  "",
  ":::recipes",
].join("\n");

const ASSET = /!\[\[asset:([0-9a-f-]{36})(?:\|[^\]]*)?\]\]/i;
const WIKI_URL = /!\[\[(https:\/\/[^\]|\s]+)(?:\|[^\]]*)?\]\]/i;
const MARKDOWN_URL = /!\[[^\]]*\]\((https:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/i;
const FENCED = /^(\s{0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[^\n]*$/gm;

/** The first image a recipe shows: an uploaded asset, else an https image. */
export function firstImageOf(markdown: string): { asset: string } | { url: string } | null {
  const text = markdown.replace(FENCED, "");
  const found = [ASSET, WIKI_URL, MARKDOWN_URL]
    .map((pattern) => ({ pattern, match: pattern.exec(text) }))
    .filter((entry) => entry.match)
    .sort((a, b) => a.match!.index - b.match!.index)[0];
  if (!found) return null;
  return found.pattern === ASSET ? { asset: found.match![1] } : { url: found.match![1] };
}

/** `Food/Recipes/Mains/Mac & Cheese` → `Mains`; a top-level document has none. */
export function folderOf(path: string): string | null {
  const parts = path.split("/").filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : null;
}

/** Where Freeze sends an item: the kitchen's freezer, else a new "Freezer". */
function freezerOf(kitchen: Kitchen, isFreezer: (location: string) => boolean): string {
  return kitchen.pantry.locations.map((location) => location.name).find(isFreezer) ?? "Freezer";
}

export function buildDashboard({
  kitchens: unsorted,
  recipes,
  sources,
  rules,
  shelfLife,
  today,
  current,
  kitchenRef,
  isFreezer,
  imageUrl,
}: {
  kitchens: readonly Kitchen[];
  recipes: readonly Recipe[];
  /** Each recipe document's Markdown, for its first image. */
  sources: ReadonlyMap<string, string>;
  rules: KitchenRules;
  shelfLife: readonly ShelfLifeRule[];
  today: string;
  current: string | null;
  kitchenRef: string | null;
  isFreezer: (location: string | null) => boolean;
  imageUrl: (documentId: string, image: { asset: string } | { url: string }) => string;
}): Dashboard {
  // Documents come newest first; kitchens read best in a stable order.
  const kitchens = [...unsorted].sort((a, b) => a.name.localeCompare(b.name));
  const currentKitchen = resolveKitchen(kitchens, null, current);
  const target = kitchenRef ? resolveKitchen(kitchens, kitchenRef, null) : currentKitchen;

  const summaries = kitchens.map((kitchen) => {
    const stock = stockOf(kitchen, today, shelfLife);
    const urgent = useSoonOf(stock);
    const freezer = freezerOf(kitchen, isFreezer);
    return {
      kitchen,
      summary: {
        id: kitchen.id,
        documentId: kitchen.documentId,
        name: kitchen.name,
        canEdit: kitchen.canEdit,
        items: stock.filter((entry) => !entry.item.out).length,
        useSoon: urgent.length,
        toBuy: kitchen.pantry.items.filter((item) => item.buy && !item.got).length,
      },
      urgent: urgent.map(({ item, freshness }) => ({
        ref: { line: item.line, raw: item.raw },
        name: item.name,
        location: item.location,
        freshness,
        freezeTo: isFreezer(item.location) || freshness.state === "past" ? null : freezer,
      })),
    };
  });

  // A document with several cards (a sauce and a main) is one recipe here:
  // its counts add up, and the first card's attributes speak for it.
  const merged = new Map<string, { recipe: Recipe; covered: number; needed: number; missing: string[]; usesSoon: string[] }>();
  const perCard = target
    ? rankRecipes(recipes, target.pantry.items, rules, today, shelfLife)
    : recipes.map((recipe) => ({ recipe, coverage: { needed: 0, covered: 0 }, missing: [] as string[], usesSoon: [] as string[] }));
  for (const { recipe, coverage, missing, usesSoon } of perCard) {
    const entry = merged.get(recipe.documentId);
    if (!entry) {
      merged.set(recipe.documentId, { recipe, covered: coverage.covered, needed: coverage.needed, missing: [...missing], usesSoon: [...usesSoon] });
      continue;
    }
    if (recipe.index < entry.recipe.index) entry.recipe = recipe;
    entry.covered += coverage.covered;
    entry.needed += coverage.needed;
    entry.missing.push(...missing.filter((name) => !entry.missing.includes(name)));
    entry.usesSoon.push(...usesSoon.filter((name) => !entry.usesSoon.includes(name)));
  }
  const score = (entry: { covered: number; needed: number }) => (entry.needed ? entry.covered / entry.needed : 0);
  const ranked = [...merged.values()].sort(
    (a, b) =>
      score(b) - score(a) ||
      b.usesSoon.length - a.usesSoon.length ||
      a.needed - a.covered - (b.needed - b.covered) ||
      a.recipe.title.localeCompare(b.recipe.title),
  );

  return {
    today,
    kitchen: target ? { id: target.id, name: target.name } : null,
    current: currentKitchen?.id ?? null,
    kitchens: summaries.map((entry) => entry.summary),
    useSoon: summaries
      .filter((entry) => entry.urgent.length > 0)
      .map((entry) => ({ kitchenId: entry.kitchen.id, kitchen: entry.kitchen.name, canEdit: entry.kitchen.canEdit, items: entry.urgent })),
    shopping: kitchens
      .map((kitchen) => ({
        kitchenId: kitchen.id,
        kitchen: kitchen.name,
        documentId: kitchen.documentId,
        canEdit: kitchen.canEdit,
        // Stock lines to buy, then the To buy section: one list (docs/33_KITCHEN_POLISH_PLAN.md §4.6).
        items: kitchen.pantry.items
          .filter((item) => item.buy)
          .map((item) => ({
            ref: { line: item.line, raw: item.raw },
            name: item.name,
            amount: item.toBuy ? amountWords(item.amount) : "",
            note: item.toBuy ? item.note : null,
            toBuy: item.toBuy,
            got: item.got,
            elsewhere: elsewhere(kitchens, kitchen.id, item.name).map((entry) => entry.kitchen.name),
          })),
      }))
      .filter((entry) => entry.items.length > 0),
    recipes: ranked.map(({ recipe, covered, needed, missing, usesSoon }) => {
      const image = firstImageOf(sources.get(recipe.documentId) ?? "");
      const made = Number.parseInt(recipe.attributes.made ?? "", 10);
      return {
        documentId: recipe.documentId,
        title: recipe.title,
        folder: folderOf(recipe.path),
        image: image ? imageUrl(recipe.documentId, image) : null,
        time: recipe.attributes.time?.trim() || null,
        serves: recipe.attributes.serves?.trim() || null,
        made: Number.isFinite(made) && made > 0 ? made : 0,
        last: /^\d{4}-\d{2}-\d{2}$/.test(recipe.attributes.last ?? "") ? recipe.attributes.last : null,
        have: covered,
        needed: needed,
        missing,
        usesSoon,
      };
    }),
  };
}
