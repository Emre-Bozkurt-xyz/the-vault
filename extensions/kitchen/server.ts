import "server-only";

import { z } from "zod";

import { todayDayKey } from "@/lib/extension-api/dates";
import { defineServer, type ExtensionAgentActionContext } from "@/lib/extension-api/server";

import { expiryEvents } from "./lib/agenda";
import { updateBlockAttributes, updateBlockBody } from "./lib/blocks";
import { cookPlan, leftoverName } from "./lib/cook";
import { buildDashboard, NEW_DASHBOARD } from "./lib/dashboard";
import { storageOf, type Freshness } from "./lib/freshness";
import { ideasFor } from "./lib/ideas";
import { recipeFolder, recipeMarkdown, type RecipeDraft } from "./lib/save-recipe";
import { elsewhere, kitchensIn, resolveKitchen, stockOf, useSoonOf, type Kitchen, type StockEntry } from "./lib/kitchens";
import { applyPantryOp, draftForOtherKitchen, findItem, putAwayPlace, refOf, type PantryOp } from "./lib/ops";
import { amountWords, groupBatches, normalizeName, parseItemLine, type PantryAmount, type PantryItem } from "./lib/pantry";
import { parseQuickAdd } from "./lib/quick-add";
import { coverageOf, rankRecipes, recipesIn, type Recipe } from "./lib/recipes";
import { cardIndexOf, stepsForCard } from "./lib/steps";
import {
  NEW_RULES_DOC,
  RULES_TITLE,
  logWaste,
  parseRules,
  parseWaste,
  rememberMatch,
  unlogWaste,
  wasteSummary,
  type ParsedRules,
  type WasteEntry,
} from "./lib/rules";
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

/** Changes the rules note, creating it in the food folder first when there is none. */
async function updateRulesNote(
  context: ExtensionAgentActionContext,
  update: (markdown: string) => string,
  documents?: readonly FoodDocument[],
): Promise<string> {
  const access = context.documents;
  if (!access?.update || !access.create) throw new Error("Document write access is required.");
  const note = rulesDocumentIn(documents ?? (await loadDocuments(context)));
  if (note && !note.canEdit) throw new Error("You cannot edit the kitchen rules note.");
  const noteId = note
    ? note.documentId
    : (await access.create({ title: RULES_TITLE, markdown: NEW_RULES_DOC, folderIds: [settingsOf(context).folderId] }))
        .documentId;
  await access.update(noteId, update);
  return noteId;
}

/**
 * Logs tossed things in the rules note (or takes them back, for Undo). A
 * failed log never fails the toss itself: the pantry change is what matters.
 */
async function recordWaste(context: ExtensionAgentActionContext, entries: readonly WasteEntry[], undo = false): Promise<boolean> {
  if (entries.length === 0) return false;
  try {
    await updateRulesNote(context, (markdown) =>
      undo ? entries.reduce((text, entry) => unlogWaste(text, entry), markdown) : logWaste(markdown, entries),
    );
    return true;
  } catch (error) {
    console.warn("Kitchen: could not update the waste log", error);
    return false;
  }
}

const wasteEntrySchema = z.object({ day, name: z.string().trim().min(1).max(200), kitchen: z.string().trim().max(200) });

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
    case "measure":
      return amountWords(amount);
    case "level":
      return amount.level;
    case "none":
      return null;
  }
}

/** A stock row for an agent. A pantry has dozens, so only what is so is said. */
function describeEntry({ item, freshness }: StockEntry) {
  return {
    name: item.name,
    members: item.members ?? undefined,
    location: item.location,
    amount: amountText(item.amount),
    ...(item.out ? { out: true } : {}),
    ...(item.buy ? { onShoppingList: true } : {}),
    ...(item.buy && item.got ? { ticked: true } : {}),
    ...(Object.keys(item.dates).length > 0 ? { dates: item.dates } : {}),
    ...(freshness.state === "none" ? {} : { freshness: describeFreshness(freshness) }),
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

const amountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({
    kind: z.literal("count"),
    count: z.number().min(0).max(100000),
    size: z.object({ value: z.number().positive().max(1000000), unit: z.string().min(1).max(10) }).nullable(),
  }),
  z.object({ kind: z.literal("measure"), value: z.number().min(0).max(10000000), unit: z.string().min(1).max(10) }),
  z.object({ kind: z.literal("level"), level: z.enum(["full", "half", "low"]) }),
]);

const refSchema = z.object({ line: z.number().int().min(0), raw: z.string().max(2000) });

const name = z.string().trim().min(1).max(200);
const datesSchema = z
  .object({ bought: day, opened: day, exp: day, frozen: day, thawed: day })
  .partial();
const draftSchema = z.object({
  name,
  amount: amountSchema,
  dates: datesSchema,
  out: z.boolean(),
  buy: z.boolean(),
  note: z.string().max(500).nullable(),
  members: z.array(name).max(60).nullable(),
});

