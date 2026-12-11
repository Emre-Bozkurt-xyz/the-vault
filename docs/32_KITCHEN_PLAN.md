# Kitchen Plan (pantry, recipes, meal ideas)

> **State, 2026-12-09:** Built and shipped. Slices 0–2, 5 and 6 shipped
> 2026-12-07/08; slices 3, 4 and 7–10 shipped 2026-12-09 (`3dcb7c7`,
> `6b8f793`), and the user's two kitchen documents were converted that day.
> Left: a real chat asking for meal ideas, once recipes carry ingredient
> cards. The clickable mockup is a private canvas
> (https://claude.ai/artifact/MhMw33qfTKoeDXZywzxSQS). The "Open steps"
> table at the end is the only record of progress. A second pass on the
> interface is planned in `33_KITCHEN_POLISH_PLAN.md` (2026-12-11), which
> replaces §5 here where the two disagree.

## 1. Goal

One extension, **Kitchen** (`vault.kitchen`, folder `extensions/kitchen/`),
that turns the user's `Food` folder into a working kitchen:

- **Pantries** that look and behave like an inventory app rather than a bullet
  list: what is where, how much is left, what is about to go off, and what to
  buy. Updating them from a phone, standing at the fridge, takes one or two
  taps.
- **Recipes** whose ingredient list becomes a card, as on good recipe sites:
  scale servings, switch units, tick things off while cooking, and see at a
  glance which ingredients the kitchen you are standing in has.
- **Agents** that can read and update all of it through actions, so "what
  should I eat today?" gets an answer grounded in what is actually in the
  fridge, starting with what needs using up.

The documents stay Markdown. Everything the extension shows is drawn from
plain text an agent or a person can read in Source mode, and a document still
reads as its source if the extension is turned off (`extensions/README.md`).

## 2. What the user decided (2026-12-07)

- **Any number of kitchens, never hard-coded.** A kitchen is any document
  with a `:::pantry` block; its name is the block's `name` attribute, else the
  document's title. The user has two today, `Food/Pantry/Ems` (their place)
  and `Food/Pantry/Dans` (their girlfriend's, where they often are), but no
  code, test or UI string names them: every switcher, "move to" and
  cross-kitchen hint lists whatever kitchens exist. Kitchens are never
  merged; "where am I cooking" is a first-class choice. (User, 2026-12-07)
- **No existing format is a constraint.** Today's pantry bullets and recipe
  ingredient lists are quick notes, some pasted from Instagram captions. The
  design picks a good format and offers ways to convert into it; it does not
  bend to the current text.
- **Dates:** a bought date, set to today by default and always editable,
  because things are often logged days after shopping. A printed expiry is
  optional and matters most when moving existing stock in, since most bought
  dates are unknown.
- **Phone first** for pantry updates.
- **Build the whole thing**; slice order matters little to the user.

## 3. The pieces

| Piece | Syntax | Where it lives |
|---|---|---|
| Kitchen inventory | `:::pantry{name="…"}` … `:::` (container) | One document per kitchen, any number of them |
| Ingredient card | `:::ingredients{serves=6}` … `:::` (container) | Each recipe document; the rest of the recipe stays ordinary Markdown |
| Dashboard blocks | `:::kitchens`, `:::use-soon`, `:::cookable`, `:::recipes` (leaf) | The `Food` hub page, or anywhere |
| Kitchen rules | `:::kitchen-rules` … `:::` (container) | One hidden document, `Food/.kitchen` |

The extension's one setting is **Food folder** (a `folder` field, which the
settings form already supports). Kitchens are the documents under it that
contain `:::pantry`, recipes the ones that contain `:::ingredients`, and the
rules are its `.kitchen` document. No tags to maintain.

### 3.1 Kitchen inventory format

```md
:::pantry
### Fridge
- 12 Eggs :bought[2026-12-01]
- Pasta sauce, 4 cheese :level[half] :bought[2026-12-01] :opened[2026-12-05]
- 7x100g Vanilla yogurt :exp[2026-12-15]
- Kimchi :opened[2026-11-20] — from mum
- Gruyère :out :buy

### Freezer
- 4 Chicken thighs :bought[2026-11-28] :frozen[2026-11-28]
- 6 Chicken thighs :bought[2026-12-05] :frozen[2026-12-05]

### Shelf
- 900g Fusilli :bought[2026-11-10]
- Gochujang :level[low] :buy
- Spices: Salt, Black pepper, Cajun mix, Onion powder
:::
```

- **Headings inside the container are locations.** Any name works; Fridge,
  Freezer, Shelf/Pantry, Leftovers and Spices get icons and shelf-life rules.
- **Amount** is one of: a count (`12`, `12x`), a measure (`900g`, `1.5 L`,
  `2x400g`), or a level token (`:level[full|half|low]`). No amount means
  "have it". `:out` means none left; the line stays, so restocking is one tap
  and the item keeps its location and history.
- **Dates** are tokens in the style of Tasks' `:due[…]`: `:bought[…]`,
  `:opened[…]`, `:exp[…]` (printed), `:frozen[…]`, `:thawed[…]`. ISO days
  only in the source; the UI takes natural input.
- **`:buy`** puts the item on this kitchen's shopping list.
- **Batches** are separate lines with the same name in the same location; the
  UI shows them as one row ("10 chicken thighs · 2 batches"), and "used" takes
  from the oldest first.
- **Groups**: `Spices: a, b, c` is one line holding several unquantified items,
  for things nobody counts.
- **Notes** follow ` — `.
- The tokens are parsed only inside the container, so the extension does not
  claim `:bought` or `:exp` as inline directives everywhere.

### 3.2 Ingredient card format

```md
:::ingredients{serves=6 time="45 min"}
### For the sauce
- 5 tbsp unsalted butter, plus more for greasing
- 3 tbsp (24 g) all-purpose flour
- 710 ml evaporated milk (two 12-fl-oz cans)
### Pasta and cheese
- 1 lb (454 g) dry cavatappi
- 288 g sharp cheddar (~2½ cups)
:::
```

Lines are free text read leniently: a leading quantity (fractions, `½`,
ranges like `2–3`), a unit, the ingredient, then parentheticals and notes. Odd
lines ("Additional cheese for topping") are kept and shown, just never
matched. The steps stay an ordinary numbered list after the card; cook mode
reads the first ordered list after it.

### 3.3 Kitchen rules (`Food/.kitchen`)

A hidden document titled `.kitchen` in the food folder (dot documents are
already hidden from quick surfaces), readable by agents. Built 2026-12-08 as
plain Markdown lists under `## Staples`, `## Same thing`, `## Not the same`
and `## Shelf life` rather than tables: lists edit easily on a phone and in an
agent's anchored edits, and no widget is needed to keep them tidy. The first
confirmed or rejected match creates it (`rememberMatch`). It holds:

- **Staples**: always assumed in stock for recipe matching (salt, pepper,
  water, oil, unless the user says otherwise).
- **Same thing** (aliases): recipe name → pantry name (`sharp cheddar →
  Shredded cheese`, `BP → Black pepper`). Filled mostly by confirming matches
  on recipe cards. **Not the same** (`cavatappi ≠ Fusilli`) records a No.
- **Shelf life**: overrides of the built-in estimates (`kimchi · opened ·
  3 months`). An override fills in only what it names; the built-in rule
  supplies the rest.
- **Tossed** (the waste log, built 2026-12-09): one line per thing thrown
  away, `- 2026-12-09 · Spinach · Ems`, written by every Toss (pantry rail
  and item sheet through UI-only `logWaste`, the dashboard's `quickStock`,
  agents' `adjustStock` with `toss`) and taken back by Undo. A failed log
  never fails the toss. `:::use-soon` sums it: "Tossed 3 things this month
  · 1 last month. Spinach keeps going to waste."

The **current kitchen** is not kept here but in each user's extension settings
(decided 2026-12-07, so a shared food folder does not make two people share
it). The ingredient card's kitchen switch only changes what that card checks
against; "I'm here now" on a pantry and `setCurrentKitchen` change the current
kitchen.

## 4. Freshness

Every item gets an **effective "use by"**, and a badge saying how close it is.

1. A printed `:exp` wins while the item is unopened and not frozen.
2. Otherwise it is estimated from the latest relevant date (`:thawed`, else
   `:frozen`, else `:opened`, else `:bought`) plus a shelf life looked up by
   item kind × location × opened, from the rules document's overrides, then
   the built-in table.
3. Freezing pauses an item's clock: a frozen item gets freezer life from its
   `:frozen` date. Thawing starts a short new one.
4. An item with no dates and no rule shows "no date", never a guess.

| State | When | Look |
|---|---|---|
| Fresh | More than a quarter of its life left and more than 3 days | Quiet ring, no label |
| Use soon | The last quarter of its life, or 3 days or less | Amber ring, "2d left" |
| Use today | Today | Amber, filled |
| Check it | Past an **estimated** date | Amber outline, "check it" |
| Past date | Past a **printed** date | Red, "past date" |
| No date | Nothing to go on | Grey dashed ring |

Estimates are guidance, not food safety. The UI marks them "est." and stays
calm about them. Red is kept for printed dates.

Built-in shelf lives (estimates, all overridable): raw poultry, mince and fish
2 days; other raw meat 4 days; cooked leftovers 4 days; eggs 4 weeks; leafy
greens 5 days; berries 4 days; other fresh vegetables 1 week; opened jarred
pasta sauce 5 days; opened shredded cheese 1 week; other opened sauces and
condiments 1 month; opened fermented foods 3 months; frozen meat 4 months;
frozen cooked food 3 months; frozen fruit and vegetables 8 months; dry
pasta, rice and flour 1 year; tins 2 years; opened oils 6 months; spices
1 year. Kinds are found by keyword ("chicken", "thigh" → raw poultry).

## 5. The interface

Calm and dense, in the spirit of the rest of Vault (Linear, Notion). The same
components render in Live and Read mode; Source mode shows the text. Every
control is sized for a thumb (44 px targets), and phones get bottom sheets
where desktops get popovers. Styles go in `app/styles/components.css` under
the CSS contract (extensions cannot ship a stylesheet yet).

The visual signature is the **freshness ring**: a small ring beside each item
that empties as it ages and changes colour by state (§4). A glance down a
list shows what needs attention without reading a word.

### 5.1 Kitchen page (phone)

```
┌────────────────────────────────────┐
│ Dans' kitchen            ● You're here
│ 42 items · 3 use soon · 5 to buy   │
├────────────────────────────────────┤
│ USE SOON                           │
│ ┌──────────┐┌──────────┐┌─────────┐│
│ │◔ Spinach ││◑ Yogurt  ││◑ Chicken││→
│ │  today   ││  2d left ││  3d left││
│ │Used·Toss ││Used·Toss ││Used·Frz ││
│ └──────────┘└──────────┘└─────────┘│
├────────────────────────────────────┤
│ (All)  Fridge  Freezer  Shelf      │
├────────────────────────────────────┤
│ FRIDGE                          14 │
│ ◕ Eggs                   −  10  +  │
│   bought Dec 1 · ~3 wk             │
│ ◔ Pasta sauce             ▮▮▯▯     │
│   opened 5d ago · 2d left est.     │
│ ◌ Kimchi                  ▮▮▮▮     │
│   no date                          │
│ ▸ Out (6)                          │
├────────────────────────────────────┤
│ 🔍 Find or add…            🛒 5  ⋯ │  sticky, at the thumb
└────────────────────────────────────┘
```

- **Header**: the kitchen's name, counts, and "You're here" (the current
  kitchen); on any other kitchen it reads "I'm here now" and switches.
- **Use-soon rail**: items in use soon, use today, check it or past date, most
  urgent first, with one-tap Used / Tossed / Freeze. Hidden when empty.
- **Location tabs**: All, then the kitchen's own headings. On a wide screen
  the locations sit side by side as columns instead.
- **Rows**: ring, name, a quiet line of dates ("bought Dec 1 · ~3 wk"), and
  the amount control on the right, which matches the item:
  - count: a − n + stepper;
  - measure: the amount, tapping opens quick choices ("used 100 g", "half
    left", exact);
  - level or nothing: a four-step gauge (full, half, low, out), tap to step
    down.
- **Swipe** left for "used up" (to Out, with "add to list?"), right for +1 or
  restock. Desktop gets the same actions on hover.
- **Out** is a collapsed group at the end: grey rows with Restock and a cart
  toggle.
- **Find or add** is one bar for both. Typing filters the list live; if the
  item exists, its row appears with its stepper; otherwise it offers "Add
  'eggs'". Free input is parsed into a preview before Enter: `12 eggs exp dec
  20` → *Eggs · 12 · Fridge · bought today · exp Dec 20*. The location comes
  from where that item lived before, else its kind. A known item gets "add as
  a new batch". Several items at once work too: `milk, 6 eggs, spinach`.
- **Undo**: every change shows a short toast with Undo.

### 5.2 Item sheet

```
┌────────────────────────────────────┐
│ Pasta sauce, 4 cheese            × │
│ [Fridge]  Freezer  Shelf   Move to…│
│ Amount   ▮▮▮▮ ▮▮▯▯ ▮▯▯▯  Out       │
│ Bought   Dec 1    Today · Yday · ⋯ │
│ Opened   Dec 5    Not opened       │
│ Expires  —        Add date         │
│          est. Dec 10 (opened sauce)│
│ Note     ─────────────────         │
│ Used in  Mac & Cheese              │
│ [Used up]   [Tossed]   [Add to list]
└────────────────────────────────────┘
```

Moving to the freezer stamps `:frozen`; moving out of it offers "thawed
today". **Move to…** lists the other kitchens (one tap when there is only
one), for carrying things between homes. "Used in" lists recipes whose cards match this item.

### 5.3 Shopping

- **The list** is every `:buy` item in this kitchen, grouped by location, from
  the cart button in the bar. Adding "Gruyère" with no history asks only for
  a location.
- **Cross-kitchen hints**: "you have 2 at <kitchen>" beside an item another
  kitchen holds, so nothing is bought twice by accident.
- **Shopping mode**: a full-screen checklist with large targets for the shop.
  **Put away** restocks every ticked item at once with today's date (editable
  for the lot) and asks for expiry only where a printed date matters.
- The dashboard shows every kitchen's list.

### 5.4 Moving in (first-time setup and bulk adds)

- **Paste**: paste any list (today's bullets, a receipt's text) into an import
  sheet; each line is parsed into a row whose location, amount and dates can be
  fixed before saving.
- **Date triage**: a stack of cards, one per item with no date: "this week",
  "a few weeks", "a month+", "has a date…". Each sets an approximate bought
  date in one tap, so the existing stock gets useful rings in a few minutes.
- Agents do the same through `adjustStock` (a receipt photo in chat becomes
  one call).

As built (2026-12-09): **Paste a list** (`PasteDialog.tsx`, `lib/paste.ts`)
opens from a clipboard button in the bar, from the empty state, or by pasting
several lines into the find-or-add bar. Headings and `Fridge:` lines set the
place (matched to the kitchen's own: "Pantry" lands in a lone "Shelf"),
markers, link lines and (when a line has a price) receipt totals are
dropped, and bracketed remarks become a low level ("almost out", "going
low", "finishing") or a note ("close to expiry"). Each row's text, place and
tick can be changed; things already in stock start unticked, out items are
restocked. **Today** dates the lot; **Earlier · date them after** leaves
them undated and opens date triage. **Insert pantry** with a selection
wraps the selected list (`wrapAsPantry`), keeping its wording, which is how
an existing kitchen list is converted.

### 5.5 Ingredient card

```
┌ INGREDIENTS ────────────────────────────┐
│ Serves  −  6  +        Metric ⇄ US       │
│ At Dans' ▾   9 of 15 · 4 missing         │
│              [Add missing to list]       │
│ FOR THE SAUCE                            │
│ ● 5 tbsp unsalted butter                 │
│ ◐ 3 tbsp all-purpose flour        low    │
│ ○ 710 ml evaporated milk                 │
│ ? 288 g sharp cheddar                    │
│     Shredded cheese?   [Yes]  [No]       │
│ · 1¼ tsp kosher salt           staple    │
│ [▶ Cook]                [I made this]    │
└──────────────────────────────────────────┘
```

- **Scale** by servings, or by ×½/×2; quantities, fractions and ranges scale
  in the display only. **Units** convert within a system (g ↔ oz, ml ↔ cups),
  never volume to weight.
- **Coverage** against the current kitchen: have, low, missing, staple, or
  "?" for a likely match awaiting confirmation. Yes saves an alias in the rules
  document; No stops suggesting it. The kitchen switch is right there: a
  segmented control for up to three kitchens, a menu beyond that.
- **Tick off** lines while cooking (session only, never written).
- **Add missing to list** puts the missing ones on that kitchen's list.
- **Make an ingredient card**: a command that wraps the list under an
  "Ingredients" heading (or the selected list) in `:::ingredients`, guessing
  `serves`. An agent can also tidy a pasted caption into one.

### 5.6 Cook mode and "I made this"

- **Cook** opens full screen: one step at a time in large type, the
  ingredient card in a pull-up sheet, the screen kept awake (Wake Lock API),
  and times in a step ("20–25 minutes") turned into tap-to-start timers that
  keep running while the user moves between steps.
- **I made this** shows the deductions before applying them: each matched
  ingredient with a suggested new amount or level ("flour: half → low",
  "chicken thighs: 4 → 0, used up"), every one editable or skippable. It can
  add **leftovers** (`Mac & Cheese, 4 portions` in a Leftovers location,
  bought today, so they get a 4-day ring) and records the cook in the recipe's
  log ("made 3 times · last Nov 20").

As built (2026-12-08):

- Steps come from the recipe document as saved (`recipeDetails`), not the
  live editor text: Live widgets do not receive the document, and reading it
  on the server works the same in Read mode. Without a numbered list after the
  card, the items or paragraphs under a Steps / Method / Instructions heading
  are used.
- A timer starts at the lower end of a range ("35–40 minutes" → 35:00). Timers
  beep (Web Audio) and vibrate when done, and keep running when cook mode is
  closed; closing by accident resumes the same step, and "I made this" ends
  the session.
- "I made this" offers Keep / "<amount> left" / Used up per matched item.
  Spoon-sized amounts and units that do not convert (tablespoons from a 1 kg
  bag) suggest Keep; whole counts and convertible units suggest what is left;
  cans and packs are used whole. Two lines of one item adjust it once.
- Leftovers are a line `Leftover <recipe>` (the shelf-life rules know
  "leftover", 4 days) in a location named for leftovers, else a new
  `### Leftovers`.
- The cook log is `made=N last=YYYY-MM-DD` on the card's opening line, so it
  is visible in the Markdown and to agents; the card shows "Made 3 times ·
  last Nov 20". Skipped when the user cannot edit the recipe.

### 5.7 Dashboard blocks (for the `Food` page)

- **`:::kitchens`**: a card per kitchen with counts (items, use soon, to buy),
  the current one marked, tap to open.
- **`:::use-soon`**: urgent items across kitchens, grouped by kitchen, with the
  same quick actions as the rail.
- **`:::cookable{kitchen=current}`**: recipes ranked for the current kitchen
  by coverage and by how much use-soon stock they use, each with its missing
  items as chips.
- **`:::recipes`**: a gallery of recipe cards (first image in the document,
  time, servings, coverage badge, last made), filterable by folder.

As built (2026-12-08):

- Five leaf blocks, not four: `:::shopping` (each kitchen's list, with
  "<other kitchen> has some") is its own block, finishing slice 3's lists.
  `/food dashboard` (command "Insert a Food dashboard") inserts all five
  under headings; each also stands alone.
- Every block on a page reads one snapshot from the UI-only
  `vault.kitchen.dashboard` action (`lib/dashboard.ts`), shared for a few
  seconds; a change from any block, or coming back to the tab after 15 s,
  reloads them all. Kitchens are listed by name.
- `:::use-soon`'s Used / Freeze / Toss go through UI-only `quickStock`;
  Undo (`restoreKitchen`) puts the pantry back only if nothing has changed it
  since. Toss is "out" for now, as on the rail, until the waste log.
- `:::cookable{kitchen=… limit=…}` defaults to the current kitchen, hides
  recipes the kitchen has nothing for, and asks "Where are you cooking?"
  when no kitchen is current. A document with several cards is one recipe,
  its counts added up.
- `:::recipes{folder=…}` pins a folder; otherwise chips filter by the folder
  each recipe sits in. The photo is the first `![[asset:…]]` (through the
  permission-checked content route, thumbnail rendition) or https image;
  without one, a calm tint per title.
- On public pages and with Kitchen off the blocks show a note: they read the
  viewer's own kitchens, so they never fetch outside the workspace.
- SDK: `navigateWorkspace` is exported from `@/lib/extension-api/react`.
- Toss logs to the waste log (§3.3), and `:::use-soon` shows its summary.
  A pantry on the same page fires `vault-kitchen:changed` after server writes
  (a toss, a Read-mode edit), and the dashboard blocks reload.

## 6. Agent actions

All workspace-scoped, under `vault.kitchen.*`, sharing one parser with the
UI. A kitchen is given by its name or document id; omitted means the current
kitchen.

| Action | Does |
|---|---|
| `listKitchens` | Kitchens with counts, and which is current |
| `getStock` | Structured items: name, location, amount, dates, freshness state, days left, estimated or printed; filters by kitchen, location, state |
| `useSoon` | The urgent items, most urgent first |
| `adjustStock` | A batch of changes in one call: add (merges or adds a batch; restocks a line that ran out; puts a To-buy line away where that item lived, else by kind, else on the shelf, and says where: "Lemons put away in Pantry: nothing said where it goes…"), use, set, out, toss, open, move (location or kitchen), buy (a name the kitchen never had goes under To buy, with `amount`), unbuy (takes a To-buy line off), with optional dates |
| `shoppingList` | Read the list (2026-12-11): stock to restock and To-buy lines, each with amount, note, `ticked` (`:got`) and other kitchens that have it |
| `addToShoppingList` | Names, or `{ name, amount, note }` (2026-12-11): a stock line gets `:buy`, anything else a To-buy line ("2 lb Ground beef — for sauce"); already listed is left alone |
| `matchRecipes` | Recipes ranked for a kitchen: coverage, missing items, use-soon items used |
| `saveRecipe` | "Save this recipe" (added 2026-12-09): a recipe from a link, caption, photo or pasted text written like the user's own (intro, source, `## Ingredients` with the card, numbered `## Instructions`, tips) into a food folder by name ("Mains") inside the folder's template; refuses a title already there; returns how much each kitchen has (`lib/save-recipe.ts`). Host: `documents.create` takes `folder` (id or path) and `inTemplate` |
| `cookWith` | "What can I make with X?" (added 2026-12-09): X found loosely (a shared word, or the same kind: "fish fillets" finds tilapia). Returns the kitchen passed in, else every kitchen that has X (else every kitchen), each with its matches, whole stock and saved recipes that use X, and which is the stored current one. The agent picks the kitchen from the conversation; the action does not (`lib/ideas.ts`) |
| `cookRecipe` | The "I made this" preview; `apply: true` writes it |

UI-only actions (`agent: false`, not offered to agents; each permission-checked
through the kitchen's document write), added by `33_KITCHEN_POLISH_PLAN.md`
(2026-12-11): `shopTick` (the dashboard's `:::shopping` ticks one line `:got`),
`foodPageStatus` (whether to offer "Set up the Food page") and `setUpFoodPage`
(adds the dashboard to the food folder's hub, the document directly in it
titled like it, under its text; creates it with just the dashboard when
missing), `dismissUndated` (date triage's "Not sure", in the user's own
settings), next to the existing `editPantry`, `quickStock`, `restoreKitchen`,
`logWaste`, `moveToKitchen` and `dashboard`.

Plus a line in the MCP server instructions, and a `.kb` note (user data, not
code) saying which kitchens exist and whose they are. The user said on
2026-12-09 that the usual question is "what can I make with X?", answered
with a dish the agent invents from that kitchen's stock (`cookWith`); a saved
recipe comes up only when it fits well. Open "what should I make?" questions
start from `useSoon` and `matchRecipes`. A meal-idea request then reads: what needs using → recipes
that use it → missing items → an offer to add them to the list. The agent can
also suggest dishes that are not in the recipes yet.

## 7. Host work this needs (general, for every extension)

The SDK cannot do all of this yet. Per `extensions/README.md`, each gap is
built into the host generally, never special-cased for this extension.

1. **Container widgets in Live mode.** A manifest lists containers in
   `syntax.widgetContainers`; their render contribution is
   `{ form: "container", live: "widget" }`. The Live engine replaces the
   container's lines with the component, like a leaf block, and reveals the
   source the same way. Containers not listed keep `live: "source"`.
2. **A widget edits its own body.** In Live mode a container widget receives
   `editBody(update)`: `update` gets the body as it is in the editor now and
   returns the new one, applied as one minimal CodeMirror change, so it is
   instant, undoable and merged live with other editors. Read mode stays
   read-only for every block (`canEdit: false`); agents and other surfaces
   write through actions. Built 2026-12-09 without a host change: in Read
   mode the pantry asks `widgetContext` whether the viewer may edit this
   kitchen (`self.canEdit`, decided on the server) and then applies the same
   ops through UI-only `editPantry`, shown at once and undone with
   `restoreKitchen`.
3. **Reading and updating other documents.** Workspace actions get
   `documents.listInFolder` (documents under a folder the user can read, with
   their Markdown), `documents.read` and `documents.update(id, updater)`
   (read-modify-write on the live document, permission-checked, conflict-free
   through the collab session). Blocks that need other documents (recipe
   coverage, the dashboard, cross-kitchen hints) call a UI action
   (`agent: false`) instead of widening `loadRenderData`.
4. **The natural date grammar** (`lib/tasks/natural-date.ts`) exported through
   the SDK for the find-or-add bar and the date fields.
5. **Agenda items from Markdown.** Built 2026-12-09:
   `loadWorkspaceAgendaEvents` also receives the viewer's settings for the
   extension and a read-only `documents.listWithMarkdown`, may return a
   promise, and a throw drops only that extension's items
   (`server/extension-agenda.ts`). Kitchen puts each in-stock item's use-by
   day in the agenda's window ("Milk expires", "Use the Spinach"), and past
   ones on its first day ("Check the Yogurt", "… is past its date"), unless
   the user turns off **Expiries on the agenda** (`agendaExpiries`).

## 8. Not now

- Nutrition, macros, calorie counts.
- Barcode scanning (it would need a camera library or an outside service).
- Price tracking.
- Meal planning on a calendar (cooking log first; a planner may follow).
- Push reminders for expiries: they wait on the reminders Tasks has planned.

## 9. Settled with the user (2026-12-07)

1. The name "Kitchen" and the `:::pantry` / `:::ingredients` syntax.
2. The rules live in a hidden `Food/.kitchen` note (readable by agents), not
   in Settings.
3. Dans will use her kitchen document herself: it is shared with her, and
   edits merge live. The current-kitchen choice stays per user.
4. Calm amber "check it" for past-estimate items; red only for a passed
   printed date (§4).

## 10. Open steps

| Slice | State | What |
|---|---|---|
| Mockup | Built 2026-12-07 | Clickable canvas (link in the State line): pantry phone screen with use-soon rail, rings, amount controls, find-or-add, item sheet, shopping mode and date triage; recipe card with scaling, units, kitchen switch, match confirmation, cook mode with timers and "I made this"; the `Food` page. Waiting on the user's reactions before slice 0 |
| 0. Host groundwork | Built 2026-12-07 | §7 items 1–4: `syntax.widgetContainers` and `live: "widget"` containers (contract test), `editBody` through a minimal CodeMirror change, extension widgets keeping React state across edits (`updateDOM`), `documents.listWithMarkdown` / `read` / `update`, `updateSettings` for mutating actions, `@/lib/extension-api/dates` with a past direction. Documented in `extensions/README.md`, `docs/reference/editor.md` and an amendment in `docs/23_EXTENSION_SDK_PLAN.md` |
| 1. Model | Built 2026-12-07 | `extensions/kitchen/lib/` (pantry, freshness, quantity, ingredients, match, quick-add, ops, blocks, kitchens); 36 unit tests on real lines. The `.kitchen` rules note followed in slice 5 |
| 2. Kitchen page | Shipped 2026-12-07; Read mode 2026-12-09 (`6b8f793`) | `PantryBlock.tsx`: rings, use-soon rail with Used / Freeze / Toss, location tabs (columns on wide blocks), steppers, level gauge, find-or-add with preview and batches, item dialog (location, amount, dates with natural input, used up, tossed, list, move to another kitchen, remove), Out group, undo toast, "You're here" / "I'm here now". Actions `listKitchens`, `getStock`, `useSoon`, `adjustStock`, `shoppingList`, `setCurrentKitchen`, and UI-only `widgetContext`, `moveToKitchen`, `editPantry` (Read mode, §7 item 2). `e2e/kitchen.spec.ts` and `e2e/kitchen.phone.spec.ts` green. Left: a browser check by the user on a phone |
| 3. Shopping | Mostly built 2026-12-07 | Shopping dialog with cross-kitchen hints, add to list, bought-date chips and Put away; the `shoppingList` action; the cart toggle on Out items. The dashboard's lists are the `:::shopping` block (slice 7) |
| 4. Moving in | Shipped 2026-12-09 (`6b8f793`) | Date triage dialog; the paste sheet and "Insert pantry" around a selection (§5.4 "As built"), `lib/paste.ts`. The user's Ems and Dans documents converted with `wrapAsPantry` on 2026-12-09 (wording kept; three remarks became Low, one a note). Left: dating their stock, which the user does with "Sort them" |
| 5. Ingredient card | Shipped 2026-12-08 | `IngredientsBlock.tsx` (`:::ingredients` widget container): serves stepper (or ×½–×4 without `serves`), As written / Metric / US (kept per browser), kitchen switch (segmented up to three, a menu beyond), coverage bar and counts, have / low / missing / staple / maybe dots, "at <other kitchen>" hints, Yes/No on likely matches, Add N missing to the list, tick-off for the session; works in Read mode. `lib/rules.ts` (the `.kitchen` note), `lib/recipes.ts` (coverage, ranking), the `list` pantry op, `wrapAsIngredientCard`. Command "Make an ingredient card" (wraps a selection, or inserts an empty card), slash `/ingredients`, toolbar button. Actions `matchRecipes`, `addToShoppingList`, `rememberMatch`, UI-only `recipeContext`; shelf-life overrides now apply to every freshness estimate. Unit tests and `e2e/kitchen.spec.ts` green. Left: agent actions against a real MCP chat (slice 8) |
| 6. Cooking | Shipped 2026-12-08 (`2564c8d`) | `CookMode.tsx` (full screen, a step at a time, progress, timers from step text, ingredient sheet sharing the card's ticks, Wake Lock), `MadeThis.tsx` (per-item Keep / less / used up, leftovers), `lib/steps.ts`, `lib/cook.ts`, `updateBlockAttributes` for the cook log. Actions `cookRecipe` (agent: preview, or apply the suggestions with `skip` and `leftovers`), UI-only `recipeDetails` and `applyCook`. Unit tests and `e2e/kitchen.spec.ts` green. Not checked: the timer alarm firing (the test does not wait 3 minutes), Wake Lock on a real phone |
| 7. Dashboard | Shipped 2026-12-09 (`3dcb7c7`) | `FoodBlocks.tsx` (`:::kitchens`, `:::use-soon`, `:::shopping`, `:::cookable`, `:::recipes`), `lib/dashboard.ts`, `Ring.tsx`; UI-only actions `dashboard`, `quickStock`, `restoreKitchen`; `/food dashboard`. Left: the user's real `Food` page, a recipe photo seen in a browser |
| 8. Agents | Shipped 2026-12-09 (`6b8f793`); `cookWith` built 2026-12-09 | The Kitchen line in the MCP instructions (now leading with `cookWith`); the `.kb/me/Kitchens` note. Every recipe in `Food` got an ingredient card on 2026-12-09, which showed matching gaps now fixed: mixed fractions ("1 1/2 tbsp"), amount and packaging words ("garlic cloves" finds "1.5 heads garlic", "dark soy" finds "Soy sauce"), substitutes judged by what an item is ("cans tuna (in olive oil)" is not an oil; "parmesan" is not "Parmesan green beans"), a fish family, more pasta shapes. Left: a real chat asking "what can I make with …"
| 9. Waste log and agenda | Built 2026-12-09 (`6b8f793`, shipped) | The waste log in the rules note (§3.3), its line under `:::use-soon`; agenda expiries (§7 item 5) with the `agendaExpiries` setting. Unit tests (`lib/agenda.test.ts`, the waste log in `lib/recipes.test.ts`) and e2e green |
| 10. Verification | Built 2026-12-09 (`6b8f793`, shipped) | `e2e/kitchen.phone.spec.ts` (Pixel 7, touch: pantry and its sheet, paste, dashboard, cook mode) beside the desktop `e2e/kitchen.spec.ts` (7 tests); the user guide `content/docs/extensions/kitchen.md`, listed in "Extensions and settings" |
| 11. Save this recipe | Shipped 2026-12-09 (`932e2f1`) | Asked for by the user. `saveRecipe`, `lib/save-recipe.ts` (unit tests), the host's `documents.create` with `folder` and `inTemplate` (`server/extension-documents-create.integration.test.ts` against Postgres: filed by path inside the inherited template, a viewer and a stranger refused), the MCP line and the `.kb` note. Left: a real chat saving a recipe from a link or a screenshot |
