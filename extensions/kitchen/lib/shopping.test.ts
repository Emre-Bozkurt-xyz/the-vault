import { describe, expect, it } from "vitest";

import { kitchensIn, stockOf } from "./kitchens";
import { applyPantryOp, migrateNeverStocked, placesToAsk, putAwayPlace, refOf } from "./ops";
import { parsePantry } from "./pantry";

/** The To buy section and `:got` (docs/33_KITCHEN_POLISH_PLAN.md §4.6). */
const today = "2026-12-11";
const body = [
  "### Fridge",
  "- Mayo :level[low] :buy",
  "- Gruyère :bought[2026-11-01] :out",
  "### Pantry",
  "- Rice",
  "",
  "### To buy",
  "- 2lb Ground beef — one for meat sauce",
  "- Cucumber :got",
  "- Gruyère",
].join("\n");

function ref(text: string, name: string, toBuy?: boolean) {
  const item = parsePantry(text).items.find((entry) => entry.name === name && (toBuy === undefined || entry.toBuy === toBuy));
  if (!item) throw new Error(`no ${name}`);
  return refOf(item);
}

describe("the To buy section", () => {
  it("parses its lines as things to buy, never as a place or as stock", () => {
    const pantry = parsePantry(body);
    expect(pantry.locations.map((location) => location.name)).toEqual(["Fridge", "Pantry"]);
    expect(pantry.toBuy).toEqual({ name: "To buy", line: 6 });
    const beef = pantry.items.find((item) => item.name === "Ground beef");
    expect(beef).toMatchObject({ toBuy: true, out: true, buy: true, got: false, note: "one for meat sauce", amount: { kind: "measure", value: 2, unit: "lb" } });
    expect(pantry.items.find((item) => item.name === "Cucumber")).toMatchObject({ toBuy: true, got: true });

    const [kitchen] = kitchensIn([{ documentId: "d", title: "Home", path: "Home", markdown: `:::pantry\n${body}\n:::`, canEdit: true }]);
    const live = stockOf(kitchen, today).filter((entry) => !entry.item.out);
    expect(live.map((entry) => entry.item.name)).toEqual(["Mayo", "Rice"]);
  });

  it("keeps an old pantry (no section, `:out :buy` lines) parsing as before", () => {
    const old = parsePantry("### Pantry\n- Cucumber :out :buy\n- Onion :out :buy");
    expect(old.toBuy).toBeNull();
    expect(old.items.map((item) => [item.name, item.out, item.buy, item.toBuy])).toEqual([
      ["Cucumber", true, true, false],
      ["Onion", true, true, false],
    ]);
  });

  it("ticks and unticks lines with :got, stock and To-buy alike", () => {
    const ticked = applyPantryOp(body, { op: "got", ref: ref(body, "Mayo"), got: true });
    expect(ticked).toContain("- Mayo :level[low] :buy :got");
    const beef = applyPantryOp(ticked, { op: "got", ref: ref(ticked, "Ground beef"), got: true });
    expect(beef).toContain("- 2lb Ground beef :got — one for meat sauce");
    const off = applyPantryOp(beef, { op: "got", ref: ref(beef, "Cucumber"), got: false });
    expect(off).toContain("\n- Cucumber\n");
    // A stock line that is not on the list has nothing to tick.
    expect(applyPantryOp(body, { op: "got", ref: ref(body, "Rice"), got: true })).toBe(body);
  });

  it("lists new names as To-buy lines with their amounts, and stock names with :buy", () => {
    const next = applyPantryOp(body, { op: "list", names: ["rice", "1 kg flour — the good one", "cucumber", "mayo"] });
    expect(next).toContain("- Rice :buy");
    expect(next).toContain("- Cucumber :got\n- Gruyère\n- 1kg Flour — the good one");
    expect(applyPantryOp(next, { op: "list", names: ["Flour"] })).toBe(next);
    expect(applyPantryOp("### Fridge\n- Milk", { op: "list", names: ["Eggs"] })).toBe("### Fridge\n- Milk\n\n### To buy\n- Eggs");
  });

  it("edits, takes off and renames To-buy lines", () => {
    const edited = applyPantryOp(body, { op: "editBuy", ref: ref(body, "Ground beef"), text: "1 lb ground beef — just one" });
    expect(edited).toContain("- 1lb Ground beef — just one");
    const gone = applyPantryOp(body, { op: "setBuy", ref: ref(body, "Cucumber"), buy: false });
    expect(gone).not.toContain("Cucumber");
    // Stock ops do nothing to a To-buy line.
    expect(applyPantryOp(body, { op: "use", ref: ref(body, "Ground beef") })).toBe(body);
    expect(applyPantryOp(body, { op: "setNote", ref: ref(body, "Cucumber"), note: "english" })).toContain("- Cucumber :got — english");
  });
});

