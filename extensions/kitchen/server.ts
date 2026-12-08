import "server-only";

import { z } from "zod";

import { todayDayKey } from "@/lib/extension-api/dates";
import { defineServer, type ExtensionAgentActionContext } from "@/lib/extension-api/server";

import { updateBlockBody } from "./lib/blocks";
import { type Freshness } from "./lib/freshness";
import { elsewhere, kitchensIn, resolveKitchen, stockOf, useSoonOf, type Kitchen, type StockEntry } from "./lib/kitchens";
import { applyPantryOp, draftForOtherKitchen, findItem, refOf, type PantryOp } from "./lib/ops";
import { groupBatches, normalizeName, parseItemLine, type PantryAmount, type PantryItem } from "./lib/pantry";
import { parseQuickAdd } from "./lib/quick-add";
import { rankRecipes, recipesIn } from "./lib/recipes";
import { NEW_RULES_DOC, RULES_TITLE, parseRules, rememberMatch, type ParsedRules } from "./lib/rules";
import manifest, { kitchenSettingsSchema } from "./manifest";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const todayInput = day.optional().describe("The user's local date, YYYY-MM-DD. Defaults to the server's date.");
const kitchenInput = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .optional()
  .describe("Kitchen name or id from listKitchens. Omit for the user's current kitchen.");

function settingsOf(context: ExtensionAgentActionContext) {
  return kitchenSettingsSchema.parse(context.settings ?? {});
}

type FoodDocument = Awaited<ReturnType<NonNullable<NonNullable<ExtensionAgentActionContext["documents"]>["listWithMarkdown"]>>>[number];

/** Every document in the food folder (or everywhere), with its Markdown. */
async function loadDocuments(context: ExtensionAgentActionContext): Promise<FoodDocument[]> {
  const list = context.documents?.listWithMarkdown;
  if (!list) throw new Error("Document read access is required.");
  const settings = settingsOf(context);
  return list(settings.folderId ? { folder: settings.folderId } : {});
}

async function loadKitchens(context: ExtensionAgentActionContext): Promise<Kitchen[]> {
  return kitchensIn(await loadDocuments(context));
}

/** The `.kitchen` rules note: one the user can edit first. */
function rulesDocumentIn(documents: readonly FoodDocument[]): FoodDocument | null {
  const notes = documents.filter((document) => document.title.trim().toLowerCase() === RULES_TITLE);
  return notes.find((document) => document.canEdit) ?? notes[0] ?? null;
}

function rulesIn(documents: readonly FoodDocument[]): ParsedRules {
  return parseRules(rulesDocumentIn(documents)?.markdown ?? null);
}

function requireKitchen(kitchens: Kitchen[], ref: string | undefined, current: string | null): Kitchen {
  const kitchen = resolveKitchen(kitchens, ref, current);
  if (kitchen) return kitchen;
  const names = kitchens.map((entry) => entry.name).join(", ") || "none yet";
  throw new Error(
    ref
      ? `No kitchen called "${ref}". Kitchens: ${names}.`
      : `Which kitchen? Pass one of: ${names} (or set the current kitchen with setCurrentKitchen).`,
  );
}

function amountText(amount: PantryAmount): string | null {
  switch (amount.kind) {
    case "count":
      return amount.size ? `${amount.count} × ${amount.size.value} ${amount.size.unit}` : String(amount.count);
    case "measure":
      return `${amount.value} ${amount.unit}`;
    case "level":
      return amount.level;
    case "none":
      return null;
  }
}

function describeEntry({ item, freshness }: StockEntry) {
  return {
    name: item.name,
    members: item.members ?? undefined,
    location: item.location,
    amount: amountText(item.amount),
    out: item.out,
    onShoppingList: item.buy,
    dates: item.dates,
    freshness: describeFreshness(freshness),
    note: item.note ?? undefined,
  };
}

function describeFreshness(freshness: Freshness) {
  return {
    state: freshness.state,
    useBy: freshness.useBy,
    daysLeft: freshness.daysLeft,
    estimated: freshness.estimated,
  };
}

