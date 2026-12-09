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
    "### Fridge\n- Eggs\n- 18% table cream\n- Shredded parmesan\n- 2x Lemons\n- Butter\n\n### Freezer\n- 7x100g Tilapia fillet\n- Battered tilapia fillets\n- Parmesan green beans\n- 8x Jumbo chicken sausages\n\n### Pantry\n- Spices: Salt, BP, Cayenne powder, Garlic powder\n- 1.5 heads garlic\n- Fettuccine pasta\n- Soy sauce\n- Short grain rice :level[low]",
  ),
  doc(
    "22222222-2222-4222-8222-222222222222",
    "Ems",
    "### Fridge\n- Kimchi\n- Eggs\n\n### Freezer\n- 10x Jumbo sausages\n\n### Pantry\n- 4x80g cans tuna (in olive oil)\n- 900g Fusilli pasta",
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
  const EMS = "22222222-2222-4222-8222-222222222222";
  const run = (ingredient: string, kitchenRef: string | null = null) =>
    ideasFor({ ingredient, kitchens, recipes, rules: EMPTY_RULES, today, kitchenRef, current: EMS });

  it("finds 'fish fillets' as the tilapia, and leaves choosing the kitchen to the agent", () => {
    const ideas = run("fish fillets");
    expect(ideas.kitchens.map((kitchen) => [kitchen.name, kitchen.current, kitchen.matches.map((item) => item.name)])).toEqual([
      ["Dans", false, ["Tilapia fillet", "Battered tilapia fillets"]],
      ["Ems", true, ["cans tuna (in olive oil)"]],
    ]);
    const dans = ideas.kitchens[0];
    expect(dans.matches[0]).toMatchObject({ location: "Freezer", amount: "7 × 100 g", frozen: true });
    expect(dans.stock.Fridge).toContain("2 Lemons");
    expect(dans.stock.Pantry).toContain("Spices: Salt, BP, Cayenne powder, Garlic powder");
    expect(dans.stock.Pantry).toContain("Short grain rice (low)");
    expect(dans.recipes.map((recipe) => [recipe.title, recipe.have, recipe.needed, recipe.missing])).toEqual([
      ["Lemon Garlic Tilapia Fettuccine", 4, 5, ["white vinegar"]],
    ]);
  });

  it("gives only the kitchen the user says they are in", () => {
    const ideas = run("sausages", "Dans");
    expect(ideas.kitchens.map((kitchen) => [kitchen.name, kitchen.matches.map((item) => item.name)])).toEqual([
      ["Dans", ["Jumbo chicken sausages"]],
    ]);
    // Without one, both kitchens with sausages come back for the agent to choose.
    expect(run("sausages").kitchens.map((kitchen) => kitchen.name)).toEqual(["Dans", "Ems"]);
  });

  it("returns every kitchen when none has it, or has only something like it", () => {
    // Salmon is not here, but other fish is: both kitchens, for the agent to weigh.
    const ideas = run("salmon steak");
    expect(ideas.kitchens.map((kitchen) => [kitchen.name, kitchen.matches.length])).toEqual([
      ["Dans", 2],
      ["Ems", 1],
    ]);
    expect(run("broccoli").kitchens.map((kitchen) => [kitchen.name, kitchen.matches.length])).toEqual([
      ["Dans", 0],
      ["Ems", 0],
    ]);
  });
});
