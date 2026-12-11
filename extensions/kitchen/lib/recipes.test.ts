import { describe, expect, it } from "vitest";

import { DEFAULT_SHELF_LIFE, freshnessOf, withUserRules } from "./freshness";
import { isIngredientsHeading, parseIngredients, wrapAsIngredientCard } from "./ingredients";
import { applyPantryOp } from "./ops";
import { parsePantry } from "./pantry";
import { coverageOf, missingNames, rankRecipes, recipesIn } from "./recipes";
import { NEW_RULES_DOC, addStaple, parseDuration, parseRules, rememberMatch } from "./rules";

const today = "2026-12-07";

const pantry = parsePantry(`### Fridge
- Shredded cheese :level[half]
- Evaporated milk :out :buy
- Butter :bought[2026-12-01]
- Spinach :bought[2026-12-04]

### Shelf
- Fusilli 900g
- Flour :level[low]
- Spices: Salt, Garlic powder`);

const macAndCheese = parseIngredients(`### For the sauce
- 5 tbsp unsalted butter, plus more for greasing
- 3 tbsp (24 g) all-purpose flour
- 710 ml evaporated milk (two 12-fl-oz cans)
- 2½ tsp garlic powder
- 1¼ tsp kosher salt
### Pasta and cheese
- 1 lb (454 g) dry cavatappi
- 288 g sharp cheddar
- 164 g Gruyère
- Fresh parsley, to garnish`);

describe("the rules note", () => {
  it("reads staples, matches and shelf-life overrides", () => {
    const rules = parseRules(`# Kitchen rules
## Staples
- salt, olive oil
- water
## Same thing
- sharp cheddar → Shredded cheese
- BP -> Black pepper
## Not the same
- cavatappi ≠ Fusilli
## Shelf life
- kimchi · opened · 3 months
- Pesto: fridge 10 days, opened 5 days
## Something else
- ignored`);
    expect(rules.staples).toEqual(["salt", "olive oil", "water"]);
    expect(rules.aliases).toEqual([
      { from: "sharp cheddar", to: "Shredded cheese" },
      { from: "BP", to: "Black pepper" },
    ]);
    expect(rules.rejected).toEqual([{ from: "cavatappi", to: "Fusilli" }]);
    expect(rules.shelfLife).toEqual([
      { kind: "kimchi", keywords: ["kimchi"], life: { opened: 90 } },
      { kind: "Pesto", keywords: ["pesto"], life: { fridge: 10, opened: 5 } },
    ]);
  });

  it("keeps the default staples without a note or a Staples section", () => {
    expect(parseRules(null).staples).toContain("salt");
    expect(parseRules("## Same thing\n- a → b").staples).toContain("salt");
    expect(parseRules("## Staples\n").staples).toEqual([]);
    expect(parseRules(NEW_RULES_DOC).staples).toEqual(["salt", "black pepper", "water", "ice"]);
  });

  it("reads durations", () => {
    expect(parseDuration("3 months")).toBe(90);
    expect(parseDuration("2 wk")).toBe(14);
    expect(parseDuration("10")).toBe(10);
    expect(parseDuration("1 year")).toBe(365);
    expect(parseDuration("soon")).toBeNull();
  });

  it("remembers an answer once, and a later answer replaces it", () => {
    let note = rememberMatch(NEW_RULES_DOC, "sharp cheddar", "Shredded cheese", true);
    expect(note).toContain("## Same thing\n- sharp cheddar → Shredded cheese\n");
    expect(rememberMatch(note, "Sharp Cheddar", "shredded cheese", true)).toBe(note);

    note = rememberMatch(note, "sharp cheddar", "Shredded cheese", false);
    const rules = parseRules(note);
    expect(rules.aliases).toEqual([]);
    expect(rules.rejected).toEqual([{ from: "sharp cheddar", to: "Shredded cheese" }]);
  });

  it("adds a missing section at the end, and staples after the last one", () => {
    expect(rememberMatch("# Rules\n\nSome words.", "a", "b", true)).toBe("# Rules\n\nSome words.\n\n## Same thing\n- a → b\n");
    expect(addStaple("## Staples\n- salt\n\n## Same thing\n", "oil")).toBe("## Staples\n- salt\n- oil\n\n## Same thing\n");
  });

  it("puts overrides in front of the built-in shelf life, filling in only what they say", () => {
    const rules = withUserRules(parseRules("## Shelf life\n- kimchi · opened · 6 months").shelfLife);
    expect(rules[0].life).toEqual({ fridge: 90, opened: 180 });
    expect(rules.slice(1)).toEqual(DEFAULT_SHELF_LIFE);
    const opened = { name: "Kimchi", location: "Fridge", dates: { opened: "2026-09-01" }, out: false };
    expect(freshnessOf(opened, today).state).toBe("check");
    expect(freshnessOf(opened, today, rules).state).toBe("fresh");
  });
});

