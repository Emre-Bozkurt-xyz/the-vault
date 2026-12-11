import { describe, expect, it } from "vitest";

import { freshnessOf, storageOf } from "./freshness";
import { formatIngredientAmount, parseIngredientLine, parseIngredients } from "./ingredients";
import { matchIngredient, type KitchenRules } from "./match";
import {
  addItems,
  formatItemLine,
  groupBatches,
  moveItem,
  parsePantry,
  removeItem,
  replaceItem,
  type PantryItem,
} from "./pantry";
import { formatAmount, formatNumber, parseNumber, readLeadingQuantity } from "./quantity";
import { guessLocation, parseQuickAdd } from "./quick-add";

const today = "2026-12-07";

// Real lines, as quick notes are written today (not the canonical format).
const notes = `### Fridge
- Kimchi
- Eggs
- 600ml Pasta sauce (4 cheese, tomato)
- 7x100g vanilla yogurt
- A lot of dr pepper zero

### Freezer
- 10x Jumbo sausages
- 4x Chicken thighs

### Pantry
- Spices: Salt, BP, Cajun mix, Onion powder, Herbs mix, Chilli flakes, (turkish) chilli powder
- 4x80g cans tuna (in olive oil)
- 900g Fusilli pasta
- `;

describe("pantry format", () => {
  it("reads quick notes leniently", () => {
    const pantry = parsePantry(notes);
    expect(pantry.locations.map((l) => l.name)).toEqual(["Fridge", "Freezer", "Pantry"]);
    const byName = Object.fromEntries(pantry.items.map((item) => [item.name, item]));
    expect(byName.Kimchi.amount).toEqual({ kind: "none" });
    expect(byName["Pasta sauce (4 cheese, tomato)"].amount).toEqual({ kind: "measure", value: 600, unit: "ml" });
    expect(byName["vanilla yogurt"].amount).toEqual({ kind: "count", count: 7, size: { value: 100, unit: "g" } });
    expect(byName["Jumbo sausages"].amount).toEqual({ kind: "count", count: 10, size: null });
    expect(byName["Jumbo sausages"].location).toBe("Freezer");
    expect(byName["cans tuna (in olive oil)"].amount).toMatchObject({ kind: "count", count: 4 });
    expect(byName["Fusilli pasta"].amount).toEqual({ kind: "measure", value: 900, unit: "g" });
    expect(byName.Spices.members).toHaveLength(7);
    expect(byName["A lot of dr pepper zero"]).toBeDefined();
    // The trailing empty bullet is not an item.
    expect(pantry.items).toHaveLength(10);
  });

  it("reads tokens, flags and notes, and writes them back canonically", () => {
    const [item] = parsePantry("- Pasta sauce :level[half] :opened[2026-12-05] :buy — the good one").items;
    expect(item).toMatchObject({
      name: "Pasta sauce",
      amount: { kind: "level", level: "half" },
      dates: { opened: "2026-12-05" },
      buy: true,
      out: false,
      note: "the good one",
    });
    expect(formatItemLine(item)).toBe("- Pasta sauce :level[half] :opened[2026-12-05] :buy — the good one");
    const [count] = parsePantry("- 7x100g Yogurt :exp[2026-12-15] :out").items;
    expect(formatItemLine(count)).toBe("- 7x100g Yogurt :exp[2026-12-15] :out");
  });

  it("ignores malformed tokens rather than failing", () => {
    const [item] = parsePantry("- Milk :exp[soon] :level[lots]").items;
    expect(item.dates).toEqual({});
    expect(item.amount).toEqual({ kind: "none" });
    expect(item.name).toBe("Milk");
  });

  it("edits only the lines it touches", () => {
    const body = "A note to self\n### Fridge\n- 12 Eggs :bought[2026-12-01]\n\n### Shelf\n- Rice";
    const eggs = parsePantry(body).items[0];
    const fewer = replaceItem(body, eggs.line, { ...eggs, amount: { kind: "count", count: 11, size: null } });
    expect(fewer).toBe("A note to self\n### Fridge\n- 11 Eggs :bought[2026-12-01]\n\n### Shelf\n- Rice");
    expect(removeItem(body, eggs.line)).toBe("A note to self\n### Fridge\n\n### Shelf\n- Rice");
  });

  it("adds under the right heading, or a new one", () => {
    const body = "### Fridge\n- Eggs\n\n### Shelf\n- Rice";
    const draft = { name: "Milk", amount: { kind: "none" as const }, dates: { bought: today }, out: false, buy: false, note: null, members: null };
    expect(addItems(body, "fridge", [draft])).toBe(`### Fridge\n- Eggs\n- Milk :bought[${today}]\n\n### Shelf\n- Rice`);
    expect(addItems(body, "Freezer", [draft])).toBe(`### Fridge\n- Eggs\n\n### Shelf\n- Rice\n\n### Freezer\n- Milk :bought[${today}]`);
    expect(addItems("", "Fridge", [draft])).toBe(`### Fridge\n- Milk :bought[${today}]`);
    const eggs = parsePantry(body).items[0];
    expect(moveItem(body, eggs.line, "Shelf", eggs)).toBe("### Fridge\n\n### Shelf\n- Rice\n- Eggs");
  });

  it("groups batches of the same thing, oldest first", () => {
    const body = "### Freezer\n- 6 Chicken thighs :frozen[2026-12-05]\n- 4 Chicken thighs :frozen[2026-11-28]\n- Peas";
    const groups = groupBatches(parsePantry(body).items);
    expect(groups).toHaveLength(2);
    expect(groups[0].map((item) => item.dates.frozen)).toEqual(["2026-11-28", "2026-12-05"]);
  });
});