/** The item a change names: exact name first, then a containing name; oldest batch first. */
function findByName(kitchen: Kitchen, name: string, preferOut = false): PantryItem | null {
  const key = normalizeName(name);
  const batches = groupBatches(kitchen.pantry.items).flat();
  const pool = preferOut ? [...batches].sort((a, b) => Number(b.out) - Number(a.out)) : [...batches].sort((a, b) => Number(a.out) - Number(b.out));
  return (
    pool.find((item) => normalizeName(item.name) === key) ??
    pool.find((item) => item.members?.some((member) => normalizeName(member) === key)) ??
    pool.find((item) => normalizeName(item.name).includes(key) || key.includes(normalizeName(item.name))) ??
    null
  );
}

function parseAmount(text: string): PantryAmount | null {
  const level = text.trim().toLowerCase();
  if (level === "full" || level === "half" || level === "low") return { kind: "level", level };
  const parsed = parseItemLine(`- ${text.trim()} x`, 0, null);
  return parsed && parsed.amount.kind !== "none" ? parsed.amount : null;
}

async function writeKitchen(
  context: ExtensionAgentActionContext,
  kitchen: Kitchen,
  update: (body: string) => string,
): Promise<boolean> {
  const write = context.documents?.update;
  if (!write) throw new Error("Document write access is required.");
  if (!kitchen.canEdit) throw new Error(`You cannot edit ${kitchen.name}.`);
  const { changed } = await write(kitchen.documentId, (markdown) =>
    updateBlockBody(markdown, "pantry", kitchen.index, update),
  );
  return changed;
}

const changeSchema = z.object({
  item: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe('The item\'s name. For "add", free text with an optional amount and dates: "12 eggs exp dec 20".'),
  action: z
    .enum(["add", "use", "set", "out", "toss", "open", "restock", "move", "buy", "unbuy", "remove"])
    .describe(
      "add: new stock (restocks an item that is out); use: one less, or `by` less; set: replace the amount; out/toss: none left (toss = thrown away); open: mark opened today; restock: back in stock; move: to `location` or `toKitchen`; buy/unbuy: shopping list; remove: delete the line.",
    ),
  amount: z.string().trim().max(40).optional().describe('For add/set/restock: "12", "900g", "2x400g", "half", "low".'),
  by: z.number().positive().max(100000).optional().describe("For use: how much, in the item's own unit."),
  location: z.string().trim().min(1).max(60).optional().describe("For add/move: Fridge, Freezer, Shelf, or any heading the kitchen has."),
  toKitchen: z.string().trim().min(1).max(200).optional().describe("For move: another kitchen."),
  bought: day.optional().describe("For add/restock: when it was bought, if not today."),
  exp: day.optional().describe("For add: a printed expiry date."),
});

type Change = z.infer<typeof changeSchema>;

/** One change as a pantry op on `kitchen`, or a message saying why not. */
function opFor(kitchen: Kitchen, change: Change, today: string): PantryOp | string {
  if (change.action === "add") {
    const text = [change.amount, change.item].filter(Boolean).join(" ");
    const [entry] = parseQuickAdd(text, today, {
      locations: kitchen.pantry.locations.map((location) => location.name),
      items: kitchen.pantry.items,
    });
    if (!entry) return `Could not read "${change.item}".`;
    const outItem = findByName(kitchen, entry.draft.name, true);
    if (outItem?.out && !change.location) {
      return { op: "restock", ref: refOf(outItem), today, bought: change.bought };
    }
    const dates = { ...entry.draft.dates, ...(change.bought ? { bought: change.bought } : {}), ...(change.exp ? { exp: change.exp } : {}) };
    return { op: "add", location: change.location ?? entry.location, drafts: [{ ...entry.draft, dates }] };
  }

  const item = findByName(kitchen, change.item, change.action === "restock" || change.action === "unbuy");
  if (!item) return `${kitchen.name} has no "${change.item}".`;
  const ref = refOf(item);

  switch (change.action) {
    case "use":
      return { op: "use", ref, by: change.by };
    case "set": {
      const amount = change.amount ? parseAmount(change.amount) : null;
      return amount ? { op: "setAmount", ref, amount } : `Could not read the amount "${change.amount ?? ""}".`;
    }
    case "out":
    case "toss":
      return { op: "out", ref };
    case "open":
      return { op: "setDates", ref, dates: { opened: today } };
    case "restock":
      return { op: "restock", ref, today, bought: change.bought };
    case "move":
      return change.location ? { op: "move", ref, location: change.location, today } : "Say where to move it.";
    case "buy":
      return { op: "setBuy", ref, buy: true };
    case "unbuy":
      return { op: "setBuy", ref, buy: false };
    case "remove":
      return { op: "remove", ref };
  }
}

