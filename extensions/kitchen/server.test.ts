import { describe, expect, it, vi } from "vitest";

import type { ExtensionAgentActionContext } from "@/lib/extension-api/server";

import server from "./server";

/**
 * The shopping actions against an in-memory pair of documents
 * (docs/33_KITCHEN_POLISH_PLAN.md §4.6): they read and write the same lines as
 * the pantry widget, and To-buy lines are never stock.
 */
const HOME = "11111111-1111-4111-8111-111111111111";
const AWAY = "22222222-2222-4222-8222-222222222222";
const today = "2026-12-11";

function setup(options: { canEdit?: boolean } = {}) {
  const docs = new Map<string, { title: string; markdown: string; canEdit: boolean }>([
    [
      HOME,
      {
        title: "Home",
        canEdit: options.canEdit ?? true,
        markdown: [
          "# Home",
          ":::pantry",
          "### Fridge",
          "- 6 Eggs",
          "- Mayo :level[low] :buy",
          "### Pantry",
          "- Cucumber :out :buy",
          "",
          "### To buy",
          "- 2lb Ground beef — for sauce",
          "- Lemons :got",
          ":::",
        ].join("\n"),
      },
    ],
    [AWAY, { title: "Away", canEdit: true, markdown: ":::pantry\n### Shelf\n- Lemons\n:::" }],
  ]);
  let settings: Record<string, unknown> = { currentKitchen: HOME };
  const update = vi.fn(async (documentId: string, change: (markdown: string) => string) => {
    const doc = docs.get(documentId)!;
    if (!doc.canEdit) throw new Error("Cannot edit");
    const next = change(doc.markdown);
    const changed = next !== doc.markdown;
    doc.markdown = next;
    return { changed };
  });
  const context = (): ExtensionAgentActionContext => ({
    user: { id: "owner" },
    settings,
    updateSettings: async (patch) => {
      settings = { ...settings, ...patch };
      return settings;
    },
    documents: {
      listByTag: async () => [],
      listWithMarkdown: async () =>
        [...docs].map(([documentId, doc]) => ({ documentId, title: doc.title, folderPath: "Food", path: `Food/${doc.title}`, markdown: doc.markdown, canEdit: doc.canEdit })),
      update,
    },
  });
  return { docs, context, update, settings: () => settings };
}

function action(id: string) {
  const found = server.actions.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  return found;
}

async function run(id: string, input: unknown, context: ExtensionAgentActionContext) {
  const found = action(id);
  return found.handler(found.input.parse(input), context);
}

