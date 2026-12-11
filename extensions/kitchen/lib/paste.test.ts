import { describe, expect, it } from "vitest";

import { cleanLine, matchLocation, parsePastedList, wrapAsPantry } from "./paste";
import { parsePantry } from "./pantry";

const today = "2026-12-09";

// The user's own kitchen list before Kitchen existed (Food/Pantry/Dans, 2026-12-09).
const DANS = `[[doc:3728d90a-8b8d-4b52-b39f-185b2d7cdef6|Back to Food]]

### Fridge
- Eggs
- 2L Milk
- 8x Jumbo chicken sausages
- Chicken slices (close to expiry)
- Pasta sauce (4 cheese tomato, almost out)
- 2x Lemons

### Freezer
- 7x100g Tilapia fillet

### Pantry
- Spices: Salt, BP, Cayenne powder, Garlic powder
- Short grain rice (going low on this)
- 1.5 heads garlic
- `;

describe("cleanLine", () => {
  it("reads headings, labels, markers and remarks", () => {
    expect(cleanLine("### Fridge")).toEqual({ kind: "heading", name: "Fridge" });
    expect(cleanLine("Freezer:")).toEqual({ kind: "heading", name: "Freezer" });
    expect(cleanLine("• 2 lemons")).toEqual({ kind: "item", text: "2 lemons", low: false, note: null });
    expect(cleanLine("- Short grain rice (finishing)")).toEqual({ kind: "item", text: "Short grain rice", low: true, note: null });
    expect(cleanLine("- Pasta sauce (4 cheese tomato, almost out)")).toEqual({
      kind: "item",
      text: "Pasta sauce (4 cheese tomato)",
      low: true,
      note: null,
    });
    expect(cleanLine("- Chicken slices (close to expiry)")).toEqual({
      kind: "item",
      text: "Chicken slices",
      low: false,
      note: "close to expiry",
    });
    expect(cleanLine("[[doc:abc|Back to Food]]")).toBeNull();
    expect(cleanLine("- ")).toBeNull();
  });

  it("drops a receipt's prices and totals", () => {
    expect(cleanLine("MILK 2% 2L   5.49", { receipt: true })).toEqual({ kind: "item", text: "Milk 2% 2l", low: false, note: null });
    expect(cleanLine("SUBTOTAL 23.10", { receipt: true })).toBeNull();
    expect(cleanLine("VISA ****1234", { receipt: true })).toBeNull();
  });
});

describe("matchLocation", () => {
  it("maps a heading to the kitchen's own place", () => {
    expect(matchLocation("fridge", ["Fridge", "Freezer", "Shelf"])).toBe("Fridge");
    expect(matchLocation("Refrigerator", ["Fridge", "Freezer", "Shelf"])).toBe("Fridge");
    expect(matchLocation("Pantry", ["Fridge", "Freezer", "Shelf"])).toBe("Shelf");
    expect(matchLocation("Pantry", ["Fridge", "Shelf", "Spice rack"])).toBe("Pantry");
  });
});

describe("parsePastedList", () => {
  const kitchen = { locations: ["Fridge", "Freezer", "Shelf"], items: parsePantry("### Fridge\n- Eggs :bought[2026-12-01]").items };

  it("reads a whole kitchen list into rows", () => {
    const rows = parsePastedList(DANS, today, kitchen, { dated: false });
    expect(rows.map((row) => [row.draft.name, row.location])).toEqual([
      ["Eggs", "Fridge"],
      ["Milk", "Fridge"],
      ["Jumbo chicken sausages", "Fridge"],
      ["Chicken slices", "Fridge"],
      ["Pasta sauce (4 cheese tomato)", "Fridge"],
      ["Lemons", "Fridge"],
      ["Tilapia fillet", "Freezer"],
      ["Spices", "Shelf"],
      ["Short grain rice", "Shelf"],
      ["Garlic", "Shelf"],
    ]);
    expect(rows[0].existing?.name).toBe("Eggs");
    expect(rows[1].draft.amount).toEqual({ kind: "measure", value: 2, unit: "L" });
    expect(rows[1].draft.dates).toEqual({});
    expect(rows[3].draft.note).toBe("close to expiry");
    expect(rows[4].draft.amount).toEqual({ kind: "level", level: "low" });
    expect(rows[6].draft.amount).toEqual({ kind: "count", count: 7, size: { value: 100, unit: "g" } });
    expect(rows[7].draft.members).toEqual(["Salt", "BP", "Cayenne powder", "Garlic powder"]);
    // A counting word is an amount, not part of the name (docs/33_KITCHEN_POLISH_PLAN.md §4.9).
    expect(rows[9].draft.amount).toEqual({ kind: "measure", value: 1.5, unit: "head" });
  });

  it("dates rows today when asked, and keeps typed dates", () => {
    const rows = parsePastedList("milk exp dec 20\nspinach bought yesterday\nfrozen peas", today, kitchen);
    expect(rows[0].draft.dates).toEqual({ exp: "2026-12-20", bought: today });
    expect(rows[1].draft.dates).toEqual({ bought: "2026-12-08" });
    expect(rows[2].location).toBe("Freezer");
    expect(rows[2].draft.dates).toEqual({ bought: today, frozen: today });
  });

  it("reads a receipt", () => {
    const rows = parsePastedList("FRESHCO #221\nBANANAS 1.29\nGREEK YOGURT 750G 5.99\nSUBTOTAL 7.28\nHST 0.00\nTOTAL 7.28", today, kitchen);
    expect(rows.map((row) => row.draft.name)).toEqual(["Freshco #221", "Bananas", "Greek yogurt 750g"]);
  });
});

describe("wrapAsPantry", () => {
  it("turns a kitchen list into a pantry that keeps its wording", () => {
    const block = wrapAsPantry(DANS);
    expect(block).toBe(`:::pantry
### Fridge
- Eggs
- 2L Milk
- 8x Jumbo chicken sausages
- Chicken slices — close to expiry
- Pasta sauce (4 cheese tomato) :level[low]
- 2x Lemons

### Freezer
- 7x100g Tilapia fillet

### Pantry
- Spices: Salt, BP, Cayenne powder, Garlic powder
- Short grain rice :level[low]
- 1.5 heads garlic
:::`);
    const pantry = parsePantry(block.split("\n").slice(1, -1).join("\n"));
    expect(pantry.locations.map((location) => location.name)).toEqual(["Fridge", "Freezer", "Pantry"]);
    expect(pantry.items).toHaveLength(10);
    expect(pantry.items.find((item) => item.name === "Short grain rice")?.amount).toEqual({ kind: "level", level: "low" });
  });

  it("makes headings of label lines and items of plain lines", () => {
    expect(wrapAsPantry("Fridge:\nmilk\neggs\n\nFreezer:\npeas")).toBe(":::pantry\n### Fridge\n- milk\n- eggs\n\n### Freezer\n- peas\n:::");
  });
});
