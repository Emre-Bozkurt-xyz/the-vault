import { describe, expect, it } from "vitest";

import { findBlocks, parseAttributes, updateBlockBody } from "./blocks";
import { kitchensIn, resolveKitchen } from "./kitchens";
import { applyPantryOp, refOf } from "./ops";
import { parsePantry } from "./pantry";

const today = "2026-12-07";
const body = [
  "### Fridge",
  "- 2 Eggs :bought[2026-12-01]",
  "- Sauce :level[low] :opened[2026-12-04]",
  "- 900g Fusilli",
  "### Freezer",
  "- 4 Chicken thighs :frozen[2026-11-28]",
].join("\n");

function refTo(name: string, text = body) {
  const item = parsePantry(text).items.find((entry) => entry.name === name);
  if (!item) throw new Error(`no ${name}`);
  return refOf(item);
}

describe("pantry operations", () => {
  it("uses things up step by step, then marks them out", () => {
    const once = applyPantryOp(body, { op: "use", ref: refTo("Eggs") });
    expect(once).toContain("- 1 Eggs :bought[2026-12-01]");
    const twice = applyPantryOp(once, { op: "use", ref: refTo("Eggs", once) });
    expect(twice).toContain("- Eggs :bought[2026-12-01] :out");
    expect(applyPantryOp(body, { op: "use", ref: refTo("Sauce") })).toContain("- Sauce :opened[2026-12-04] :out");
    expect(applyPantryOp(body, { op: "use", ref: refTo("Fusilli"), by: 100 })).toContain("- 800g Fusilli");
  });

  it("restocks with fresh dates and clears the list flag", () => {
    const out = applyPantryOp(body, { op: "out", ref: refTo("Sauce"), buy: true });
    expect(out).toContain("- Sauce :opened[2026-12-04] :out :buy");
    const back = applyPantryOp(out, { op: "restock", ref: refTo("Sauce", out), today });
    expect(back).toContain(`- Sauce :bought[${today}]`);
    expect(back).not.toContain(":buy");
  });

  it("stamps frozen and thawed dates when moving across the freezer door", () => {
    const frozen = applyPantryOp(body, { op: "move", ref: refTo("Eggs"), location: "Freezer", today });
    expect(frozen.split("\n").at(-1)).toBe(`- 2 Eggs :bought[2026-12-01] :frozen[${today}]`);
    const thawed = applyPantryOp(body, { op: "move", ref: refTo("Chicken thighs"), location: "Fridge", today });
    expect(thawed).toContain(`- 4 Chicken thighs :frozen[2026-11-28] :thawed[${today}]`);
  });

  it("does nothing when its line has changed underneath it", () => {
    const stale = { line: 1, raw: "- 3 Eggs :bought[2026-12-01]" };
    expect(applyPantryOp(body, { op: "use", ref: stale })).toBe(body);
  });

  it("finds its line again after lines above it moved", () => {
    const ref = refTo("Fusilli");
    const shifted = `- Milk\n${body}`;
    expect(applyPantryOp(shifted, { op: "remove", ref })).not.toContain("Fusilli");
  });

  it("sets and clears dates", () => {
    const set = applyPantryOp(body, { op: "setDates", ref: refTo("Eggs"), dates: { exp: "2026-12-20", bought: undefined } });
    expect(set).toContain("- 2 Eggs :exp[2026-12-20]");
  });
});

describe("containers inside a document", () => {
  const doc = [
    "# Home",
    "```md",
    ":::pantry",
    "- not real",
    ":::",
    "```",
    ':::pantry{name="Upstairs"}',
    "- Eggs",
    ":::",
    ":::pantry",
    ":::",
  ].join("\n");

  it("finds real containers, never ones in code", () => {
    const blocks = findBlocks(doc, "pantry");
    expect(blocks.map((block) => [block.open, block.close, block.body])).toEqual([
      [6, 8, "- Eggs"],
      [9, 10, ""],
    ]);
    expect(blocks[0].attributes).toEqual({ name: "Upstairs" });
  });

  it("rewrites one container's body and leaves the rest", () => {
    const next = updateBlockBody(doc, "pantry", 1, () => "- Rice");
    expect(next.split("\n").slice(9)).toEqual([":::pantry", "- Rice", ":::"]);
    expect(updateBlockBody(doc, "pantry", 0, (current) => current)).toBe(doc);
  });

  it("parses quoted and bare attributes", () => {
    expect(parseAttributes(`name="Dans' kitchen" serves=6 note='a b'`)).toEqual({ name: "Dans' kitchen", serves: "6", note: "a b" });
  });
});

describe("kitchens", () => {
  const sources = [
    { documentId: "11111111-1111-4111-8111-111111111111", title: "Home", path: "Food/Home", markdown: ":::pantry\n- Eggs\n:::", canEdit: true },
    { documentId: "22222222-2222-4222-8222-222222222222", title: "Cabin", path: "Food/Cabin", markdown: ':::pantry{name="The cabin"}\n- Rice\n:::\n:::pantry\n:::', canEdit: false },
    { documentId: "33333333-3333-4333-8333-333333333333", title: "Notes", path: "Notes", markdown: "No pantry here", canEdit: true },
  ];

  it("names kitchens by attribute, else title, whatever they are called", () => {
    const kitchens = kitchensIn(sources);
    expect(kitchens.map((kitchen) => [kitchen.id, kitchen.name])).toEqual([
      ["11111111-1111-4111-8111-111111111111", "Home"],
      ["22222222-2222-4222-8222-222222222222", "The cabin"],
      ["22222222-2222-4222-8222-222222222222#1", "Cabin 2"],
    ]);
  });

  it("resolves a kitchen by id, name or prefix, else the current one", () => {
    const kitchens = kitchensIn(sources);
    expect(resolveKitchen(kitchens, "the cabin", null)?.name).toBe("The cabin");
    expect(resolveKitchen(kitchens, "ho", null)?.name).toBe("Home");
    expect(resolveKitchen(kitchens, null, "22222222-2222-4222-8222-222222222222#1")?.name).toBe("Cabin 2");
    expect(resolveKitchen(kitchens, null, null)).toBeNull();
    expect(resolveKitchen(kitchens.slice(0, 1), null, null)?.name).toBe("Home");
  });
});
