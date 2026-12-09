/**
 * Expiries on the agenda (docs/32_KITCHEN_PLAN.md §7 item 5): every item in
 * stock whose use-by day falls in the agenda's window, and anything already
 * past it on the first day, where the agenda keeps overdue things too.
 */
import type { ShelfLifeRule } from "./freshness";
import { stockOf, type Kitchen } from "./kitchens";

export type ExpiryEvent = {
  id: string;
  documentId: string;
  documentTitle: string;
  day: string;
  time: null;
  text: string;
};

export function expiryEvents(
  kitchens: readonly Kitchen[],
  from: string,
  to: string,
  shelfLife?: readonly ShelfLifeRule[],
): ExpiryEvent[] {
  return kitchens.flatMap((kitchen) =>
    stockOf(kitchen, from, shelfLife).flatMap(({ item, freshness }): ExpiryEvent[] => {
      if (item.out || !freshness.useBy || freshness.useBy > to) return [];
      const past = freshness.useBy < from;
      const text = past
        ? freshness.estimated
          ? `Check the ${item.name}`
          : `${item.name} is past its date`
        : freshness.estimated
          ? `Use the ${item.name}`
          : `${item.name} expires`;
      return [
        {
          id: `kitchen:${kitchen.id}:${item.line}`,
          documentId: kitchen.documentId,
          documentTitle: kitchen.name,
          day: past ? from : freshness.useBy,
          time: null,
          // The agenda names the document (the kitchen) beside it.
          text,
        },
      ];
    }),
  );
}
