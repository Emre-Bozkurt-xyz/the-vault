/**
 * Types and small helpers the pantry widget's pieces share
 * (`docs/33_KITCHEN_POLISH_PLAN.md` §4.2: one file per piece).
 */
import type { Freshness, ShelfLifeRule } from "../lib/freshness";
import { amountWords, type PantryItem, type PantryLevel } from "../lib/pantry";
import { dayWords, plural } from "../ui/words";

export type OtherKitchen = { id: string; name: string; canEdit: boolean; items: string[] };

/** What `vault.kitchen.widgetContext` returns for one pantry. */
export type WidgetContext = {
  /**
   * This pantry as a kitchen; `canEdit` is the server's word, for Read mode;
   * `title` is its document's, so a name that only repeats it is not shown.
   */
  self: { id: string; name: string; canEdit: boolean; title?: string | null } | null;
  current: string | null;
  kitchens: OtherKitchen[];
  /** The user's shelf-life overrides from the rules note. */
  shelfLife?: ShelfLifeRule[];
};

/** One row: the batches of one thing in one place, oldest first. */
export type PantryRowModel = {
  key: string;
  batches: PantryItem[];
  /** The batch an action applies to: the oldest. */
  first: PantryItem;
  freshness: Freshness;
  /** Whether its dates matter (`goesOff`): only then a ring and a dated line. */
  goesOff: boolean;
};

export const LEVEL_LABEL: Record<PantryLevel, string> = { full: "Full", half: "Half", low: "Low" };

/** The row's date line: "opened 3 days ago · best before 21 Nov · 2 batches". */
export function dateLine(item: PantryItem, today: string, batches: number): string {
  const parts: string[] = [];
  const { dates } = item;
  if (dates.thawed) parts.push(`thawed ${dayWords(dates.thawed, today)}`);
  else if (dates.frozen) parts.push(`frozen ${dayWords(dates.frozen, today)}`);
  else if (dates.opened) parts.push(`opened ${dayWords(dates.opened, today)}`);
  else if (dates.bought) parts.push(`bought ${dayWords(dates.bought, today)}`);
  if (dates.exp && !dates.opened) parts.push(`best before ${dayWords(dates.exp, today)}`);
  if (batches > 1) parts.push(plural(batches, "batch", "batches"));
  return parts.join(" · ");
}

/** The total of a row's batches when they are all counts, else null. */
export function totalCount(batches: PantryItem[]): number | null {
  if (!batches.every((batch) => batch.amount.kind === "count")) return null;
  const total = batches.reduce((sum, batch) => sum + (batch.amount.kind === "count" ? batch.amount.count : 0), 0);
  return Math.round(total * 1000) / 1000;
}

/** An amount as it reads on a row: "12", "6 × 330 ml", "2 L", "Low". */
export const amountText = amountWords;

/** "garlic" → "Garlic": names read the same however they were typed. */
export function displayName(name: string): string {
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

/** Whether an item has any date at all. */
export function isDated(item: PantryItem): boolean {
  return Object.keys(item.dates).length > 0;
}