describe("choosing a shelf-life rule", () => {
  const life = (name: string, opened?: string) =>
    freshnessOf({ name, location: "Fridge", dates: opened ? { opened } : {}, out: false }, today);

  it("lets the longest matching keyword win, not the first rule", () => {
    // "pasta sauce" (5 days opened) beats "cheese" (28 days opened).
    const sauce = life("Pasta sauce (4 cheese, tomato)", "2026-12-03");
    expect(sauce.basis).toBe("opened");
    expect(sauce.lifeDays).toBe(5);
    expect(life("Shredded cheese", "2026-12-03").lifeDays).toBe(7);
    expect(life("Cheddar", "2026-12-03").lifeDays).toBe(28);
  });

  it("keeps a user's own rule ahead of a longer built-in keyword", () => {
    const rules = withUserRules(parseRules("## Shelf life\n- cheese · opened · 3 days").shelfLife);
    const item = { name: "Pasta sauce (4 cheese, tomato)", location: "Fridge", dates: { opened: "2026-12-03" }, out: false };
    expect(freshnessOf(item, today, rules).lifeDays).toBe(3);
  });
});

describe("recipe coverage", () => {
  it("counts what the kitchen has, what is low, missing and unsure", () => {
    const coverage = coverageOf(macAndCheese, pantry.items, parseRules(null));
    const status = Object.fromEntries(
      coverage.groups.flatMap((group) => group.rows).map((row) => [row.ingredient.name, row.match.status]),
    );
    expect(status).toEqual({
      "unsalted butter": "have",
      "all-purpose flour": "low",
      "evaporated milk": "missing",
      "garlic powder": "have",
      "kosher salt": "have",
      "dry cavatappi": "maybe",
      "sharp cheddar": "maybe",
      Gruyère: "maybe",
      "Fresh parsley": "missing",
    });
    // Parsley is optional ("to garnish"), so it does not count.
    expect(coverage.counts).toEqual({ needed: 8, covered: 4, missing: 1, low: 1, maybe: 3 });
  });

  it("keeps a remark on the card but never counts it as an ingredient", () => {
    const groups = parseIngredients(`- 1 cup flour
- Fresh parsley
- Pinch of cayenne
- Additional cheese for topping as needed for full coverage`);
    const coverage = coverageOf(groups, pantry.items, parseRules(null));
    const rows = coverage.groups.flatMap((group) => group.rows);
    expect(rows.map((row) => [row.ingredient.name, row.remark])).toEqual([
      ["flour", false],
      ["Fresh parsley", false],
      ["Pinch of cayenne", false],
      ["Additional cheese for topping as needed for full coverage", true],
    ]);
    expect(coverage.counts.needed).toBe(3);
    expect(missingNames(coverage)).toEqual(["Fresh parsley", "cayenne"]);
  });

  it("does not treat a long line with a quantity, or a short plain one, as a remark", () => {
    const rows = coverageOf(
      parseIngredients(`- 2 cups additional cheese for topping as needed
- Salt and pepper to taste`),
      pantry.items,
      parseRules(null),
    ).groups.flatMap((group) => group.rows);
    expect(rows.map((row) => row.remark)).toEqual([false, false]);
  });

  it("decides by the note's answers", () => {
    const rules = parseRules(`## Same thing
- sharp cheddar → Shredded cheese
## Not the same
- cavatappi ≠ Fusilli
- Gruyère ≠ Shredded cheese`);
    const coverage = coverageOf(macAndCheese, pantry.items, rules);
    const rows = coverage.groups.flatMap((group) => group.rows);
    expect(rows.find((row) => row.ingredient.name === "sharp cheddar")?.match.status).toBe("have");
    expect(rows.find((row) => row.ingredient.name === "dry cavatappi")?.match.status).toBe("missing");
    // Evaporated milk is already on the list; parsley is optional.
    expect(missingNames(coverage)).toEqual(["dry cavatappi", "Gruyère"]);
  });

  it("ranks recipes by coverage, then by what should be used soon", () => {
    const recipes = recipesIn([
      { documentId: "a", title: "Mac and cheese", path: "Food/Mac and cheese", markdown: `Intro\n\n:::ingredients{serves=6}\n- 5 tbsp butter\n- 1 cup evaporated milk\n:::` },
      { documentId: "b", title: "Spinach pasta", path: "Food/Spinach pasta", markdown: `:::ingredients\n- 200 g fusilli\n- 2 handfuls spinach\n:::` },
      { documentId: "c", title: "Toast", path: "Food/Toast", markdown: `:::ingredients\n- 2 slices bread\n:::` },
      { documentId: "d", title: "Notes", path: "Food/Notes", markdown: "No card here." },
    ]);
    expect(recipes.map((recipe) => recipe.title)).toEqual(["Mac and cheese", "Spinach pasta", "Toast"]);
    const ranked = rankRecipes(recipes, pantry.items, parseRules(null), today);
    expect(ranked.map((entry) => [entry.recipe.title, entry.score])).toEqual([
      ["Spinach pasta", 1],
      ["Mac and cheese", 0.5],
      ["Toast", 0],
    ]);
    expect(ranked[0].usesSoon).toEqual(["Spinach"]);
    expect(ranked[1].missing).toEqual([]);
    expect(ranked[2].missing).toEqual(["bread"]);
  });
});