describe("put away", () => {
  it("turns ticked To-buy lines into stock where they lived, restocks ticked stock lines, and carries amounts", () => {
    let text = applyPantryOp(body, { op: "got", ref: ref(body, "Mayo"), got: true });
    text = applyPantryOp(text, { op: "got", ref: ref(text, "Ground beef"), got: true });
    text = applyPantryOp(text, { op: "got", ref: ref(text, "Gruyère", true), got: true });
    const pantry = parsePantry(text);
    // Cucumber (vegetables keep in the fridge or out) is the only one to ask about.
    expect(placesToAsk(pantry.items, ["Fridge", "Pantry"]).map((item) => item.name)).toEqual(["Cucumber"]);

    const without = applyPantryOp(text, { op: "putAway", today });
    expect(without).toContain(`- Mayo :level[full] :bought[${today}]`);
    expect(without).toContain(`- 2lb Ground beef :bought[${today}] — one for meat sauce`);
    // Gruyère lived in the fridge: that line is restocked, not a second one.
    expect(without).toContain(`- Gruyère :bought[${today}]`);
    expect(without.match(/Gruyère/g)).toHaveLength(1);
    // Nothing says where Cucumber goes: it goes on the shelf, and nothing stays ticked.
    expect(putAwayPlace(text, "Cucumber")).toEqual({ place: "Pantry", known: false });
    expect(without).toContain(`### Pantry\n- Rice\n- Cucumber :bought[${today}]`);
    expect(without).not.toContain(":got");

    const asked = applyPantryOp(text, { op: "putAway", today, bought: "2026-12-10", places: { cucumber: "Fridge" } });
    expect(asked).toContain("- Cucumber :bought[2026-12-10]");
    expect(asked).not.toContain(":got");
    expect(parsePantry(asked).items.filter((item) => item.toBuy)).toHaveLength(0);
  });

  it("tops up a count that is already there", () => {
    const text = "### Fridge\n- 6 Eggs\n\n### To buy\n- 12 Eggs :got";
    expect(applyPantryOp(text, { op: "putAway", today })).toBe("### Fridge\n- 18 Eggs\n\n### To buy");
  });

  it("puts one To-buy line away through restock (agents' add)", () => {
    const next = applyPantryOp(body, { op: "restock", ref: ref(body, "Ground beef"), today });
    expect(next).toContain(`### Fridge\n- Mayo :level[low] :buy\n- Gruyère :bought[2026-11-01] :out\n- 2lb Ground beef :bought[${today}]`);
  });
});

describe("moving never-stocked lines into To buy", () => {
  it("moves `:out :buy` lines with no dates and no amount, and leaves the rest", () => {
    const old = [
      "### Fridge",
      "- Gruyère :bought[2026-11-01] :out :buy",
      "- Ground beef (1 lb) :out :buy",
      "### Pantry",
      "- Rice :level[low] :buy",
      "- Cucumber :out :buy",
    ].join("\n");
    const next = migrateNeverStocked(old);
    expect(next).toBe(
      [
        "### Fridge",
        "- Gruyère :bought[2026-11-01] :out :buy",
        "### Pantry",
        "- Rice :level[low] :buy",
        "",
        "### To buy",
        "- Ground beef (1 lb)",
        "- Cucumber",
      ].join("\n"),
    );
    expect(migrateNeverStocked(next)).toBe(next);
    expect(applyPantryOp(old, { op: "migrate" })).toBe(next);
  });

  it("puts a new place before the To buy section", () => {
    const text = "### Fridge\n- Milk\n\n### To buy\n- Eggs";
    const next = applyPantryOp(text, { op: "add", location: "Freezer", drafts: [{ name: "Peas", amount: { kind: "none" }, dates: {}, out: false, buy: false, note: null, members: null }] });
    expect(next).toBe("### Fridge\n- Milk\n\n### Freezer\n- Peas\n\n### To buy\n- Eggs");
    const fridge = applyPantryOp(text, { op: "add", location: "Fridge", drafts: [{ name: "Cream", amount: { kind: "none" }, dates: {}, out: false, buy: false, note: null, members: null }] });
    expect(fridge).toBe("### Fridge\n- Milk\n- Cream\n\n### To buy\n- Eggs");
  });
});
