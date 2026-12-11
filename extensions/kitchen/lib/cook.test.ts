import { describe, expect, it } from "vitest";

import { formatAttributes, updateBlockAttributes } from "./blocks";
import { amountLabel, cookPlan, leftoverName, madeSummary } from "./cook";
import { parseIngredients } from "./ingredients";
import { amountWords, parsePantry } from "./pantry";
import { formatAmount, pluralUnit } from "./quantity";
import { coverageOf } from "./recipes";
import { parseRules } from "./rules";
import { cardIndexOf, formatClock, ingredientsInStep, plainText, stepsAfter, stepsForCard, timersIn } from "./steps";

const BR = String.fromCharCode(10);

const RECIPE = `# Chicken traybake

:::ingredients{serves=4}
- 4 chicken thighs
- 1 can chickpeas
- 200 g tuna
- 2 tbsp olive oil
- 500 ml milk
- 1 tsp paprika
- 3 tbsp flour
:::

Some words about it.

1. Heat the oven to **220°C**.
2. Toss everything in a tray
   with the oil and paprika.

3. Roast for 35–40 minutes, then rest 5 min.

Notes: none.`;

describe("steps for cook mode", () => {
  it("reads the first numbered list after the card, joining wrapped lines", () => {
    expect(stepsForCard(RECIPE, 0)).toEqual([
      "Heat the oven to 220°C.",
      "Toss everything in a tray with the oil and paprika.",
      "Roast for 35–40 minutes, then rest 5 min.",
    ]);
  });

  it("falls back to a Method heading's items or paragraphs", () => {
    const bullets = ":::ingredients\n- egg\n:::\n\n## Method\n- Whisk.\n- Fry for 2 minutes.\n\n## Notes\n- x";
    expect(stepsAfter(bullets, 2)).toEqual(["Whisk.", "Fry for 2 minutes."]);
    const paragraphs = ":::ingredients\n- egg\n:::\n\n### Instructions\nWhisk the egg.\n\nFry it\ngently.\n";
    expect(stepsAfter(paragraphs, 2)).toEqual(["Whisk the egg.", "Fry it gently."]);
    expect(stepsAfter(":::ingredients\n- egg\n:::\n\nJust eat it.", 2)).toEqual([]);
  });

  it("finds its own card among several", () => {
    const two = ":::ingredients\n- a\n:::\n1. First card.\n\n:::ingredients\n- b\n:::\n1. Second card.";
    expect(cardIndexOf(two, "- b")).toBe(1);
    expect(stepsForCard(two, cardIndexOf(two, "- b"))).toEqual(["Second card."]);
    expect(cardIndexOf("No card", "- a")).toBe(-1);
  });

  it("turns times into timers, using the start of a range", () => {
    expect(timersIn("Roast for 35–40 minutes, then rest 5 min.")).toEqual([
      { label: "35–40 minutes", short: "35–40 min", seconds: 2100 },
      { label: "5 min", short: "5 min", seconds: 300 },
    ]);
    expect(timersIn("Simmer for an hour, or half an hour if small")).toEqual([
      { label: "an hour", short: "1 h", seconds: 3600 },
      { label: "half an hour", short: "30 min", seconds: 1800 },
    ]);
    expect(timersIn("Fry 45 seconds, then 1.5 hours")).toMatchObject([{ short: "45 sec" }, { short: "1 h 30 min" }]);
    expect(timersIn("Bake at 200 degrees")).toEqual([]);
    expect(formatClock(3725)).toBe("1:02:05");
    expect(formatClock(59.2)).toBe("1:00");
  });

  it("strips inline Markdown", () => {
    expect(plainText("Add the [[Garlic paste|paste]] and `salt`, *gently*")).toBe("Add the paste and salt, gently");
  });
});