describe("the shopping actions", () => {
  it("shoppingList returns stock to restock and To-buy lines, with amounts, notes and ticks", async () => {
    const { context } = setup();
    const result = (await run("vault.kitchen.shoppingList", {}, context())) as {
      data: { kitchens: Array<{ kitchen: string; items: Array<Record<string, unknown>> }> };
    };
    expect(result.data.kitchens[0].items).toEqual([
      { name: "Mayo", kind: "restock", location: "Fridge", amount: null, note: null, ticked: false, elsewhere: [] },
      { name: "Cucumber", kind: "restock", location: "Pantry", amount: null, note: null, ticked: false, elsewhere: [] },
      { name: "Ground beef", kind: "new", location: null, amount: "2 lb", note: "for sauce", ticked: false, elsewhere: [] },
      { name: "Lemons", kind: "new", location: null, amount: null, note: null, ticked: true, elsewhere: ["Away"] },
    ]);
  });

  it("getStock and listKitchens never count To-buy lines as stock", async () => {
    const { context } = setup();
    const stock = (await run("vault.kitchen.getStock", { includeOut: true, today }, context())) as { data: { items: Array<{ name: string }> } };
    expect(stock.data.items.map((item) => item.name)).toEqual(["Eggs", "Mayo", "Cucumber"]);
    const list = (await run("vault.kitchen.listKitchens", { today }, context())) as { data: { kitchens: Array<{ name: string; items: number; toBuy: number }> } };
    expect(list.data.kitchens.find((kitchen) => kitchen.name === "Home")).toMatchObject({ items: 2, toBuy: 3 });
  });

  it("addToShoppingList adds amounts under To buy and marks stock it knows", async () => {
    const { context, docs } = setup();
    await run(
      "vault.kitchen.addToShoppingList",
      { items: ["eggs", { name: "milk", amount: "2 L", note: "oat" }, "ground beef"] },
      context(),
    );
    const markdown = docs.get(HOME)!.markdown;
    expect(markdown).toContain("- 6 Eggs :buy");
    expect(markdown).toContain("- Lemons :got\n- 2L Milk — oat\n:::");
    expect(markdown.match(/Ground beef/g)).toHaveLength(1);
  });

  it("adjustStock buys what the kitchen never had, unbuys a To-buy line, and adds one into stock", async () => {
    const { context, docs } = setup();
    const result = await run(
      "vault.kitchen.adjustStock",
      {
        today,
        changes: [
          { item: "Paprika", action: "buy" },
          { item: "Ground beef", action: "unbuy" },
          { item: "Lemons", action: "add", amount: "3" },
        ],
      },
      context(),
    );
    const markdown = docs.get(HOME)!.markdown;
    expect(markdown).toContain("### To buy\n- Paprika\n:::");
    expect(markdown).not.toContain("Ground beef");
    // Lemons were on the list: put away (no place known, so on the shelf: an agent cannot be asked).
    expect(markdown).toContain(`### Pantry\n- Cucumber :out :buy\n- Lemons :bought[${today}]`);
    // ...and the agent is told where, and that it was a guess.
    expect((result as { message: string }).message).toContain("Lemons put away in Pantry: nothing said where it goes");
  });

  it("editPantry's put away never leaves a ticked line behind", async () => {
    const { context, docs } = setup();
    await run("vault.kitchen.editPantry", { documentId: HOME, ops: [{ op: "putAway", today }] }, context());
    const markdown = docs.get(HOME)!.markdown;
    expect(markdown).not.toContain(":got");
    expect(markdown).toContain(`- Lemons :bought[${today}]`);
  });

  it("shopTick writes :got through the permission-checked write, and refuses a reader", async () => {
    const { context, docs } = setup();
    const lines = docs.get(HOME)!.markdown.split("\n").slice(2, -1);
    const line = lines.indexOf("- 2lb Ground beef — for sauce");
    await run("vault.kitchen.shopTick", { kitchen: HOME, ref: { line, raw: lines[line] }, got: true }, context());
    expect(docs.get(HOME)!.markdown).toContain("- 2lb Ground beef :got — for sauce");

    const reader = setup({ canEdit: false });
    await expect(run("vault.kitchen.shopTick", { kitchen: HOME, ref: { line, raw: lines[line] }, got: true }, reader.context())).rejects.toThrow(
      "You cannot edit Home",
    );
    await expect(run("vault.kitchen.shopTick", { kitchen: HOME, ref: { line: 0, raw: "- Nope" }, got: true }, context())).rejects.toThrow("changed");
  });

  it("editPantry puts away and migrates from Read mode", async () => {
    const { context, docs } = setup();
    await run("vault.kitchen.editPantry", { documentId: HOME, ops: [{ op: "migrate" }, { op: "putAway", today, places: { lemons: "Fridge" } }] }, context());
    const markdown = docs.get(HOME)!.markdown;
    expect(markdown).toContain(`### Fridge\n- 6 Eggs\n- Mayo :level[low] :buy\n- Lemons :bought[${today}]`);
    expect(markdown).toContain("### To buy\n- 2lb Ground beef — for sauce\n- Cucumber\n:::");
  });

  it("dismissUndated keeps the user's not-sure names per kitchen", async () => {
    const harness = setup();
    await run("vault.kitchen.dismissUndated", { kitchen: HOME, names: ["Eggs", "Milk"] }, harness.context());
    await run("vault.kitchen.dismissUndated", { kitchen: HOME, names: ["Eggs", "Chives"] }, harness.context());
    expect(harness.settings().undatedSeen).toEqual({ [HOME]: ["eggs", "milk", "chives"] });
  });
});