/** The widget's own ops (lib/ops.ts), for edits made outside the editor. */
const pantryOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), location: name, drafts: z.array(draftSchema).min(1).max(100) }),
  z.object({ op: z.literal("use"), ref: refSchema, by: z.number().positive().max(100000).optional() }),
  z.object({ op: z.literal("more"), ref: refSchema, by: z.number().positive().max(100000).optional() }),
  z.object({ op: z.literal("setAmount"), ref: refSchema, amount: amountSchema }),
  z.object({ op: z.literal("out"), ref: refSchema, buy: z.boolean().optional() }),
  z.object({ op: z.literal("restock"), ref: refSchema, today: day, bought: day.optional(), amount: amountSchema.optional() }),
  z.object({ op: z.literal("setBuy"), ref: refSchema, buy: z.boolean() }),
  z.object({ op: z.literal("setDates"), ref: refSchema, dates: datesSchema }),
  z.object({ op: z.literal("move"), ref: refSchema, location: name, today: day }),
  z.object({ op: z.literal("rename"), ref: refSchema, name, note: z.string().max(500).nullable().optional() }),
  z.object({ op: z.literal("setNote"), ref: refSchema, note: z.string().max(500).nullable() }),
  z.object({ op: z.literal("setMembers"), ref: refSchema, members: z.array(name).max(60) }),
  z.object({ op: z.literal("remove"), ref: refSchema }),
  z.object({ op: z.literal("list"), names: z.array(name).min(1).max(60) }),
  z.object({ op: z.literal("got"), ref: refSchema, got: z.boolean() }),
  z.object({ op: z.literal("editBuy"), ref: refSchema, text: z.string().trim().min(1).max(300) }),
  z.object({
    op: z.literal("putAway"),
    today: day,
    bought: day.optional(),
    places: z.record(z.string().max(200), name).optional(),
  }),
  z.object({ op: z.literal("migrate") }),
]);

type CookChange = { ref: { line: number; raw: string }; set: PantryAmount | null };

/** Where leftovers go: a location named for them, else a new "Leftovers" heading. */
function leftoversLocation(kitchen: Kitchen): string {
  const named = kitchen.pantry.locations.find((location) => /leftover/i.test(location.name));
  return named?.name ?? "Leftovers";
}

/**
 * Writes a cook to a kitchen in one change: each confirmed deduction (a new
 * amount, or null for used up), then the leftovers.
 */
async function writeCook(
  context: ExtensionAgentActionContext,
  kitchen: Kitchen,
  changes: readonly CookChange[],
  leftovers: { name: string; portions: number } | null,
  today: string,
): Promise<boolean> {
  const ops: PantryOp[] = changes.map((change) =>
    change.set === null || (change.set.kind === "count" && change.set.count === 0) || (change.set.kind === "measure" && change.set.value === 0)
      ? { op: "out", ref: change.ref }
      : { op: "setAmount", ref: change.ref, amount: change.set },
  );
  if (leftovers && leftovers.portions > 0) {
    ops.push({
      op: "add",
      location: leftoversLocation(kitchen),
      drafts: [
        {
          name: leftovers.name,
          amount: { kind: "count", count: leftovers.portions, size: null },
          dates: { bought: today },
          out: false,
          buy: false,
          note: null,
          members: null,
        },
      ],
    });
  }
  if (ops.length === 0) return false;
  return writeKitchen(context, kitchen, (body) => ops.reduce((text, op) => applyPantryOp(text, op), body));
}

/**
 * Records a cook on the recipe's card (`made=3 last=2026-12-08` on its opening
 * line), so the card and agents can say "made 3 times". Skipped quietly when
 * the user cannot edit the recipe.
 */
async function logCook(
  context: ExtensionAgentActionContext,
  documentId: string,
  match: { body: string } | { index: number },
  today: string,
): Promise<boolean> {
  const update = context.documents?.update;
  if (!update) return false;
  try {
    const { changed } = await update(documentId, (markdown) => {
      const index = "index" in match ? match.index : cardIndexOf(markdown, match.body);
      if (index < 0) return markdown;
      return updateBlockAttributes(markdown, "ingredients", index, (attributes) => ({
        ...attributes,
        made: String((Number.parseInt(attributes.made ?? "", 10) || 0) + 1),
        last: today,
      }));
    });
    return changed;
  } catch {
    return false;
  }
}

function findRecipe(recipes: readonly Recipe[], ref: string): Recipe | null {
  const key = normalizeName(ref);
  return (
    recipes.find((recipe) => recipe.documentId === ref) ??
    recipes.find((recipe) => normalizeName(recipe.title) === key) ??
    recipes.find((recipe) => normalizeName(recipe.title).includes(key) && key.length >= 3) ??
    null
  );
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
      "add: new stock (restocks an item that is out, or puts away one from the To buy list); use: one less, or `by` less; set: replace the amount; out/toss: none left (toss = thrown away); open: mark opened today; restock: back in stock; move: to `location` or `toKitchen`; buy/unbuy: shopping list (buy for something not in the kitchen adds it to To buy, with `amount`; unbuy takes a To-buy line off); remove: delete the line.",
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
      // A To-buy line is put away; a line that ran out is back, with the amount given.
      const amount = entry.draft.amount.kind !== "none" ? { amount: entry.draft.amount } : {};
      return { op: "restock", ref: refOf(outItem), today, bought: change.bought, ...amount };
    }
    const dates = { ...entry.draft.dates, ...(change.bought ? { bought: change.bought } : {}), ...(change.exp ? { exp: change.exp } : {}) };
    return { op: "add", location: change.location ?? entry.location, drafts: [{ ...entry.draft, dates }] };
  }

  const item = findByName(kitchen, change.item, change.action === "restock" || change.action === "unbuy");
  // Something the kitchen has never had goes under To buy.
  if (!item && change.action === "buy") return { op: "list", names: [[change.amount, change.item].filter(Boolean).join(" ")] };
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