describe("I made this", () => {
  const pantry = parsePantry(`### Fridge
- 6 Chicken thighs
- 1L Milk
### Shelf
- 2 cans chickpeas
- 4x80g Tuna
- Olive oil :level[half]
- Paprika
- 1kg Flour`);
  const groups = parseIngredients(RECIPE.split("\n").slice(3, 10).join("\n"));

  it("suggests what is left, cautiously", () => {
    const plan = cookPlan(coverageOf(groups, pantry.items, parseRules(null)), 1);
    expect(plan.map((line) => [line.item.name, line.now, line.suggested, line.less?.label ?? null])).toEqual([
      ["Chicken thighs", "6", "less", "2"],
      ["chickpeas", "2 cans", "less", "1 can"],
      // A pack size is a guess: the amount is offered, Keep is the default.
      ["Tuna", "4 × 80 g", "keep", "1 × 80 g"],
      // A spoonful leaves a half-full bottle as it is, but "less" is offered.
      ["Olive oil", "half", "keep", "low"],
      ["Milk", "1 L", "less", "½ L"],
      // No amount to subtract from, and spoons do not convert to a 1 kg bag.
      ["Paprika", "", "keep", null],
      ["Flour", "1 kg", "keep", null],
    ]);
  });

  it("uses things up only when the arithmetic is certain, and scales", () => {
    const plan = cookPlan(coverageOf(groups, pantry.items, parseRules(null)), 1.5);
    const by = Object.fromEntries(plan.map((line) => [line.item.name, line]));
    // Six thighs, six needed: whole counts.
    expect(by["Chicken thighs"].suggested).toBe("out");
    // Packs and half a can are guesses, so they stay on Keep.
    expect(by["Tuna"].suggested).toBe("keep");
    expect(by["chickpeas"].suggested).toBe("keep");
    expect(by["Milk"].less?.label).toBe("¼ L");
  });

  it("never preselects a level as used up", () => {
    const levels = parsePantry(["### Fridge", "- Cream :level[low]", "- Butter :level[half]"].join(BR));
    const card = parseIngredients(["- 1 cup cream", "- 100 g butter"].join(BR));
    const plan = cookPlan(coverageOf(card, levels.items, parseRules(null)), 1);
    expect(plan.map((line) => [line.item.name, line.suggested])).toEqual([
      ["Cream", "keep"],
      ["Butter", "keep"],
    ]);
  });

  it("names the ingredients a step uses", () => {
    const card = parseIngredients(
      ["- 3 tbsp butter", "- 4 garlic cloves", "- 2 tsp garlic powder", "- 1 cup peanut butter", "- 1 lb cavatappi", "- Salt"].join(BR),
    ).flatMap((group) => group.items);
    const names = (step: string) => ingredientsInStep(step, card).map((item) => item.name);
    expect(names("Melt the butter and cook the garlic cloves for a minute.")).toEqual(["butter", "garlic cloves"]);
    // "garlic" alone is not both garlic cloves and garlic powder.
    expect(names("Add garlic powder.")).toEqual(["garlic powder"]);
    expect(names("Boil the cavatappi. Season with salt.")).toEqual(["cavatappi", "Salt"]);
    expect(names("Stir well.")).toEqual([]);
  });

  it("names leftovers so the shelf-life rules know them", () => {
    expect(leftoverName("Mac and cheese")).toBe("Leftover mac and cheese");
  });
});

describe("the cook log on the card", () => {
  it("rewrites the opening line's attributes only", () => {
    const markdown = ':::ingredients{serves=6 time="45 min"}\n- egg\n:::\nAfter';
    const next = updateBlockAttributes(markdown, "ingredients", 0, (attributes) => ({ ...attributes, made: "1", last: "2026-12-08" }));
    expect(next).toBe(':::ingredients{serves=6 time="45 min" made=1 last=2026-12-08}\n- egg\n:::\nAfter');
    expect(updateBlockAttributes(markdown, "ingredients", 3, (attributes) => attributes)).toBe(markdown);
    expect(formatAttributes({ name: "Dans' kitchen", empty: "" })).toBe(`name="Dans' kitchen"`);
  });
});

describe("the cook log in words", () => {
  it("counts cooks and keeps dates readable", () => {
    expect(madeSummary(0, null, "2026-12-08")).toBeNull();
    expect(madeSummary(Number.NaN, "2026-12-08", "2026-12-08")).toBeNull();
    expect(madeSummary(1, "2026-12-08", "2026-12-08")).toBe("Made once · last today");
    expect(madeSummary(2, "2026-12-07", "2026-12-08")).toBe("Made twice · last yesterday");
    expect(madeSummary(5, "2026-11-20", "2026-12-08")).toBe("Made 5 times · last 20 Nov");
    expect(madeSummary(4, "2026-12-05", "2026-12-08")).toBe("Made 4 times · last 3 days ago");
    expect(madeSummary(3, null, "2026-12-08")).toBe("Made 3 times");
  });
});

describe("amounts in words", () => {
  it("pluralises counting words everywhere an amount is shown, and never a symbol", () => {
    expect(amountLabel({ kind: "measure", value: 2, unit: "can" })).toBe("2 cans");
    expect(amountLabel({ kind: "measure", value: 1, unit: "can" })).toBe("1 can");
    expect(amountLabel({ kind: "measure", value: 1.5, unit: "head" })).toBe("1½ heads");
    expect(amountWords({ kind: "measure", value: 2, unit: "loaf" })).toBe("2 loaves");
    expect(amountWords({ kind: "measure", value: 2, unit: "box" })).toBe("2 boxes");
    expect(amountWords({ kind: "measure", value: 2, unit: "L" })).toBe("2 L");
    expect(formatAmount(3, "pinch", "metric")).toBe("3 pinches");
    expect(formatAmount(2, "bunch", "metric")).toBe("2 bunches");
    expect(formatAmount(2, "jar", "metric")).toBe("2 jars");
    expect(formatAmount(3, "tbsp", "metric")).toBe("3 tbsp");
    expect(formatAmount(2, "cup", "us")).toBe("2 cups");
    expect(pluralUnit("fl oz", 2)).toBe("fl oz");
    expect(pluralUnit("g", 200)).toBe("g");
  });
});

describe("I made this and group lines", () => {
  it("offers nothing to take from a group line, so Used up can never mark every spice out", () => {
    const pantry = parsePantry("### Pantry\n- Spices: Salt, Garlic powder\n- 500g Pasta");
    const groups = parseIngredients("- 1 tsp garlic powder\n- 200 g pasta");
    const plan = cookPlan(coverageOf(groups, pantry.items, parseRules(null)), 1);
    expect(plan.map((line) => line.item.name)).toEqual(["Pasta"]);
  });
});