describe("setting up the Food page", () => {
  const FOLDER = "33333333-3333-4333-8333-333333333333";

  /** A food folder holding `docs` (title → Markdown), each directly in it. */
  function food(docs: Record<string, string>, options: { folderId?: string | null } = {}) {
    const store = new Map(Object.entries(docs).map(([title, markdown], index) => [`doc-${index}`, { title, markdown }]));
    const created: Array<{ title: string; markdown: string; folderIds?: ReadonlyArray<string | null | undefined> }> = [];
    const context = (): ExtensionAgentActionContext => ({
      user: { id: "owner" },
      settings: { folderId: options.folderId === undefined ? FOLDER : options.folderId },
      documents: {
        listByTag: async () => [],
        listWithMarkdown: async (input) => {
          expect(input).toEqual({ folder: FOLDER, recursive: false });
          return [...store].map(([documentId, doc]) => ({ documentId, title: doc.title, folderPath: "Kitchen stuff", path: `Kitchen stuff/${doc.title}`, markdown: doc.markdown, canEdit: true }));
        },
        update: async (documentId, change) => {
          const doc = store.get(documentId)!;
          const next = change(doc.markdown);
          const changed = next !== doc.markdown;
          doc.markdown = next;
          return { changed };
        },
        create: async (input) => {
          created.push(input);
          const documentId = `new-${created.length}`;
          store.set(documentId, { title: input.title, markdown: input.markdown });
          return { documentId, title: input.title, path: `Kitchen stuff/${input.title}` };
        },
      },
    });
    return { store, created, context };
  }

  it("creates the hub, titled like the folder, when the folder has no document of that name", async () => {
    const harness = food({ Dans: ":::pantry\n### Fridge\n- Milk\n:::" });
    const status = (await run("vault.kitchen.foodPageStatus", {}, harness.context())) as { data: { offer: boolean; title: string | null } };
    expect(status.data).toEqual({ offer: true, title: "Kitchen stuff" });

    const result = (await run("vault.kitchen.setUpFoodPage", {}, harness.context())) as { message: string };
    expect(result.message).toBe("Created Kitchen stuff with the dashboard.");
    expect(harness.created).toHaveLength(1);
    expect(harness.created[0].title).toBe("Kitchen stuff");
    expect(harness.created[0].folderIds).toEqual([FOLDER]);
    // No heading: the document's title already says it.
    expect(harness.created[0].markdown.startsWith(":::kitchens\n")).toBe(true);

    // Now it is there: no second offer, and a second run changes nothing.
    const again = (await run("vault.kitchen.foodPageStatus", {}, harness.context())) as { data: { offer: boolean } };
    expect(again.data.offer).toBe(false);
    expect(((await run("vault.kitchen.setUpFoodPage", {}, harness.context())) as { message: string }).message).toBe("The Food page is already set up.");
    expect(harness.created).toHaveLength(1);
  });

  it("adds the dashboard under the hub's own text, and offers nothing without a food folder", async () => {
    const harness = food({ "Kitchen stuff": "# Kitchen stuff\n\nOur two homes.", Dans: ":::pantry\n:::" });
    await run("vault.kitchen.setUpFoodPage", {}, harness.context());
    expect(harness.created).toHaveLength(0);
    expect(harness.store.get("doc-0")!.markdown).toMatch(/^# Kitchen stuff\n\nOur two homes\.\n\n:::kitchens/);

    const none = food({}, { folderId: null });
    expect(((await run("vault.kitchen.foodPageStatus", {}, none.context())) as { data: { offer: boolean } }).data.offer).toBe(false);
    await expect(run("vault.kitchen.setUpFoodPage", {}, none.context())).rejects.toThrow("Choose your Food folder");
  });
});
