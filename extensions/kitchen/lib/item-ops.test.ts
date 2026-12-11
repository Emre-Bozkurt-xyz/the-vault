import { describe, expect, it } from "vitest";

import { goesOff } from "./freshness";
import { applyPantryOp, planAdd, refOf } from "./ops";
import { amountWords, groupBatches, parseItemLine, parsePantry } from "./pantry";
import { parseQuickAddEntry } from "./quick-add";

/** The item sheet's edits, adding with top-up, and the parsing fixes (docs/33_KITCHEN_POLISH_PLAN.md §4.4, §4.5, §4.9). */
const today = "2026-12-11";
const body = [
  "### Fridge",
  "- 6 Eggs",
  "- 2 Yogurt :bought[2026-12-09]",
  "- 2 Yogurt :bought[2026-12-11]",
  "- Pasta sauce :level[half] :opened[2026-12-07] — from mum",
  "### Pantry",
  "- Spices: Salt, BP, Cayenne powder",
  "- 900g Fusilli",
].join("\n");

function ref(text: string, name: string, index = 0) {
  const item = parsePantry(text).items.filter((entry) => entry.name === name)[index];
  if (!item) throw new Error(`no ${name}`);
  return refOf(item);
}

describe("item sheet edits", () => {
  it("renames, and sets or clears a note", () => {
    const renamed = applyPantryOp(body, { op: "rename", ref: ref(body, "Pasta sauce"), name: "Pasta sauce, 4 cheese" });
    expect(renamed).toContain("- Pasta sauce, 4 cheese :level[half] :opened[2026-12-07] — from mum");
    const noted = applyPantryOp(body, { op: "setNote", ref: ref(body, "Eggs"), note: "  free range " });
    expect(noted).toContain("- 6 Eggs — free range");
    expect(applyPantryOp(body, { op: "setNote", ref: ref(body, "Pasta sauce"), note: "" })).toContain("- Pasta sauce :level[half] :opened[2026-12-07]\n");
  });

  it("sets an exact amount and changes how a thing is counted", () => {
    const eggs = ref(body, "Eggs");
    expect(applyPantryOp(body, { op: "setAmount", ref: eggs, amount: { kind: "count", count: 12, size: null } })).toContain("- 12 Eggs\n");
    expect(applyPantryOp(body, { op: "setAmount", ref: eggs, amount: { kind: "measure", value: 600, unit: "g" } })).toContain("- 600g Eggs\n");
    expect(applyPantryOp(body, { op: "setAmount", ref: eggs, amount: { kind: "level", level: "low" } })).toContain("- Eggs :level[low]\n");
    expect(applyPantryOp(body, { op: "setAmount", ref: eggs, amount: { kind: "none" } })).toContain("- Eggs\n");
    const sauce = ref(body, "Pasta sauce");
    expect(applyPantryOp(body, { op: "setAmount", ref: sauce, amount: { kind: "measure", value: 600, unit: "ml" } })).toContain(
      "- 600ml Pasta sauce :opened[2026-12-07] — from mum",
    );
  });

  it("adds and removes a group's members", () => {
    const spices = ref(body, "Spices");
    const more = applyPantryOp(body, { op: "setMembers", ref: spices, members: ["Salt", "BP", "Cayenne powder", "Oregano", "salt"] });
    expect(more).toContain("- Spices: Salt, BP, Cayenne powder, Oregano");
    const fewer = applyPantryOp(more, { op: "setMembers", ref: ref(more, "Spices"), members: ["Salt", "Oregano"] });
    expect(fewer).toContain("- Spices: Salt, Oregano");
    expect(parsePantry(fewer).items.find((item) => item.name === "Spices")?.members).toEqual(["Salt", "Oregano"]);
  });

  it("changes one batch and leaves the other", () => {
    const [yogurt] = groupBatches(parsePantry(body).items).filter((batches) => batches[0].name === "Yogurt");
    expect(yogurt.map((batch) => batch.dates.bought)).toEqual(["2026-12-09", "2026-12-11"]);
    const newer = applyPantryOp(body, { op: "more", ref: refOf(yogurt[1]) });
    expect(newer).toContain("- 2 Yogurt :bought[2026-12-09]\n- 3 Yogurt :bought[2026-12-11]");
    const older = applyPantryOp(body, { op: "use", ref: refOf(yogurt[0]), by: 2 });
    expect(older).toContain("- Yogurt :bought[2026-12-09] :out\n- 2 Yogurt :bought[2026-12-11]");
  });
});