function item(text: string, location: string | null = "Fridge"): PantryItem {
  const [parsed] = parsePantry(`### ${location}\n${text}`).items;
  return parsed;
}

describe("freshness", () => {
  it("maps location names to storage", () => {
    expect(storageOf("Freezer")).toBe("freezer");
    expect(storageOf("Big fridge")).toBe("fridge");
    expect(storageOf("Spices")).toBe("shelf");
    expect(storageOf(null)).toBe("shelf");
  });

  it("estimates from the bought date by kind and storage", () => {
    const eggs = freshnessOf(item("- Eggs :bought[2026-11-30]"), today);
    expect(eggs).toMatchObject({ state: "fresh", useBy: "2026-12-28", daysLeft: 21, estimated: true, basis: "bought" });
    const spinach = freshnessOf(item("- Spinach :bought[2026-12-02]"), today);
    expect(spinach).toMatchObject({ state: "today", daysLeft: 0 });
    const chicken = freshnessOf(item("- Chicken thighs :bought[2026-12-04]"), today);
    expect(chicken).toMatchObject({ state: "check", daysLeft: -1, estimated: true });
  });

  it("trusts a printed date while sealed, and is red only for that", () => {
    const milk = freshnessOf(item("- Milk :exp[2026-12-05]"), today);
    expect(milk).toMatchObject({ state: "past", estimated: false, basis: "printed" });
    const yogurt = freshnessOf(item("- Yogurt :exp[2026-12-09] :bought[2026-11-25]"), today);
    expect(yogurt).toMatchObject({ state: "soon", daysLeft: 2, lifeDays: 14 });
  });

  it("shortens life once opened, never past the printed date", () => {
    const sauce = freshnessOf(item("- Pasta sauce :opened[2026-12-04] :exp[2027-06-01]"), today);
    expect(sauce).toMatchObject({ useBy: "2026-12-09", basis: "opened", state: "soon" });
    const cream = freshnessOf(item("- Cream :opened[2026-12-06] :exp[2026-12-08]"), today);
    expect(cream).toMatchObject({ useBy: "2026-12-08", estimated: false });
  });

  it("pauses in the freezer and restarts short when thawed", () => {
    const frozen = freshnessOf(item("- Chicken thighs :frozen[2026-11-28]", "Freezer"), today);
    expect(frozen).toMatchObject({ state: "fresh", useBy: "2027-03-28", basis: "frozen" });
    const thawed = freshnessOf(item("- Chicken thighs :frozen[2026-11-28] :thawed[2026-12-06]", "Fridge"), today);
    expect(thawed).toMatchObject({ useBy: "2026-12-08", basis: "thawed", state: "soon" });
  });

  it("has nothing to say without dates, or for an item that is out", () => {
    expect(freshnessOf(item("- Gochujang"), today).state).toBe("none");
    expect(freshnessOf(item("- Milk :exp[2026-12-05] :out"), today).state).toBe("none");
  });

  it("lets a user rule override the built-in one", () => {
    const rules = [{ kind: "mine", keywords: ["eggs"], life: { fridge: 10 } }];
    expect(freshnessOf(item("- Eggs :bought[2026-11-30]"), today, rules).useBy).toBe("2026-12-10");
  });
});