describe("ingredient card labels", () => {
  it("knows a heading that already says Ingredients", () => {
    for (const text of ["Ingredients", "## Ingredients", "**Ingredients:**", "The ingredients", "ingredient"]) {
      expect(isIngredientsHeading(text), text).toBe(true);
    }
    for (const text of ["Ingredients for the sauce", "Method", "", "Chicken ingredients"]) {
      expect(isIngredientsHeading(text), text).toBe(false);
    }
  });
});

describe("the shopping-list op", () => {
  it("marks a known item, puts an unknown one under To buy, and leaves listed ones alone", () => {
    const body = `### Fridge\n- Milk :out\n### Shelf\n- Flour :level[low]`;
    const next = applyPantryOp(body, { op: "list", names: ["milk", "Flour", "evaporated milk", "cavatappi"] });
    expect(next).toBe(`### Fridge\n- Milk :out :buy\n### Shelf\n- Flour :level[low] :buy\n\n### To buy\n- Evaporated milk\n- Cavatappi`);
    expect(applyPantryOp(next, { op: "list", names: ["Milk"] })).toBe(next);
  });
});

describe("making an ingredient card", () => {
  it("wraps a pasted list, dropping its Ingredients label and guessing servings", () => {
    const pasted = "**Ingredients:**\nFor the sauce:\n5 tbsp butter\n- 3 tbsp flour\n### Topping\n- cheese\nServes 4";
    expect(wrapAsIngredientCard(pasted)).toBe(
      ":::ingredients{serves=4}\n### For the sauce\n- 5 tbsp butter\n- 3 tbsp flour\n### Topping\n- cheese\n:::",
    );
    expect(wrapAsIngredientCard("## Ingredients\n- 1 egg\n")).toBe(":::ingredients\n- 1 egg\n:::");
  });
});

describe("the waste log", () => {
  it("adds, reads, takes back and sums tossed things", async () => {
    const { logWaste, parseWaste, unlogWaste, wasteSummary } = await import("./rules");
    let note = logWaste(NEW_RULES_DOC, [{ day: "2026-12-02", name: "Spinach", kitchen: "Ems" }]);
    expect(note.endsWith("## Tossed\n- 2026-12-02 · Spinach · Ems\n")).toBe(true);
    note = logWaste(note, [
      { day: "2026-11-20", name: "spinach", kitchen: "Dans" },
      { day: "2026-12-09", name: "Milk", kitchen: "Ems" },
    ]);
    expect(parseRules(note).staples.length).toBeGreaterThan(0);
    expect(parseWaste(note)).toHaveLength(3);
    expect(wasteSummary(parseWaste(note), "2026-12-09")).toEqual({
      thisMonth: 2,
      lastMonth: 1,
      often: [{ name: "Spinach", count: 2 }],
    });
    note = unlogWaste(note, { day: "2026-12-09", name: "Milk", kitchen: "Ems" });
    expect(parseWaste(note).map((entry) => entry.name)).toEqual(["Spinach", "spinach"]);
    expect(wasteSummary([{ day: "2026-01-05", name: "A", kitchen: "" }, { day: "2025-11-30", name: "A", kitchen: "" }], "2026-01-10").often).toEqual([
      { name: "A", count: 2 },
    ]);
  });
});
