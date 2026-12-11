import { describe, expect, it } from "vitest";

import { formatAttributes, updateBlockAttributes } from "./blocks";
import { cookPlan, leftoverName, madeSummary } from "./cook";
import { parseIngredients } from "./ingredients";
import { parsePantry } from "./pantry";
import { coverageOf } from "./recipes";
import { parseRules } from "./rules";
import { cardIndexOf, formatClock, plainText, stepsAfter, stepsForCard, timersIn } from "./steps";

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
      { label: "35–40 minutes", seconds: 2100 },
      { label: "5 min", seconds: 300 },
    ]);
    expect(timersIn("Simmer for an hour, or half an hour if small")).toEqual([
      { label: "an hour", seconds: 3600 },
      { label: "half an hour", seconds: 1800 },
    ]);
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
      ["cans chickpeas", "2", "less", "1"],
      ["Tuna", "4 × 80 g", "less", "1 × 80 g"],
      // A spoonful leaves a half-full bottle as it is, but "less" is offered.
      ["Olive oil", "half", "keep", "low"],
      ["Milk", "1 L", "less", "½ L"],
      // No amount to subtract from, and spoons do not convert to a 1 kg bag.
      ["Paprika", "", "keep", null],
      ["Flour", "1 kg", "keep", null],
    ]);
  });

  it("uses things up when the recipe takes all of them, and scales", () => {
    const plan = cookPlan(coverageOf(groups, pantry.items, parseRules(null)), 1.5);
    const by = Object.fromEntries(plan.map((line) => [line.item.name, line]));
    expect(by["Chicken thighs"].suggested).toBe("out");
    expect(by["Tuna"].suggested).toBe("out");
    expect(by["cans chickpeas"].suggested).toBe("out");
    expect(by["Milk"].less?.label).toBe("¼ L");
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