describe("adding something already there", () => {
  const pantry = parsePantry(body);
  const kitchen = { locations: ["Fridge", "Pantry"], items: pantry.items };
  const entry = (text: string) => {
    const parsed = parseQuickAddEntry(text, today, kitchen);
    if (!parsed) throw new Error(text);
    return parsed;
  };

  it("tops up a count on an undated line", () => {
    const plan = planAdd(entry("12 eggs"), pantry.items, today);
    expect(plan).toMatchObject({ kind: "topUp", note: "Eggs: 6 → 18" });
    expect(plan.ops.reduce(applyPantryOp, body)).toContain("- 18 Eggs\n");
  });

  it("tops up a line bought the same day, and keeps a different day apart", () => {
    // Two batches here: the note says which one grows.
    expect(planAdd(entry("2 yogurt"), pantry.items, today)).toMatchObject({ kind: "topUp", note: "Yogurt: 2 → 4 (the batch bought today)" });
    const apart = planAdd(entry("2 yogurt bought yesterday"), pantry.items, today);
    expect(apart).toMatchObject({ kind: "apart", note: "kept apart: bought on a different day" });
    expect(planAdd(entry("pasta sauce"), pantry.items, today)).toMatchObject({ kind: "apart", note: "kept apart: one is open" });
  });

  it("gives an amount to a line that had none, and says why a line is kept apart", () => {
    const text = ["### Fridge", "- Eggs", "- 2L Milk", "- 4 Chicken thighs :bought[2026-12-09]"].join("\n");
    const items = parsePantry(text).items;
    const add = (line: string) => planAdd(parseQuickAddEntry(line, today, { locations: ["Fridge"], items })!, items, today);
    const eggs = add("12 eggs");
    expect(eggs).toMatchObject({ kind: "topUp", note: "Eggs: now 12" });
    expect(eggs.ops.reduce(applyPantryOp, text)).toContain(`- 12 Eggs :bought[${today}]\n`);
    expect(add("milk").note).toBe("kept apart: no amount given");
    expect(add("chicken thighs").note).toBe("kept apart: bought on a different day");
  });

  it("restocks what ran out and adds what is new", () => {
    const out = "### Fridge\n- Cream :out";
    const items = parsePantry(out).items;
    const plan = planAdd(parseQuickAddEntry("250 ml cream", today, { locations: ["Fridge"], items })!, items, today);
    expect(plan.kind).toBe("restock");
    expect(plan.ops.reduce(applyPantryOp, out)).toBe(`### Fridge\n- 250ml Cream :bought[${today}]`);
    expect(planAdd(entry("Lemons"), pantry.items, today).kind).toBe("new");
  });
});

describe("amounts in names", () => {
  it("reads leading decimals and counting words as an amount", () => {
    expect(parseItemLine("- 1.5 heads garlic", 0, null)).toMatchObject({ name: "garlic", amount: { kind: "measure", value: 1.5, unit: "head" } });
    expect(parseItemLine("- 2 cans of tuna", 0, null)).toMatchObject({ name: "tuna", amount: { kind: "measure", value: 2, unit: "can" } });
    expect(parseItemLine("- 1 Lemons", 0, null)).toMatchObject({ name: "Lemons", amount: { kind: "count", count: 1 } });
    expect(parseItemLine("- 0.5 Cabbage", 0, null)).toMatchObject({ name: "Cabbage", amount: { kind: "count", count: 0.5 } });
    expect(parseItemLine("- 18% table cream", 0, null)).toMatchObject({ name: "18% table cream", amount: { kind: "none" } });
    expect(parseItemLine("- 4 Jumbo chicken sausages", 0, null)).toMatchObject({ name: "Jumbo chicken sausages", amount: { kind: "count", count: 4 } });
  });

  it("writes them back the way they were typed", () => {
    const text = "- 1.5 heads garlic";
    const garlic = parsePantry(text).items[0];
    expect(applyPantryOp(text, { op: "use", ref: refOf(garlic), by: 0.5 })).toBe("- 1 head garlic");
    expect(amountWords({ kind: "measure", value: 2, unit: "box" })).toBe("2 boxes");
    expect(amountWords({ kind: "count", count: 6, size: { value: 330, unit: "ml" } })).toBe("6 × 330 ml");
  });
});

describe("things that go off", () => {
  it("dates matter in the freezer, for short-lived fridge things and short-lived shelf things only", () => {
    expect(goesOff({ name: "Peas", location: "Freezer" })).toBe(true);
    expect(goesOff({ name: "Spinach", location: "Fridge" })).toBe(true);
    expect(goesOff({ name: "Chives", location: "Fridge" })).toBe(true); // no rule: a week in the fridge
    expect(goesOff({ name: "Mayo", location: "Fridge" })).toBe(false);
    expect(goesOff({ name: "Gochujang", location: "Fridge" })).toBe(false);
    expect(goesOff({ name: "Pasta sauce", location: "Fridge" })).toBe(true); // a jar in the fridge is an open one
    expect(goesOff({ name: "Bread", location: "Pantry" })).toBe(true);
    expect(goesOff({ name: "Salt", location: "Pantry" })).toBe(false);
    expect(goesOff({ name: "Soy sauce", location: "Pantry" })).toBe(false);
    expect(goesOff({ name: "Liquid smoke", location: "Pantry" })).toBe(false);
  });
});
