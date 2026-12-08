/**
 * Kitchens across documents (docs/32_KITCHEN_PLAN.md §2): any `:::pantry`
 * block the user can open is a kitchen, named by its `name` attribute or its
 * document's title. Nothing here knows how many kitchens there are or what
 * they are called.
 */
import { findBlocks } from "./blocks";
import { freshnessOf, isUrgent, urgencyRank, withUserRules, type Freshness, type ShelfLifeRule } from "./freshness";
import { normalizeName, parsePantry, type Pantry, type PantryItem } from "./pantry";

export type KitchenSource = {
  documentId: string;
  title: string;
  path: string;
  markdown: string;
  canEdit: boolean;
};

export type Kitchen = {
  /** `documentId` for the first block in a document, `documentId#n` after. */
  id: string;
  documentId: string;
  /** Which `:::pantry` block in the document. */
  index: number;
  name: string;
  path: string;
  canEdit: boolean;
  pantry: Pantry;
};

export function kitchenId(documentId: string, index: number): string {
  return index === 0 ? documentId : `${documentId}#${index}`;
}

export function kitchensIn(sources: readonly KitchenSource[]): Kitchen[] {
  return sources.flatMap((source) => {
    const blocks = findBlocks(source.markdown, "pantry");
    return blocks.map((block) => ({
      id: kitchenId(source.documentId, block.index),
      documentId: source.documentId,
      index: block.index,
      name: block.attributes.name?.trim() || (blocks.length > 1 ? `${source.title} ${block.index + 1}` : source.title),
      path: source.path,
      canEdit: source.canEdit,
      pantry: parsePantry(block.body),
    }));
  });
}

/**
 * The kitchen `ref` names: an id, a document id, or a name (case and
 * punctuation ignored, so "dans" finds "Dans'"). Falls back to `current`.
 */
export function resolveKitchen(
  kitchens: readonly Kitchen[],
  ref: string | null | undefined,
  current: string | null | undefined,
): Kitchen | null {
  const find = (value: string) => {
    const key = normalizeName(value);
    return (
      kitchens.find((kitchen) => kitchen.id === value || kitchen.documentId === value) ??
      kitchens.find((kitchen) => normalizeName(kitchen.name) === key) ??
      kitchens.find((kitchen) => normalizeName(kitchen.name).startsWith(key) && key.length >= 2) ??
      null
    );
  };
  if (ref) return find(ref);
  if (current) return find(current) ?? (kitchens.length === 1 ? kitchens[0] : null);
  return kitchens.length === 1 ? kitchens[0] : null;
}

export type StockEntry = {
  item: PantryItem;
  freshness: Freshness;
};

/** `shelfLife`: the user's overrides from the rules note; the built-in rules follow them. */
export function stockOf(kitchen: Kitchen, today: string, shelfLife?: readonly ShelfLifeRule[]): StockEntry[] {
  const rules = withUserRules(shelfLife);
  return kitchen.pantry.items.map((item) => ({ item, freshness: freshnessOf(item, today, rules) }));
}

export function useSoonOf(entries: readonly StockEntry[]): StockEntry[] {
  return entries
    .filter((entry) => !entry.item.out && isUrgent(entry.freshness.state))
    .sort((a, b) => urgencyRank(a.freshness) - urgencyRank(b.freshness));
}

/** Other kitchens that hold an item with this name (for "2 at …" hints). */
export function elsewhere(
  kitchens: readonly Kitchen[],
  exceptId: string,
  name: string,
): Array<{ kitchen: Kitchen; item: PantryItem }> {
  const key = normalizeName(name);
  return kitchens
    .filter((kitchen) => kitchen.id !== exceptId)
    .flatMap((kitchen) =>
      kitchen.pantry.items
        .filter((item) => !item.out && (normalizeName(item.name) === key || item.members?.some((member) => normalizeName(member) === key)))
        .map((item) => ({ kitchen, item })),
    );
}