describe("quantities", () => {
  it("reads recipe numbers", () => {
    expect(parseNumber("1½")).toBe(1.5);
    expect(parseNumber("1 1/2")).toBe(1.5);
    expect(parseNumber("3/4")).toBe(0.75);
    expect(parseNumber("1,5")).toBe(1.5);
    expect(readLeadingQuantity("2–3 cloves garlic")?.quantity).toEqual({ min: 2, max: 3 });
    expect(readLeadingQuantity("garlic")).toBeNull();
  });

  it("formats friendly numbers and converts within a dimension", () => {
    expect(formatNumber(1.25)).toBe("1¼");
    expect(formatNumber(0.333)).toBe("⅓");
    expect(formatNumber(2.4)).toBe("2.4");
    expect(formatAmount(454, "g", "us")).toBe("1 lb");
    expect(formatAmount(288, "g", "us")).toBe("10¼ oz");
    // Scaled spoons and cups read as a cook measures them.
    expect(formatAmount(5 * 7 / 6, "tbsp", "metric")).toBe("5¾ tbsp");
    expect(formatAmount(2.5 * 7 / 6, "tsp", "metric")).toBe("3 tsp");
    expect(formatAmount(7 / 6, "cup", "us")).toBe("1¼ cups");
    expect(formatAmount(1, "lb", "metric")).toBe("454 g");
    expect(formatAmount(710, "ml", "us")).toBe("3 cups");
    expect(formatAmount(2.5, "tsp", "us")).toBe("2½ tsp");
    expect(formatAmount(3, "clove", "metric")).toBe("3 cloves");
  });
});

describe("ingredient card", () => {
  it("reads pasted caption lines", () => {
    expect(parseIngredientLine("1 lb (16 oz / 454 g) dry cavatappi")).toMatchObject({
      quantity: { min: 1, max: 1 }, unit: "lb", name: "dry cavatappi", note: "(16 oz / 454 g)",
    });
    expect(parseIngredientLine("288 g sharp cheddar (~2½ cups)")).toMatchObject({
      quantity: { min: 288, max: 288 }, unit: "g", name: "sharp cheddar", note: "(~2½ cups)",
    });
    expect(parseIngredientLine("5 tbsp (71 g) unsalted butter, plus more for greasing the baking dish")).toMatchObject({
      unit: "tbsp", name: "unsalted butter", note: "(71 g) plus more for greasing the baking dish",
    });
    expect(parseIngredientLine("Fresh parsley")).toMatchObject({ quantity: null, name: "Fresh parsley" });
    expect(parseIngredientLine("Fresh parsley, to garnish")?.optional).toBe(true);
    expect(parseIngredientLine("2½ tsp garlic powder")).toMatchObject({ quantity: { min: 2.5, max: 2.5 }, unit: "tsp" });
  });

  it("groups by heading and drops escapes", () => {
    const groups = parseIngredients("- 2 eggs\n### For the sauce:\n- 288 g sharp cheddar (\\~2½ cups)\nnot a list line");
    expect(groups.map((group) => group.name)).toEqual([null, "For the sauce"]);
    expect(groups[1].items[0].note).toBe("(~2½ cups)");
  });

  it("scales and converts amounts for display", () => {
    const butter = parseIngredientLine("5 tbsp unsalted butter")!;
    expect(formatIngredientAmount(butter, 0.5, "metric")).toBe("2½ tbsp");
    const garlic = parseIngredientLine("2-3 cloves garlic")!;
    expect(formatIngredientAmount(garlic, 2, "metric")).toBe("4–6 cloves");
  });
});

