import { describe, expect, it } from "vitest";

import { buildDashboard, firstImageOf, folderOf } from "./dashboard";
import { storageOf } from "./freshness";
import { kitchensIn } from "./kitchens";
import { recipesIn } from "./recipes";
import { parseRules } from "./rules";

const today = "2026-12-08";
const assetId = "0b8a6f43-7f6e-4a51-9a2b-1c2d3e4f5a6b";

const home = `# Home
:::pantry{name="Home"}
### Fridge
- 1L Milk :exp[2026-12-07]
- Spinach :bought[2026-12-06]
- 6 Eggs

### Freezer
- 500g Peas :frozen[2026-11-01]

### Shelf
- 500g Pasta
- Butter :out :buy
:::`;

const away = `:::pantry{name="Away"}
### Shelf
- Butter
- Flour :buy
:::`;

const pastaRecipe = `# Spinach pasta

![[asset:${assetId}|Plated]]

:::ingredients{serves=2 time="20 min" made=3 last=2026-12-01}
- 200 g pasta
- 200 g spinach
- 100 ml cream
:::`;

const omelette = `# Omelette

\`\`\`md
![[asset:${assetId}]]
\`\`\`

![A pan](https://example.com/pan.jpg)

:::ingredients{serves=1}
- 3 eggs
- 1 tbsp butter
:::

:::ingredients
- salt
:::`;

const documents = [
  { documentId: "home", title: "Home", path: "Food/Pantry/Home", markdown: home, canEdit: true },
  { documentId: "away", title: "Away", path: "Food/Pantry/Away", markdown: away, canEdit: false },
  { documentId: "pasta", title: "Spinach pasta", path: "Food/Recipes/Mains/Spinach pasta", markdown: pastaRecipe, canEdit: true },
  { documentId: "omelette", title: "Omelette", path: "Food/Recipes/Breakfast/Omelette", markdown: omelette, canEdit: true },
];

function dashboard(current: string | null, kitchenRef: string | null = null) {
  const rules = parseRules(null);
  return buildDashboard({
    kitchens: kitchensIn(documents),
    recipes: recipesIn(documents),
    sources: new Map(documents.map((document) => [document.documentId, document.markdown])),
    rules,
    shelfLife: rules.shelfLife,
    today,
    current,
    kitchenRef,
    isFreezer: (location) => storageOf(location) === "freezer",
    imageUrl: (documentId, image) => ("asset" in image ? `asset:${image.asset}@${documentId}` : image.url),
  });
}

describe("dashboard helpers", () => {
  it("finds the first image outside code, in any syntax", () => {
    expect(firstImageOf(pastaRecipe)).toEqual({ asset: assetId });
    expect(firstImageOf(omelette)).toEqual({ url: "https://example.com/pan.jpg" });
    expect(firstImageOf("![[https://example.com/a.png|alt]] then ![[asset:" + assetId + "]]")).toEqual({
      url: "https://example.com/a.png",
    });
    expect(firstImageOf("![local](/images/a.png)")).toBeNull();
  });

  it("names the folder a recipe sits in", () => {
    expect(folderOf("Food/Recipes/Mains/Spinach pasta")).toBe("Mains");
    expect(folderOf("Omelette")).toBeNull();
  });
});

describe("buildDashboard", () => {
  it("summarises every kitchen and marks the current one", () => {
    const data = dashboard("home");
    expect(data.current).toBe("home");
    expect(data.kitchen).toEqual({ id: "home", name: "Home" });
    expect(data.kitchens.map(({ name, items, toBuy, canEdit }) => ({ name, items, toBuy, canEdit }))).toEqual([
      { name: "Away", items: 2, toBuy: 1, canEdit: false },
      { name: "Home", items: 5, toBuy: 1, canEdit: true },
    ]);
  });

  it("lists use-soon items with where Freeze would put them", () => {
    const [home] = dashboard("home").useSoon;
    expect(home.kitchen).toBe("Home");
    const milk = home.items.find((item) => item.name === "Milk")!;
    expect(milk.freshness.state).toBe("past");
    expect(milk.freezeTo).toBeNull();
    const spinach = home.items.find((item) => item.name === "Spinach")!;
    expect(spinach.freezeTo).toBe("Freezer");
    expect(spinach.ref.raw).toBe("- Spinach :bought[2026-12-06]");
  });

  it("lists shopping per kitchen with where else it is", () => {
    const shopping = dashboard("home").shopping.map(({ kitchen, canEdit, items }) => ({
      kitchen,
      canEdit,
      items: items.map(({ name, elsewhere, toBuy, got }) => ({ name, elsewhere, toBuy, got })),
    }));
    expect(shopping).toEqual([
      { kitchen: "Away", canEdit: false, items: [{ name: "Flour", elsewhere: [], toBuy: false, got: false }] },
      { kitchen: "Home", canEdit: true, items: [{ name: "Butter", elsewhere: ["Away"], toBuy: false, got: false }] },
    ]);
  });

  it("lists To-buy lines with their amounts and ticks, and never counts them as stock", () => {
    const kitchens = kitchensIn([
      { documentId: "t", title: "Trip", path: "Food/Trip", canEdit: true, markdown: ":::pantry\n### Fridge\n- Milk\n### To buy\n- 2lb Ground beef — for sauce\n- Cucumber :got\n:::" },
    ]);
    const data = buildDashboard({
      kitchens,
      recipes: [],
      sources: new Map(),
      rules: parseRules(null),
      shelfLife: [],
      today,
      current: null,
      kitchenRef: null,
      isFreezer: () => false,
      imageUrl: () => "",
    });
    expect(data.kitchens[0]).toMatchObject({ items: 1, toBuy: 1 });
    expect(data.shopping[0].items.map(({ name, amount, note, toBuy, got }) => ({ name, amount, note, toBuy, got }))).toEqual([
      { name: "Ground beef", amount: "2 lb", note: "for sauce", toBuy: true, got: false },
      { name: "Cucumber", amount: "", note: null, toBuy: true, got: true },
    ]);
    expect(data.shopping[0].items[1].ref.raw).toBe("- Cucumber :got");
  });

  it("ranks recipes for the current kitchen, one entry per document", () => {
    const { recipes } = dashboard("home");
    expect(recipes.map((recipe) => recipe.title)).toEqual(["Spinach pasta", "Omelette"]);
    const pasta = recipes[0];
    expect(pasta).toMatchObject({
      folder: "Mains",
      image: `asset:${assetId}@pasta`,
      time: "20 min",
      serves: "2",
      made: 3,
      last: "2026-12-01",
      have: 2,
      needed: 3,
      missing: ["cream"],
    });
    expect(pasta.usesSoon).toContain("Spinach");
    expect(recipes[1]).toMatchObject({ image: "https://example.com/pan.jpg", made: 0, last: null });
  });

  it("measures against the block's kitchen, or none", () => {
    const away = dashboard("home", "away");
    expect(away.kitchen?.name).toBe("Away");
    expect(away.recipes.find((recipe) => recipe.title === "Omelette")).toMatchObject({ have: 2, needed: 3, missing: ["eggs"] });

    const none = dashboard(null);
    expect(none.kitchen).toBeNull();
    expect(none.recipes.map((recipe) => [recipe.title, recipe.needed])).toEqual([
      ["Omelette", 0],
      ["Spinach pasta", 0],
    ]);
  });
});