async function moveAcross(
  context: ExtensionAgentActionContext,
  kitchens: Kitchen[],
  from: Kitchen,
  item: PantryItem,
  toRef: string,
): Promise<string> {
  const to = requireKitchen(kitchens, toRef, null);
  if (to.id === from.id) return `${item.name} is already in ${from.name}.`;
  const location = item.location ?? "Shelf";
  // Add to the destination first: a failure there leaves the item where it was.
  await writeKitchen(context, to, (body) =>
    applyPantryOp(body, { op: "add", location, drafts: [draftForOtherKitchen(item)] }),
  );
  await writeKitchen(context, from, (body) => applyPantryOp(body, { op: "remove", ref: refOf(item) }));
  return `Moved ${item.name} from ${from.name} to ${to.name}.`;
}

export default defineServer(manifest, {
  actions: [
    {
      id: "vault.kitchen.listKitchens",
      title: "List kitchens",
      description:
        "Every kitchen (pantry) the user has, with counts of items, items to use soon and the shopping list, and which one is current (where the user is cooking now).",
      scope: "workspace",
      mutates: false,
      permissions: ["document:read"],
      input: z.object({ today: todayInput }),
      async handler(input, context) {
        const { today = todayDayKey() } = input as { today?: string };
        const documents = await loadDocuments(context);
        const kitchens = kitchensIn(documents);
        const { shelfLife } = rulesIn(documents);
        const current = resolveKitchen(kitchens, null, settingsOf(context).currentKitchen);
        const data = kitchens.map((kitchen) => {
          const stock = stockOf(kitchen, today, shelfLife);
          return {
            id: kitchen.id,
            name: kitchen.name,
            path: kitchen.path,
            current: kitchen.id === current?.id,
            canEdit: kitchen.canEdit,
            locations: kitchen.pantry.locations.map((location) => location.name),
            items: stock.filter((entry) => !entry.item.out).length,
            useSoon: useSoonOf(stock).length,
            toBuy: kitchen.pantry.items.filter((item) => item.buy).length,
          };
        });
        return { data: { kitchens: data }, message: `${data.length} kitchen(s).` };
      },
    },
    {
      id: "vault.kitchen.getStock",
      title: "Get a kitchen's stock",
      description:
        "What a kitchen holds: each item's location, amount, dates and freshness (state fresh/soon/today/check/past/none, use-by day, days left, whether the date is an estimate). Out-of-stock items are included only when asked.",
      scope: "workspace",
      mutates: false,
      permissions: ["document:read"],
      input: z.object({
        kitchen: kitchenInput,
        location: z.string().trim().min(1).max(60).optional(),
        includeOut: z.boolean().default(false),
        today: todayInput,
      }),
      async handler(input, context) {
        const args = input as { kitchen?: string; location?: string; includeOut: boolean; today?: string };
        const today = args.today ?? todayDayKey();
        const documents = await loadDocuments(context);
        const kitchens = kitchensIn(documents);
        const kitchen = requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen);
        const location = args.location ? normalizeName(args.location) : null;
        const items = stockOf(kitchen, today, rulesIn(documents).shelfLife)
          .filter((entry) => args.includeOut || !entry.item.out)
          .filter((entry) => !location || normalizeName(entry.item.location ?? "") === location)
          .map(describeEntry);
        return { data: { kitchen: kitchen.name, today, items }, message: `${items.length} item(s) in ${kitchen.name}.` };
      },
    },
    {
      id: "vault.kitchen.useSoon",
      title: "What to use soon",
      description:
        "Items that should be used first, most urgent first: past a printed date, past an estimate (check it), due today, or close. Call this before suggesting meals. Omit kitchen for the current one; pass all: true for every kitchen.",
      scope: "workspace",
      mutates: false,
      permissions: ["document:read"],
      input: z.object({ kitchen: kitchenInput, all: z.boolean().default(false), today: todayInput }),
      async handler(input, context) {
        const args = input as { kitchen?: string; all: boolean; today?: string };
        const today = args.today ?? todayDayKey();
        const documents = await loadDocuments(context);
        const kitchens = kitchensIn(documents);
        const { shelfLife } = rulesIn(documents);
        const chosen = args.all ? kitchens : [requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen)];
        const data = chosen.map((kitchen) => ({
          kitchen: kitchen.name,
          items: useSoonOf(stockOf(kitchen, today, shelfLife)).map(describeEntry),
        }));
        const total = data.reduce((sum, entry) => sum + entry.items.length, 0);
        return { data: { today, kitchens: data }, message: `${total} item(s) to use soon.` };
      },
    },
    {
      id: "vault.kitchen.shoppingList",
      title: "Get a shopping list",
      description:
        "Items on a kitchen's shopping list, each with any other kitchen that already has it (so it is not bought twice).",
      scope: "workspace",
      mutates: false,
      permissions: ["document:read"],
      input: z.object({ kitchen: kitchenInput, all: z.boolean().default(false) }),
      async handler(input, context) {
        const args = input as { kitchen?: string; all: boolean };
        const kitchens = await loadKitchens(context);
        const chosen = args.all ? kitchens : [requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen)];
        const data = chosen.map((kitchen) => ({
          kitchen: kitchen.name,
          items: kitchen.pantry.items
            .filter((item) => item.buy)
            .map((item) => ({
              name: item.name,
              location: item.location,
              elsewhere: elsewhere(kitchens, kitchen.id, item.name).map((entry) => entry.kitchen.name),
            })),
        }));
        return { data: { kitchens: data } };
      },
    },
    {
      id: "vault.kitchen.adjustStock",
      title: "Change a kitchen's stock",
      description:
        "Apply one or more changes to a kitchen in one call: add groceries, use things up, mark them out or tossed, open, restock, move (to another location or kitchen), or put them on the shopping list. Items are found by name; the oldest batch is used first. New items get today's date as their bought date unless `bought` says otherwise.",
      scope: "workspace",
      mutates: true,
      permissions: ["document:read", "document:write"],
      input: z.object({ kitchen: kitchenInput, today: todayInput, changes: z.array(changeSchema).min(1).max(50) }),
      async handler(input, context) {
        const args = input as { kitchen?: string; today?: string; changes: Change[] };
        const today = args.today ?? todayDayKey();
        let kitchens = await loadKitchens(context);
        const kitchenRef = requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen).id;
        const results: string[] = [];

        for (const change of args.changes) {
          // Re-read after every write: each change sees the one before it.
          const kitchen = requireKitchen(kitchens, kitchenRef, null);
          if (change.action === "move" && change.toKitchen) {
            const item = findByName(kitchen, change.item);
            results.push(item ? await moveAcross(context, kitchens, kitchen, item, change.toKitchen) : `${kitchen.name} has no "${change.item}".`);
          } else {
            const op = opFor(kitchen, change, today);
            if (typeof op === "string") {
              results.push(op);
              continue;
            }
            const changed = await writeKitchen(context, kitchen, (body) => applyPantryOp(body, op));
            results.push(changed ? `${change.action}: ${change.item}` : `No change for "${change.item}".`);
          }
          kitchens = await loadKitchens(context);
        }

        return { data: { results }, message: results.join("\n") };
      },
    },
    {
      id: "vault.kitchen.setCurrentKitchen",
      title: "Set the current kitchen",
      description: "Record which kitchen the user is cooking in now; other kitchen actions default to it.",
      scope: "workspace",
      mutates: true,
      permissions: ["document:read"],
      input: z.object({ kitchen: z.string().trim().min(1).max(200) }),
      async handler(input, context) {
        const { kitchen: ref } = input as { kitchen: string };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, ref, null);
        if (!context.updateSettings) throw new Error("Settings cannot be changed here.");
        await context.updateSettings({ currentKitchen: kitchen.id });
        return { data: { current: kitchen.id, name: kitchen.name }, message: `Now cooking at ${kitchen.name}.` };
      },
    },
    {
      id: "vault.kitchen.matchRecipes",
      title: "Recipes for a kitchen",
      description:
        "Recipes (documents with an ingredient card) ranked for a kitchen: how many ingredients it has, which are missing, likely substitutes to confirm with the user, and which use-soon items each recipe uses. Call useSoon first, then this, before suggesting meals.",
      scope: "workspace",
      mutates: false,
      permissions: ["document:read"],
      input: z.object({
        kitchen: kitchenInput,
        limit: z.number().int().min(1).max(50).default(10),
        today: todayInput,
      }),
      async handler(input, context) {
        const args = input as { kitchen?: string; limit: number; today?: string };
        const today = args.today ?? todayDayKey();
        const documents = await loadDocuments(context);
        const kitchens = kitchensIn(documents);
        const kitchen = requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen);
        const rules = rulesIn(documents);
        const ranked = rankRecipes(recipesIn(documents), kitchen.pantry.items, rules, today, rules.shelfLife);
        const recipes = ranked.slice(0, args.limit).map((entry) => ({
          documentId: entry.recipe.documentId,
          title: entry.recipe.title,
          path: entry.recipe.path,
          serves: entry.recipe.attributes.serves ?? undefined,
          time: entry.recipe.attributes.time ?? undefined,
          have: entry.coverage.covered,
          needed: entry.coverage.needed,
          missing: entry.missing,
          maybe: entry.maybe,
          usesSoon: entry.usesSoon,
        }));
        return {
          data: { kitchen: kitchen.name, today, recipes, total: ranked.length },
          message: `${ranked.length} recipe(s) with ingredient cards, ranked for ${kitchen.name}.`,
        };
      },
    },
    {
      id: "vault.kitchen.addToShoppingList",
      title: "Add to a shopping list",
      description:
        "Puts items on a kitchen's shopping list by name. Items the kitchen already has a line for are marked to buy; new names get a line of their own, marked out and to buy.",
      scope: "workspace",
      mutates: true,
      permissions: ["document:read", "document:write"],
      input: z.object({
        kitchen: kitchenInput,
        items: z.array(z.string().trim().min(1).max(200)).min(1).max(60),
      }),
      async handler(input, context) {
        const args = input as { kitchen?: string; items: string[] };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen);
        const changed = await writeKitchen(context, kitchen, (body) => applyPantryOp(body, { op: "list", names: args.items }));
        return {
          data: { kitchen: kitchen.name, items: args.items },
          message: changed ? `Added ${args.items.length} item(s) to ${kitchen.name}'s list.` : `Already on ${kitchen.name}'s list.`,
        };
      },
    },
    {
      id: "vault.kitchen.rememberMatch",
      title: "Remember an ingredient match",
      description:
        "Records in the kitchen rules note (`.kitchen`) that a recipe's ingredient is (same: true) or is not (same: false) a pantry item, so recipe cards and matchRecipes decide that way from then on. Use it when the user confirms or rejects a suggested substitute.",
      scope: "workspace",
      mutates: true,
      permissions: ["document:read", "document:write"],
      input: z.object({
        ingredient: z.string().trim().min(1).max(200).describe('The recipe\'s name for it: "sharp cheddar".'),
        pantryItem: z.string().trim().min(1).max(200).describe('The pantry\'s name: "Shredded cheese".'),
        same: z.boolean(),
      }),
      async handler(input, context) {
        const args = input as { ingredient: string; pantryItem: string; same: boolean };
        const documents = context.documents;
        if (!documents?.update || !documents.create) throw new Error("Document write access is required.");
        const note = rulesDocumentIn(await loadDocuments(context));
        if (note && !note.canEdit) throw new Error("You cannot edit the kitchen rules note.");
        const noteId = note
          ? note.documentId
          : (
              await documents.create({
                title: RULES_TITLE,
                markdown: NEW_RULES_DOC,
                folderIds: [settingsOf(context).folderId],
              })
            ).documentId;
        await documents.update(noteId, (markdown) => rememberMatch(markdown, args.ingredient, args.pantryItem, args.same));
        return {
          data: { rulesDocumentId: noteId },
          message: args.same
            ? `${args.ingredient} now counts as ${args.pantryItem}.`
            : `${args.ingredient} will not be matched to ${args.pantryItem}.`,
        };
      },
    },
    {
      id: "vault.kitchen.recipeContext",
      title: "Ingredient card context",
      description: "For the ingredient card: every kitchen's pantry, the current kitchen and the rules note.",
      scope: "workspace",
      mutates: false,
      agent: false,
      permissions: ["document:read"],
      input: z.object({}),
      async handler(_input, context) {
        const documents = await loadDocuments(context);
        const kitchens = kitchensIn(documents);
        const current = resolveKitchen(kitchens, null, settingsOf(context).currentKitchen);
        const rules = rulesIn(documents);
        return {
          data: {
            current: current?.id ?? null,
            kitchens: kitchens.map((kitchen) => ({
              id: kitchen.id,
              name: kitchen.name,
              canEdit: kitchen.canEdit,
              body: kitchen.pantry.lines.join("\n"),
            })),
            rules: { staples: rules.staples, aliases: rules.aliases, rejected: rules.rejected },
            shelfLife: rules.shelfLife,
          },
        };
      },
    },
    {
      id: "vault.kitchen.widgetContext",
      title: "Kitchen widget context",
      description: "For the pantry widget: the other kitchens, the current one, and which items they hold.",
      scope: "workspace",
      mutates: false,
      agent: false,
      permissions: ["document:read"],
      input: z.object({ documentId: z.string().uuid().optional(), index: z.number().int().min(0).default(0) }),
      async handler(input, context) {
        const args = input as { documentId?: string; index: number };
        const documents = await loadDocuments(context);
        const kitchens = kitchensIn(documents);
        const current = resolveKitchen(kitchens, null, settingsOf(context).currentKitchen);
        const self = kitchens.find((kitchen) => kitchen.documentId === args.documentId && kitchen.index === args.index);
        const others = kitchens.filter((kitchen) => kitchen.id !== self?.id);
        return {
          data: {
            self: self ? { id: self.id, name: self.name } : null,
            current: current?.id ?? null,
            shelfLife: rulesIn(documents).shelfLife,
            kitchens: others.map((kitchen) => ({
              id: kitchen.id,
              name: kitchen.name,
              canEdit: kitchen.canEdit,
              items: kitchen.pantry.items.filter((item) => !item.out).map((item) => item.name).concat(
                kitchen.pantry.items.flatMap((item) => (!item.out && item.members ? item.members : [])),
              ),
            })),
          },
        };
      },
    },
    {
      id: "vault.kitchen.moveToKitchen",
      title: "Move an item to another kitchen",
      description: "Moves one pantry line from this kitchen to another, for carrying things between homes.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({
        documentId: z.string().uuid(),
        index: z.number().int().min(0).default(0),
        ref: z.object({ line: z.number().int().min(0), raw: z.string().max(2000) }),
        toKitchen: z.string().min(1).max(200),
      }),
      async handler(input, context) {
        const args = input as { documentId: string; index: number; ref: { line: number; raw: string }; toKitchen: string };
        const kitchens = await loadKitchens(context);
        const from = kitchens.find((kitchen) => kitchen.documentId === args.documentId && kitchen.index === args.index);
        if (!from) throw new Error("This pantry was not found.");
        const blockBody = from.pantry.lines.join("\n");
        const item = findItem(blockBody, args.ref);
        if (!item) throw new Error("That item has changed; try again.");
        const message = await moveAcross(context, kitchens, from, item, args.toKitchen);
        return { message };
      },
    },
  ],
});