/**
 * What an agent is told when a change put a To-buy line away: where it went,
 * and when nothing said where it belongs (`putAwayPlace`), that it was a guess.
 */
function putAwayNote(kitchen: Kitchen, op: PantryOp): string | null {
  if (op.op !== "restock") return null;
  const body = kitchen.pantry.lines.join("\n");
  const item = findItem(body, op.ref);
  if (!item?.toBuy) return null;
  const { place, known } = putAwayPlace(body, item.name);
  return known
    ? `${item.name} put away in ${place}.`
    : `${item.name} put away in ${place}: nothing said where it goes, so move it if it belongs elsewhere.`;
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

/** The dashboard blocks, anywhere in a document: it already is a Food page. */
const DASHBOARD_BLOCK = /^\s*:::\s*(?:kitchens|use-soon|shopping|cookable|recipes)\b/im;
const hasDashboard = (markdown: string): boolean => DASHBOARD_BLOCK.test(markdown);

/** The dashboard under whatever the document says already; never over it. */
function withDashboard(markdown: string): string {
  const text = markdown.replace(/\s+$/, "");
  return `${text ? `${text}\n\n` : ""}${NEW_DASHBOARD}\n`;
}

/**
 * The food folder's hub: the document directly in it titled like the folder
 * ("Food/Food"). `name` is the folder's own name, from where its documents
 * sit, else "Food". Null when no food folder is set.
 */
async function foodHub(context: ExtensionAgentActionContext) {
  const list = context.documents?.listWithMarkdown;
  const folderId = settingsOf(context).folderId;
  if (!list || !folderId) return null;
  const direct = await list({ folder: folderId, recursive: false });
  const name = direct.find((document) => document.folderPath)?.folderPath?.split("/").filter(Boolean).pop() ?? "Food";
  const hub = direct.find((document) => normalizeName(document.title) === normalizeName(name)) ?? null;
  return { name, hub };
}

export default defineServer(manifest, {
  async loadWorkspaceAgendaEvents({ from, to, settings, documents }) {
    const parsed = kitchenSettingsSchema.safeParse(settings);
    if (!parsed.success || !parsed.data.agendaExpiries || !documents.listWithMarkdown) return [];
    const list = await documents.listWithMarkdown(parsed.data.folderId ? { folder: parsed.data.folderId } : {});
    return expiryEvents(kitchensIn(list), from, to, rulesIn(list).shelfLife);
  },
  agentGuide: `Each home's pantry is a document with a pantry block; recipes carry ingredient cards.
- "What can I make with X?": cookWith. Pass \`kitchen\` when the user says or implies where they are; otherwise it returns every kitchen that has X, so pick from the conversation or ask. Invent dishes from that kitchen's stock, and offer a saved recipe only when it fits well.
- "What should I make?": useSoon and matchRecipes.
- Offer what is missing through addToShoppingList.
- A recipe the user wants to keep (a link, a caption, a photo, pasted text): saveRecipe, not a plain document. If you cannot open a link, ask for the caption or a screenshot.
- Stock changes: adjustStock, one call for a whole batch such as a receipt. A cooked meal: cookRecipe, showing its preview before \`apply\`. Do not edit pantry lines by hand.
- Elsewhere an omitted \`kitchen\` means the current one. If the user is somewhere else, pass it; setCurrentKitchen changes the stored one.`,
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
            // Stock lines to buy and the To buy section, not yet ticked.
            toBuy: kitchen.pantry.items.filter((item) => item.buy && !item.got).length,
          };
        });
        return { data: { kitchens: data }, message: `${data.length} kitchen(s).` };
      },
    },
    {
      id: "vault.kitchen.getStock",
      title: "Get a kitchen's stock",
      description:
        "What a kitchen holds: each item's location, amount, dates and freshness (state fresh/soon/today/check/past, use-by day, days left, whether the date is an estimate; absent when unknown). Out-of-stock items are included only when asked.",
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
        // To-buy lines are the shopping list, never stock (shoppingList has them).
        const items = stockOf(kitchen, today, rulesIn(documents).shelfLife)
          .filter((entry) => !entry.item.toBuy)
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
        "Items on a kitchen's shopping list: stock running low or out (`restock`, with its location) and things to buy that are not stock (the pantry's To buy section, with an amount and a note). `ticked` means already in the basket, not yet put away. Each comes with any other kitchen that already has it (so it is not bought twice).",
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
              kind: item.toBuy ? "new" : "restock",
              location: item.toBuy ? null : item.location,
              amount: item.toBuy ? amountText(item.amount) : null,
              note: item.toBuy ? item.note : null,
              ticked: item.got,
              elsewhere: elsewhere(kitchens, kitchen.id, item.name).map((entry) => entry.kitchen.name),
            })),
        }));
        const total = data.reduce((sum, entry) => sum + entry.items.length, 0);
        return { data: { kitchens: data }, message: `${total} item(s) on the list.` };
      },
    },
    {
      id: "vault.kitchen.adjustStock",
      title: "Change a kitchen's stock",
      description:
        "Apply one or more changes to a kitchen in one call: add groceries, use things up, mark them out or tossed (a toss is also logged in the rules note's waste log), open, restock, move (to another location or kitchen), or put them on the shopping list. Items are found by name; the oldest batch is used first. New items get today's date as their bought date unless `bought` says otherwise.",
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
            results.push(changed ? putAwayNote(kitchen, op) ?? `${change.action}: ${change.item}` : `No change for "${change.item}".`);
            if (changed && change.action === "toss") {
              const tossed = findByName(kitchen, change.item)?.name ?? change.item;
              await recordWaste(context, [{ day: today, name: tossed, kitchen: kitchen.name }]);
            }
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
      id: "vault.kitchen.cookWith",
      title: "What to cook with an ingredient",
      description:
        "For \"what can I make with X?\". Returns each kitchen that has X (found loosely: \"fish fillets\" finds tilapia fillets), with where it is and how fresh, that kitchen's whole stock, and saved recipes that use X; every kitchen when none has it. Pass `kitchen` when the user says or implies where they are; without it you get every candidate, marked with the stored current kitchen (which may be stale), so decide from the conversation or ask. Come up with dishes from that stock yourself; offer a saved recipe only when it fits well.",
      scope: "workspace",
      mutates: false,
      permissions: ["document:read"],
      input: z.object({
        ingredient: z.string().trim().min(1).max(200).describe("What to cook with, in the user's words: \"my fish fillets\", \"the spinach\"."),
        kitchen: kitchenInput.describe("The kitchen the user is in, by name or id, when they say or it is clear. Omit to get every kitchen that has the ingredient."),
        today: todayInput,
      }),
      async handler(input, context) {
        const args = input as { ingredient: string; kitchen?: string; today?: string };
        const documents = await loadDocuments(context);
        const rules = rulesIn(documents);
        const ideas = ideasFor({
          ingredient: args.ingredient.replace(/^(?:my|the|our|some)\s+/i, ""),
          kitchens: kitchensIn(documents),
          recipes: recipesIn(documents),
          rules,
          shelfLife: rules.shelfLife,
          today: args.today ?? todayDayKey(),
          kitchenRef: args.kitchen ?? null,
          current: settingsOf(context).currentKitchen,
        });
        const where = ideas.kitchens
          .filter((kitchen) => kitchen.matches.length)
          .map((kitchen) => `${kitchen.name}: ${kitchen.matches.map((item) => item.name).join(", ")}`)
          .join("; ");
        return {
          data: ideas,
          message: where
            ? `Found ${ideas.ingredient} (${where}). Stock for ${ideas.kitchens.map((kitchen) => kitchen.name).join(" and ")}.`
            : `No ${ideas.ingredient} in ${args.kitchen ? ideas.kitchens.map((kitchen) => kitchen.name).join(", ") : "any kitchen"}; stock included.`,
        };
      },
    },
    {
      id: "vault.kitchen.saveRecipe",
      title: "Save a recipe",
      description:
        "Saves a recipe the user shared (a link, a caption, a photo, pasted text) as a document laid out like their own: intro, source, an ingredient card, numbered steps (cook mode follows them), tips. Put each ingredient on its own line with its amount first, as written in the source; one step per item. Returns the new document and how much of it each kitchen has. Refuses a title the food folder already has.",
      scope: "workspace",
      mutates: true,
      permissions: ["document:read", "document:write"],
      input: z.object({
        title: z.string().trim().min(1).max(200),
        folder: z
          .string()
          .trim()
          .max(300)
          .optional()
          .describe('A folder in the food folder by name ("Mains", "Sides", "Seasonings") or a full path ("Food/Desserts"). Omit for the food folder itself.'),
        intro: z.string().trim().max(1000).optional().describe("One or two sentences: what it is, servings, about how long."),
        source: z.string().trim().max(1000).optional().describe("The link it came from, or a few words saying where."),
        serves: z.number().int().min(1).max(99).optional(),
        time: z.string().trim().max(40).optional().describe('Total time as a person says it: "35 min".'),
        ingredients: z
          .array(
            z.object({
              group: z.string().trim().max(80).optional().describe('A part of the recipe: "Sauce". Omit for a single list.'),
              items: z.array(z.string().trim().min(1).max(300)).min(1).max(80),
            }),
          )
          .min(1)
          .max(12),
        steps: z.array(z.string().trim().min(1).max(2000)).max(60).default([]),
        tips: z.array(z.string().trim().min(1).max(1000)).max(30).optional(),
        today: todayInput,
      }),
      async handler(input, context) {
        const args = input as RecipeDraft & { folder?: string; today?: string };
        const create = context.documents?.create;
        if (!create) throw new Error("Document write access is required.");
        const documents = await loadDocuments(context);
        const place = recipeFolder(
          args.folder,
          documents.map((document) => document.folderPath).filter((path): path is string => Boolean(path)),
        );
        if (!place.ok) throw new Error(place.error);
        // The same title in that folder (or anywhere in the food folder) is
        // most likely the same recipe: point at it instead of a second copy.
        const same = documents.find(
          (document) =>
            normalizeName(document.title) === normalizeName(args.title) &&
            (!place.folder || normalizeName(document.folderPath ?? "") === normalizeName(place.folder)),
        );
        if (same) {
          throw new Error(`"${same.path}" already exists (document ${same.documentId}). Edit it, or save under another title.`);
        }

        const markdown = recipeMarkdown(args);
        const foodFolder = settingsOf(context).folderId;
        const created = await create({
          title: args.title,
          markdown,
          ...(place.folder ? { folder: place.folder } : foodFolder ? { folder: foodFolder } : {}),
          inTemplate: true,
        });

        const today = args.today ?? todayDayKey();
        const rules = rulesIn(documents);
        const recipe = recipesIn([{ documentId: created.documentId, title: created.title, path: created.path, markdown }]);
        const kitchens = kitchensIn(documents).map((kitchen) => {
          const [ranked] = rankRecipes(recipe, kitchen.pantry.items, rules, today, rules.shelfLife);
          return {
            kitchen: kitchen.name,
            have: ranked?.coverage.covered ?? 0,
            needed: ranked?.coverage.needed ?? 0,
            missing: ranked?.missing ?? [],
            maybe: ranked?.maybe ?? [],
          };
        });
        const summary = kitchens.map((entry) => `${entry.kitchen} has ${entry.have} of ${entry.needed}`).join("; ");
        return {
          data: { documentId: created.documentId, path: created.path, kitchens },
          message: `Saved ${created.path}.${summary ? ` ${summary}.` : ""}`,
        };
      },
    },
    {
      id: "vault.kitchen.addToShoppingList",
      title: "Add to a shopping list",
      description:
        "Puts items on a kitchen's shopping list by name, each with an optional amount (\"2 lb\") and note. Items the kitchen already has a line for are marked to buy; anything else goes under the pantry's To buy heading. Items already on the list are left alone.",
      scope: "workspace",
      mutates: true,
      permissions: ["document:read", "document:write"],
      input: z.object({
        kitchen: kitchenInput,
        items: z
          .array(
            z.union([
              z.string().trim().min(1).max(200),
              z.object({
                name: z.string().trim().min(1).max(200),
                amount: z.string().trim().max(40).optional().describe('How much to buy: "2 lb", "12", "500g".'),
                note: z.string().trim().max(200).optional(),
              }),
            ]),
          )
          .min(1)
          .max(60)
          .describe('Names ("cucumber"), or { name, amount, note } to say how much.'),
      }),
      async handler(input, context) {
        const args = input as { kitchen?: string; items: Array<string | { name: string; amount?: string; note?: string }> };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen);
        // One line of text each, read the way the list reads: "2 lb Ground beef — for sauce".
        const names = args.items.map((entry) =>
          typeof entry === "string"
            ? entry
            : `${entry.amount ? `${entry.amount} ` : ""}${entry.name.replace(/\s+(?:—|--)\s+/g, " ")}${entry.note ? ` — ${entry.note}` : ""}`,
        );
        const changed = await writeKitchen(context, kitchen, (body) => applyPantryOp(body, { op: "list", names }));
        return {
          data: { kitchen: kitchen.name, items: names },
          message: changed ? `Added ${names.length} item(s) to ${kitchen.name}'s list.` : `Already on ${kitchen.name}'s list.`,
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
        const noteId = await updateRulesNote(context, (markdown) =>
          rememberMatch(markdown, args.ingredient, args.pantryItem, args.same),
        );
        return {
          data: { rulesDocumentId: noteId },
          message: args.same
            ? `${args.ingredient} now counts as ${args.pantryItem}.`
            : `${args.ingredient} will not be matched to ${args.pantryItem}.`,
        };
      },
    },
    {
      id: "vault.kitchen.cookRecipe",
      title: "Cook a recipe (I made this)",
      description:
        "What cooking a recipe takes from a kitchen. Without apply it returns a preview: each matched pantry item with its amount now, what would be left, and the suggested choice (keep, less, out). With apply: true it writes the suggestions (minus `skip`), adds `leftovers` portions as a leftovers line, and logs the cook on the recipe's card. Show the preview to the user before applying.",
      scope: "workspace",
      mutates: true,
      permissions: ["document:read", "document:write"],
      input: z.object({
        recipe: z.string().trim().min(1).max(300).describe("The recipe's document id or title (from matchRecipes)."),
        kitchen: kitchenInput,
        servings: z.number().int().min(1).max(99).optional().describe("How many it was made for; defaults to the card's serves."),
        apply: z.boolean().default(false),
        skip: z.array(z.string().trim().min(1).max(200)).max(60).optional().describe("Pantry items to leave as they are."),
        leftovers: z.number().int().min(0).max(50).optional().describe("Portions left over, kept as a leftovers line."),
        today: todayInput,
      }),
      async handler(input, context) {
        const args = input as {
          recipe: string;
          kitchen?: string;
          servings?: number;
          apply: boolean;
          skip?: string[];
          leftovers?: number;
          today?: string;
        };
        const today = args.today ?? todayDayKey();
        const documents = await loadDocuments(context);
        const kitchens = kitchensIn(documents);
        const kitchen = requireKitchen(kitchens, args.kitchen, settingsOf(context).currentKitchen);
        const recipe = findRecipe(recipesIn(documents), args.recipe);
        if (!recipe) throw new Error(`No recipe with an ingredient card called "${args.recipe}".`);
        const serves = Number.parseInt(recipe.attributes.serves ?? "", 10);
        const factor = args.servings && serves > 0 ? args.servings / serves : 1;
        const plan = cookPlan(coverageOf(recipe.groups, kitchen.pantry.items, rulesIn(documents)), factor);
        const skip = new Set((args.skip ?? []).map(normalizeName));
        const preview = plan.map((line) => ({
          item: line.item.name,
          ingredient: line.ingredient.text,
          now: line.now || null,
          left: line.suggested === "out" ? "used up" : line.less?.label ?? null,
          suggested: skip.has(normalizeName(line.item.name)) ? "keep" : line.suggested,
        }));

        if (!args.apply) {
          return {
            data: { recipe: recipe.title, kitchen: kitchen.name, factor, changes: preview },
            message: `Preview for ${recipe.title} at ${kitchen.name}: ${preview.filter((line) => line.suggested !== "keep").length} change(s). Nothing written.`,
          };
        }

        const changes: CookChange[] = plan
          .filter((line) => !skip.has(normalizeName(line.item.name)) && line.suggested !== "keep")
          .map((line) => ({ ref: line.ref, set: line.suggested === "out" ? null : line.less?.amount ?? null }));
        await writeCook(
          context,
          kitchen,
          changes,
          args.leftovers ? { name: leftoverName(recipe.title), portions: args.leftovers } : null,
          today,
        );
        const logged = await logCook(context, recipe.documentId, { index: recipe.index }, today);
        return {
          data: { recipe: recipe.title, kitchen: kitchen.name, applied: preview.filter((line) => line.suggested !== "keep"), logged },
          message: `Cooked ${recipe.title}: ${changes.length} item(s) updated at ${kitchen.name}${args.leftovers ? `, ${args.leftovers} portion(s) of leftovers` : ""}.`,
        };
      },
    },
    {
      id: "vault.kitchen.recipeDetails",
      title: "Recipe steps",
      description: "For cook mode: the recipe's title, its steps after this ingredient card, and its cook log.",
      scope: "workspace",
      mutates: false,
      agent: false,
      permissions: ["document:read"],
      input: z.object({ documentId: z.string().uuid(), body: z.string().max(100000) }),
      async handler(input, context) {
        const args = input as { documentId: string; body: string };
        const document = await context.documents?.read?.(args.documentId);
        if (!document) throw new Error("This recipe was not found.");
        const index = cardIndexOf(document.markdown, args.body);
        return {
          data: {
            title: document.title,
            canEdit: document.canEdit,
            steps: index < 0 ? [] : stepsForCard(document.markdown, index),
          },
        };
      },
    },
    {
      id: "vault.kitchen.applyCook",
      title: "Apply I made this",
      description: "For the ingredient card: writes the deductions the user confirmed, the leftovers and the cook log.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({
        kitchen: z.string().min(1).max(200),
        today: day,
        changes: z.array(z.object({ ref: refSchema, set: amountSchema.nullable() })).max(100),
        leftovers: z.object({ name: z.string().trim().min(1).max(200), portions: z.number().int().min(1).max(50) }).nullable(),
        recipe: z.object({ documentId: z.string().uuid(), body: z.string().max(100000) }).nullable(),
      }),
      async handler(input, context) {
        const args = input as {
          kitchen: string;
          today: string;
          changes: CookChange[];
          leftovers: { name: string; portions: number } | null;
          recipe: { documentId: string; body: string } | null;
        };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, args.kitchen, null);
        await writeCook(context, kitchen, args.changes, args.leftovers, args.today);
        const logged = args.recipe ? await logCook(context, args.recipe.documentId, { body: args.recipe.body }, args.today) : false;
        const parts = [
          args.changes.length ? `${args.changes.length} updated` : "",
          args.leftovers ? `${args.leftovers.portions} leftover portion${args.leftovers.portions === 1 ? "" : "s"} added` : "",
        ].filter(Boolean);
        return { data: { logged }, message: parts.length ? `${kitchen.name}: ${parts.join(", ")}` : "Logged" };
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
            // `title`: the pantry hides its name when it only repeats the document's title.
            self: self
              ? { id: self.id, name: self.name, canEdit: self.canEdit, title: documents.find((entry) => entry.documentId === self.documentId)?.title ?? null }
              : null,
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
      id: "vault.kitchen.dashboard",
      title: "Food dashboard",
      description: "For the dashboard blocks: every kitchen's counts, use-soon items, shopping lists, and recipes ranked for one kitchen.",
      scope: "workspace",
      mutates: false,
      agent: false,
      permissions: ["document:read"],
      input: z.object({ today: todayInput, kitchen: kitchenInput }),
      async handler(input, context) {
        const args = input as { today?: string; kitchen?: string };
        const documents = await loadDocuments(context);
        const rules = rulesIn(documents);
        const today = args.today ?? todayDayKey();
        const dashboard = buildDashboard({
          kitchens: kitchensIn(documents),
          recipes: recipesIn(documents),
          sources: new Map(documents.map((document) => [document.documentId, document.markdown])),
          rules,
          shelfLife: rules.shelfLife,
          today,
          current: settingsOf(context).currentKitchen,
          kitchenRef: args.kitchen ?? null,
          isFreezer: (location) => storageOf(location) === "freezer",
          // Assets go through the content route, which checks access through the recipe document.
          imageUrl: (documentId, image) =>
            "asset" in image
              ? `/api/assets/${image.asset}/content?doc=${encodeURIComponent(documentId)}&r=thumb`
              : image.url,
        });
        const waste = wasteSummary(parseWaste(rulesDocumentIn(documents)?.markdown), today);
        return { data: { ...dashboard, waste } };
      },
    },
    {
      id: "vault.kitchen.foodPageStatus",
      title: "Food page status",
      description: "Whether to offer \"Set up the Food page\": a food folder is set and its hub document has no dashboard yet.",
      scope: "workspace",
      mutates: false,
      agent: false,
      permissions: ["document:read"],
      input: z.object({}),
      async handler(_input, context) {
        const found = await foodHub(context);
        const offer = Boolean(found && (!found.hub || (found.hub.canEdit && !hasDashboard(found.hub.markdown))));
        return { data: { offer, title: found?.name ?? null } };
      },
    },
    {
      id: "vault.kitchen.setUpFoodPage",
      title: "Set up the Food page",
      description:
        "Puts the Food dashboard in the food folder's hub document (the one titled like the folder), creating it when there is none. Existing text stays: the dashboard is added under it.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({}),
      async handler(_input, context) {
        const access = context.documents;
        if (!access?.update || !access.create) throw new Error("Document write access is required.");
        const found = await foodHub(context);
        const folderId = settingsOf(context).folderId;
        if (!found || !folderId) throw new Error("Choose your Food folder in the Kitchen settings first.");
        if (found.hub) {
          if (!found.hub.canEdit) throw new Error(`You cannot edit ${found.hub.title}.`);
          if (hasDashboard(found.hub.markdown)) return { data: { documentId: found.hub.documentId, title: found.hub.title }, message: "The Food page is already set up." };
          await access.update(found.hub.documentId, (markdown) => withDashboard(markdown));
          return { data: { documentId: found.hub.documentId, title: found.hub.title }, message: `Added the dashboard to ${found.hub.title}.` };
        }
        // No heading: the document's own title already says it.
        const created = await access.create({ title: found.name, markdown: withDashboard(""), folderIds: [folderId] });
        return { data: { documentId: created.documentId, title: created.title }, message: `Created ${created.title} with the dashboard.` };
      },
    },
    {
      id: "vault.kitchen.quickStock",
      title: "Use, freeze or toss an item",
      description: "The dashboard's use-soon buttons: one item in one kitchen is used up, frozen or tossed. Returns the pantry before and after, for Undo.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({
        kitchen: z.string().min(1).max(200),
        ref: refSchema,
        action: z.enum(["used", "freeze", "toss"]),
        today: day,
      }),
      async handler(input, context) {
        const args = input as { kitchen: string; ref: { line: number; raw: string }; action: "used" | "freeze" | "toss"; today: string };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, args.kitchen, null);
        const item = findItem(kitchen.pantry.lines.join("\n"), args.ref);
        if (!item) throw new Error("That item has changed; refresh and try again.");
        const freezer =
          kitchen.pantry.locations.map((location) => location.name).find((name) => storageOf(name) === "freezer") ?? "Freezer";
        const op: PantryOp =
          args.action === "freeze"
            ? { op: "move", ref: refOf(item), location: freezer, today: args.today }
            : { op: "out", ref: refOf(item) };
        let before = "";
        let after = "";
        const changed = await writeKitchen(context, kitchen, (body) => {
          before = body;
          after = applyPantryOp(body, op);
          return after;
        });
        const message =
          args.action === "freeze" ? `${item.name} frozen` : args.action === "toss" ? `Tossed ${item.name}` : `${item.name} used up`;
        const tossed = changed && args.action === "toss" ? { day: args.today, name: item.name, kitchen: kitchen.name } : null;
        if (tossed) await recordWaste(context, [tossed]);
        return { data: changed ? { kitchen: kitchen.id, before, after, tossed } : null, message: changed ? message : "No change" };
      },
    },
    {
      id: "vault.kitchen.shopTick",
      title: "Tick a shopping-list line",
      description: "The dashboard's shopping list: ticks or unticks one line (`:got`) in one kitchen, written to its pantry.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({ kitchen: z.string().min(1).max(200), ref: refSchema, got: z.boolean() }),
      async handler(input, context) {
        const args = input as { kitchen: string; ref: { line: number; raw: string }; got: boolean };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, args.kitchen, null);
        const item = findItem(kitchen.pantry.lines.join("\n"), args.ref);
        if (!item || !item.buy) throw new Error("That item has changed; refresh and try again.");
        // writeKitchen checks the user may edit this kitchen.
        const changed = await writeKitchen(context, kitchen, (body) => applyPantryOp(body, { op: "got", ref: args.ref, got: args.got }));
        return { data: { changed }, message: changed ? (args.got ? `${item.name} ticked` : `${item.name} unticked`) : "No change" };
      },
    },
    {
      id: "vault.kitchen.dismissUndated",
      title: "Not sure when these came in",
      description:
        "For the pantry's date triage: remembers, in the user's own Kitchen settings, the undated things they could not date, so the \"no date\" link stays away until something new arrives undated.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read"],
      input: z.object({ kitchen: z.string().min(1).max(200), names: z.array(z.string().trim().min(1).max(200)).max(300) }),
      async handler(input, context) {
        const args = input as { kitchen: string; names: string[] };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, args.kitchen, null);
        if (!context.updateSettings) throw new Error("Settings cannot be changed here.");
        const seen = settingsOf(context).undatedSeen;
        const names = [...new Set([...(seen[kitchen.id] ?? []), ...args.names.map(normalizeName)])].slice(-300);
        await context.updateSettings({ undatedSeen: { ...seen, [kitchen.id]: names } });
        return { data: { kitchen: kitchen.id, names }, message: "Noted" };
      },
    },
    {
      id: "vault.kitchen.restoreKitchen",
      title: "Undo a dashboard change",
      description: "Puts a pantry back as it was before a quickStock or editPantry change, if nothing else has changed it since.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({
        kitchen: z.string().min(1).max(200),
        before: z.string().max(200_000),
        after: z.string().max(200_000),
        /** A toss being undone: its waste-log line goes too. */
        tossed: wasteEntrySchema.nullable().optional(),
      }),
      async handler(input, context) {
        const args = input as { kitchen: string; before: string; after: string; tossed?: WasteEntry | null };
        const kitchens = await loadKitchens(context);
        const kitchen = requireKitchen(kitchens, args.kitchen, null);
        let stale = false;
        await writeKitchen(context, kitchen, (body) => {
          if (body !== args.after) {
            stale = true;
            return body;
          }
          return args.before;
        });
        if (stale) throw new Error(`${kitchen.name} has changed since; undo it there.`);
        if (args.tossed) await recordWaste(context, [args.tossed], true);
        return { message: "Undone" };
      },
    },
    {
      id: "vault.kitchen.logWaste",
      title: "Log tossed food",
      description: "For the pantry widget: adds things it tossed to the waste log in the rules note, or takes them back (undo).",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({ entries: z.array(wasteEntrySchema).min(1).max(50), undo: z.boolean().default(false) }),
      async handler(input, context) {
        const args = input as { entries: WasteEntry[]; undo: boolean };
        const logged = await recordWaste(context, args.entries, args.undo);
        return { data: { logged }, message: logged ? "Logged" : "Not logged" };
      },
    },
    {
      id: "vault.kitchen.editPantry",
      title: "Edit a pantry from Read mode",
      description:
        "The pantry widget outside the editor: applies its changes to the pantry as it is now. Returns the pantry before and after, for Undo.",
      scope: "workspace",
      mutates: true,
      agent: false,
      permissions: ["document:read", "document:write"],
      input: z.object({
        documentId: z.string().uuid(),
        index: z.number().int().min(0).default(0),
        ops: z.array(pantryOpSchema).min(1).max(100),
      }),
      async handler(input, context) {
        const args = input as { documentId: string; index: number; ops: PantryOp[] };
        const kitchens = await loadKitchens(context);
        const kitchen = kitchens.find((entry) => entry.documentId === args.documentId && entry.index === args.index);
        if (!kitchen) throw new Error("This pantry was not found.");
        let before = "";
        let after = "";
        const changed = await writeKitchen(context, kitchen, (body) => {
          before = body;
          after = args.ops.reduce((text, op) => applyPantryOp(text, op), body);
          return after;
        });
        return { data: changed ? { kitchen: kitchen.id, before, after } : null, message: changed ? "Saved" : "No change" };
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
