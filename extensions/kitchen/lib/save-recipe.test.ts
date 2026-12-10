import { describe, expect, it } from "vitest";

import { parseIngredients } from "./ingredients";
import { recipesIn } from "./recipes";
import { ingredientLine, recipeFolder, recipeMarkdown, stepLine } from "./save-recipe";

describe("recipeMarkdown", () => {
  it("writes a recipe the way the user's own are laid out, with a card cook mode can use", () => {
    const markdown = recipeMarkdown({
      title: "Gochujang Butter Noodles",
      intro: "Quick spicy noodles. ~15 min.",
      source: "https://www.instagram.com/reel/abc/",
      serves: 2,
      time: "15 min",
      ingredients: [
        { items: ["200 g noodles", "(optional) 1 tsp sesame seeds"] },
        { group: "Sauce", items: ["- 2 tbsp butter", "1 1/2 tbsp gochujang", "1 tbsp honey"] },
      ],
      steps: ["1. Boil the noodles.", "Step 2: Melt the butter, stir in gochujang and honey.", "Toss and serve."],
      tips: ["Add pasta water if it gets thick."],
    });
    expect(markdown).toBe(`Quick spicy noodles. ~15 min.

Source: [instagram.com](https://www.instagram.com/reel/abc/)

## Ingredients
:::ingredients{serves=2 time="15 min"}
- 200 g noodles
- 1 tsp sesame seeds (optional)

### Sauce
- 2 tbsp butter
- 1 1/2 tbsp gochujang
- 1 tbsp honey
:::

## Instructions
1. Boil the noodles.
2. Melt the butter, stir in gochujang and honey.
3. Toss and serve.

## Tips
1. Add pasta water if it gets thick.`);

    const [recipe] = recipesIn([{ documentId: "d", title: "Gochujang Butter Noodles", path: "Food/Mains/x", markdown }]);
    expect(recipe.attributes).toEqual({ serves: "2", time: "15 min" });
    expect(recipe.groups.flatMap((group) => group.items.map((item) => item.name))).toEqual([
      "noodles",
      "sesame seeds",
      "butter",
      "gochujang",
      "honey",
    ]);
    expect(parseIngredients("- 1 tsp sesame seeds (optional)")[0].items[0].optional).toBe(true);
  });

  it("cleans the lines an agent may hand over", () => {
    expect(ingredientLine("(to make it spicy) cayenne")).toBe("cayenne (to make it spicy)");
    expect(ingredientLine("3. 2 eggs")).toBe("2 eggs");
    expect(stepLine("Step 4) Bake\n for 20 minutes")).toBe("Bake for 20 minutes");
  });
});

describe("recipeFolder", () => {
  const known = ["Food", "Food/Mains", "Food/Pantry", "Food/Seasonings"];
  it("finds a folder by its name, keeps a path, and says what exists otherwise", () => {
    expect(recipeFolder("mains", known)).toEqual({ ok: true, folder: "Food/Mains" });
    expect(recipeFolder("Food/Desserts", known)).toEqual({ ok: true, folder: "Food/Desserts" });
    expect(recipeFolder(undefined, known)).toEqual({ ok: true, folder: null });
    const missing = recipeFolder("Desserts", known);
    expect(missing.ok).toBe(false);
    expect(!missing.ok && missing.error).toContain("Food/Mains");
  });
});