describe("matching ingredients to a kitchen", () => {
  const stock = parsePantry(`### Fridge
- Shredded cheese :level[low]
- Mozzarella
- Gruyère :out :buy
- Heavy cream
### Shelf
- 900g Fusilli
- All-purpose flour :level[half]
- Spices: Salt, Garlic powder, Smoked paprika`).items;
  const rules: KitchenRules = { staples: ["salt", "black pepper", "water"], aliases: [], rejected: [] };

  it("finds exact, contained and grouped matches", () => {
    expect(matchIngredient("heavy cream", stock, rules).status).toBe("have");
    expect(matchIngredient("whole-milk low-moisture mozzarella", stock, rules).status).toBe("have");
    expect(matchIngredient("all-purpose flour", stock, rules).status).toBe("have");
    expect(matchIngredient("flour", stock, rules).status).toBe("have");
    expect(matchIngredient("garlic powder", stock, rules).status).toBe("have");
  });

  it("knows staples, out-of-stock items and what is on the list", () => {
    expect(matchIngredient("kosher salt", stock, rules).status).toBe("have"); // listed under Spices
    expect(matchIngredient("water", stock, rules).status).toBe("staple");
    expect(matchIngredient("black pepper", stock, rules).status).toBe("staple");
    expect(matchIngredient("Gruyère", stock, rules)).toMatchObject({ status: "missing", onList: true });
    expect(matchIngredient("evaporated milk", stock, rules).status).toBe("missing");
    expect(matchIngredient("Colby Jack", stock, rules)).toMatchObject({ status: "maybe", onList: false });
  });

  it("never takes a different product or a sauce of the kind for the thing itself", () => {
    const home = parsePantry("### Fridge\n- 2L Milk\n- Pasta sauce (4 cheese, tomato)\n- Coconut milk").items;
    expect(matchIngredient("2 cans evaporated milk", home, rules).status).toBe("missing");
    expect(matchIngredient("1 cup milk", home, rules)).toMatchObject({ status: "have", item: { name: "Milk" } });
    expect(matchIngredient("1 can coconut milk", home, rules)).toMatchObject({ status: "have", item: { name: "Coconut milk" } });
    expect(matchIngredient("1 lb dry cavatappi", home, rules).status).toBe("missing");
  });

  it("suggests a same-family item once, and obeys the user's answer", () => {
    const maybe = matchIngredient("sharp cheddar", stock, rules);
    expect(maybe).toMatchObject({ status: "maybe", suggestion: "Shredded cheese" });
    const pasta = matchIngredient("dry cavatappi", stock, rules);
    expect(pasta).toMatchObject({ status: "maybe", suggestion: "Fusilli" });

    const confirmed = { ...rules, aliases: [{ from: "sharp cheddar", to: "Shredded cheese" }] };
    expect(matchIngredient("sharp cheddar", stock, confirmed).status).toBe("low");
    const rejected = { ...rules, rejected: [{ from: "dry cavatappi", to: "Fusilli" }] };
    expect(matchIngredient("dry cavatappi", stock, rejected).status).toBe("missing");
  });
});

describe("quick add", () => {
  const kitchen = parsePantry("### Fridge\n- 10 Eggs\n### Freezer\n- Peas\n### Cupboard\n- Rice");
  const context = { locations: kitchen.locations.map((l) => l.name), items: kitchen.items };

  it("parses amounts, dates and several entries", () => {
    const entries = parseQuickAdd("12 eggs exp dec 20, milk, 500g spinach bought yesterday", today, context);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({ location: "Fridge", draft: { name: "Eggs", amount: { kind: "count", count: 12 }, dates: { exp: "2026-12-20", bought: today } } });
    expect(entries[0].existing?.name).toBe("Eggs");
    expect(entries[1]).toMatchObject({ location: "Fridge", existing: null, draft: { name: "Milk" } });
    expect(entries[2].draft.dates.bought).toBe("2026-12-06");
  });

  it("guesses locations among the kitchen's own names", () => {
    expect(guessLocation("Frozen peas", context.locations, context.items)).toBe("Freezer");
    expect(guessLocation("Oats", context.locations, context.items)).toBe("Cupboard");
    expect(guessLocation("Rice", context.locations, context.items)).toBe("Cupboard");
    expect(guessLocation("Butter", [], [])).toBe("Fridge");
  });

  it("stamps a freezer item as frozen", () => {
    const [entry] = parseQuickAdd("frozen peas", today, context);
    expect(entry.draft.dates).toEqual({ bought: today, frozen: today });
  });
});
