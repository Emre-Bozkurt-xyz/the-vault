import { describe, expect, it } from "vitest";

import { ideasFor } from "./ideas";
import { kitchensIn } from "./kitchens";
import { EMPTY_RULES, matchIngredient } from "./match";
import { parsePantry } from "./pantry";
import { recipesIn } from "./recipes";

const today = "2026-12-09";

// Shortened from the user's own kitchens (Food/Pantry, 2026-12-09).
const doc = (documentId: string, title: string, body: string) => ({
  documentId,
  title,
  path: `Food/Pantry/${title}`,
  markdown: `:::pantry\n${body}\n:::`,
  canEdit: true,
});
const kitchens = kitchensIn([
  doc(
    "11111111-1111-4111-8111-111111111111",
    "Dans",
    "### Fridge\n- Eggs\n- 18% table cream\n- Shredded parmesan\n- 2x Lemons\n- Butter\n\n### Freezer\n- 7x100g Tilapia fillet\n- Battered tilapia fillets\n- Parmesan green beans\n\n### Pantry\n- Spices: Salt, BP, Cayenne powder, Garlic powder\n- 1.5 heads garlic\n- Fettuccine pasta\n- Soy sauce",
  ),
  doc(
    "22222222-2222-4222-8222-222222222222",
    "Ems",
    "### Fridge\n- Kimchi\n- Eggs\n\n### Pantry\n- 4x80g cans tuna (in olive oil)\n- 900g Fusilli pasta",
  ),
]);
const recipes = recipesIn([
  {
    documentId: "33333333-3333-4333-8333-333333333333",
    title: "Lemon Garlic Tilapia Fettuccine",
    path: "Food/Mains/Lemon Garlic Tilapia Fettuccine",
    markdown: ":::ingredients{serves=2}\n- 3 tilapia fillets (100 g each), thawed\n- 200 g fettuccine\n- 4 garlic cloves, minced\n- Pinch of cayenne\n- 1 1/2 tbsp white vinegar\n:::",
  },
  {
    documentId: "44444444-4444-4444-8444-444444444444",
    title: "Korean Hot Sauce",
    path: "Food/Seasonings/Korean Hot Sauce",
    markdown: ":::ingredients\n- 1/4 cup gochujang\n- 2 tbsp dark soy\n:::",
  },
]);

describe("matching words that say how much, not what", () => {
  const dans = kitchens[0].pantry.items;
  it("finds garlic in heads, cayenne in a pinch, soy in dark soy", () => {
    expect(matchIngredient("garlic cloves", dans).item?.name).toBe("1.5 heads garlic");
    expect(matchIngredient("Pinch of cayenne", dans).status).toBe("have");
    expect(matchIngredient("dark soy", dans).item?.name).toBe("Soy sauce");
  });

  it("judges a substitute by what it is, not what it comes in", () => {
    const ems = parsePantry("- 4x80g cans tuna (in olive oil)\n- Parmesan green beans\n- Shredded cheese").items;
    expect(matchIngredient("hot frying oil", ems).status).toBe("missing");
    expect(matchIngredient("shredded parmesan", ems).suggestion).toBe("Shredded cheese");
    expect(matchIngredient("Gruyère", ems).suggestion).toBe("Shredded cheese");
  });
});

describe("ideasFor", () => {
  it("finds 'fish fillets' as the tilapia, in the kitchen that has it, with the recipe that uses it", () => {
    const ideas = ideasFor({ ingredient: "fish fillets", kitchens, recipes, rules: EMPTY_RULES, today, kitchenRef: null, current: "22222222-2222-4222-8222-222222222222" });
    expect(ideas.found.map((entry) => [entry.kitchen, entry.items.map((item) => item.name)])).toEqual([
      ["Dans", ["Tilapia fillet", "Battered tilapia fillets"]],
      ["Ems", ["cans tuna (in olive oil)"]],
    ]);
    // The current kitchen has only tuna; the fillets are a closer match.
    expect(ideas.kitchen).toBe("Dans");
    expect(ideas.recipes.map((recipe) => recipe.title)).toEqual(["Lemon Garlic Tilapia Fettuccine"]);

    const atDans = ideasFor({ ingredient: "fish fillets", kitchens, recipes, rules: EMPTY_RULES, today, kitchenRef: "Dans", current: null });
    expect(atDans.found[0].items[0]).toMatchObject({ location: "Freezer", amount: "7 × 100 g", frozen: true });
    expect(atDans.stock.Fridge).toContain("2 Lemons");
    expect(atDans.stock.Pantry).toContain("Spices: Salt, BP, Cayenne powder, Garlic powder");
    expect(atDans.recipes.map((recipe) => [recipe.title, recipe.have, recipe.needed, recipe.missing])).toEqual([
      ["Lemon Garlic Tilapia Fettuccine", 4, 5, ["white vinegar"]],
    ]);
  });

  it("picks the kitchen that has it over the current one that has only something like it", () => {
    const ideas = ideasFor({ ingredient: "tilapia", kitchens, recipes, rules: EMPTY_RULES, today, kitchenRef: null, current: "22222222-2222-4222-8222-222222222222" });
    expect(ideas.kitchen).toBe("Dans");
    expect(ideas.recipes[0].title).toBe("Lemon Garlic Tilapia Fettuccine");
  });
});
