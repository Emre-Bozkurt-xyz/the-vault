import { describe, expect, it } from "vitest";

import { expiryEvents } from "./agenda";
import { kitchensIn } from "./kitchens";

const doc = (documentId: string, title: string, body: string) => ({
  documentId,
  title,
  path: `Food/Pantry/${title}`,
  markdown: `:::pantry\n${body}\n:::`,
  canEdit: true,
});

describe("expiryEvents", () => {
  it("puts use-by days in the window on the agenda, and past ones on its first day", () => {
    const kitchens = kitchensIn([
      doc(
        "11111111-1111-4111-8111-111111111111",
        "Ems",
        [
          "### Fridge",
          "- Milk :exp[2026-12-12]",
          "- Yogurt :exp[2026-12-07]",
          "- Spinach :bought[2026-12-01]",
          "- Butter :bought[2026-12-08]",
          "- Cream :exp[2026-12-10] :out",
          "### Shelf",
          "- Rice",
        ].join("\n"),
      ),
    ]);
    const events = expiryEvents(kitchens, "2026-12-09", "2026-12-16");
    expect(events.map((event) => [event.day, event.text])).toEqual([
      ["2026-12-12", "Milk expires"],
      ["2026-12-09", "Yogurt is past its date"],
      ["2026-12-09", "Check the Spinach"],
    ]);
    expect(events[0]).toMatchObject({ documentId: "11111111-1111-4111-8111-111111111111", documentTitle: "Ems", time: null });
  });
});
