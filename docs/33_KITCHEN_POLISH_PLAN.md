# Kitchen Polish Plan (the second pass)

> **State:** Done. Shipped 2026-12-11; left only a check on the user's phone
> (`STATUS.md`). Approved by the user the same day (all four decisions in §9 as
> recommended). Written after the user tried Kitchen in their own vault and
> found it "lacking in polish, not mature enough", with phone layout bugs on
> the first pantry they opened. This plan is the result of an audit of every
> Kitchen screen at phone size on the user's real pantry and recipe text. It
> replaces §5 of `32_KITCHEN_PLAN.md` where the two disagree. Still
> unverifiable without the user's phone (§8): the dock and a sheet's text
> field with a real on-screen keyboard, the screen staying awake in cook mode,
> and the timer alarm.

## 1. Why a second pass

`32_KITCHEN_PLAN.md` was built slice by slice against tidy fixtures: four or
five dated items per test. The user's real kitchens are 30–40 items, almost
all without a date, pasted from quick notes ("1 Lemons", "Ground beef (extra
1 lb for meat sauce)", a spice line with seven names). On that content the
feature breaks in ways no test saw, and its design choices stop holding.

The audit (2026-12-11): the user's Dans and Ems pantries, two recipes and a
dashboard page copied into the local stack, opened on a 412 px touch
viewport, every screen and sheet captured in Live and Read mode, widths
measured. Findings are in §2; each is something seen, not guessed.

## 2. What the audit found

### 2.1 Broken on a phone

| # | What happens | Cause |
|---|---|---|
| B1 | Pantry rows are 509 px wide inside a 372 px card. In Live mode the whole editor scrolls sideways (one tap on a row control shifted the page 136 px and cut off every item name). In Read mode the amount controls (stepper, level, amount) are clipped off the right edge, so a pantry cannot be adjusted there at all. | `.vault-pantry-sections` is a grid whose column has no `minmax(0, 1fr)`, so one long unbreakable line (the spice group's seven names) sets the width of every row. |
| B2 | In Live mode the find-or-add bar and the cart are not at the thumb. They sit below the last row: 39 rows, about seven screens down. In Read mode the same bar sticks correctly. | `position: sticky` has no effect inside the Live editor's widget. |
| B3 | The Undo toast is never seen in Live mode: it is positioned the same way, so it appears off-screen near the bar. Every "Undo" the design relies on is invisible. | As B2. |
| B4 | One tap on a Low level gauge marks the item out. With B3, the item silently disappears from the list. | The gauge steps down on tap and Low steps to out. |
| B5 | The editor toolbar is see-through on phones: the pantry's title, tabs and the recipe card's units switch show through it and cannot be tapped while under it. | Host chrome, not Kitchen (§7). |
| B6 | The item sheet is three quarters of the screen and its actions are at the very bottom in a 2×2 grid plus an orphan fifth button; the shopping sheet's "Put away" starts below the fold. Nothing is pinned. | Sheets are one scrolling column. |

Not checked here, and likely wrong for the same reason as B2: where the bar
and the sheets' text fields sit when the on-screen keyboard is open. A
browser emulator has no keyboard; §8 puts this on a real-phone checklist.

### 2.2 Things the interface cannot do

- **Fix an item.** The sheet cannot rename an item, edit its note, type an
  exact amount, or change how it is counted. "Eggs" with no number offers
  Full / Half / Low and no way to say 12. The only way to correct "1 Lemons"
  is Source mode.
- **Open a group.** Tapping "Spices" opens the generic sheet (Full / Half /
  Low, three date fields); the seven spices are not listed and cannot be
  added to or removed.
- **Top up.** Adding something already in stock always makes a second
  "batch" line, in the bar ("You have some already. Add a new batch?") and
  not at all in the paste sheet ("Already here", unticked).
- **Keep a shopping tick.** Ticks in the shopping sheet are page state: a
  reload or the phone locking in the shop loses them.
- **Buy an amount.** The list has names only. The user works around it in
  the name: "Ground beef (1 lb)", "Ground beef (extra 1 lb for meat sauce)".
- **Shop from the dashboard.** `:::shopping` is read-only chips.

### 2.3 Wrong or misleading

- **Amount chips ignore the unit**: 2 L of milk offers "Used 100 L" and
  "Used 250 L".
- **Shelf life picks the wrong rule**: "Pasta sauce (4 cheese, tomato)",
  opened four days ago, shows "~3 wk left". The word "cheese" matches the
  hard-cheese rule (28 days opened) before "pasta sauce" (5 days). Rules are
  tried in list order; the longest matching keyword should win.
- **A remark counts as an ingredient**: "Additional cheese for topping as
  needed for full coverage" is one of Mac & Cheese's "15" and appears on the
  dashboard as a chip reading "needs Additional cheese for topping as needed
  for full coverage". `32_KITCHEN_PLAN.md` §3.2 says such lines are shown but
  never matched.
- **A quantity becomes a name**: "1.5 heads garlic" is listed under that
  name in "I made this".
- **"I made this" guesses too boldly**: cream marked Low is preselected as
  "Used up" by a recipe taking one cup.
- **Things never stocked are "out"**: Cucumber and Onion, added to the list
  and never owned, are struck-through rows in the Out group of a location.

### 2.4 Noise

- 37 of 38 rows show a dashed ring and the words "no date". The ring is the
  feature's signature, meant to make urgency visible at a glance; here it is
  wallpaper, and the one dated item does not stand out.
- A permanent dashed chip, "37 items have no date · Sort them", and a
  triage that then asks about salt, soy sauce and sugar one card at a time.
  A date only matters for things that go off.
- Every item without a number has a boxed "Have" button that only opens the
  sheet, which the rest of the row already does.
- Rows are 70 px tall: 39 items is seven screens.
- The header repeats the document's title in large serif directly under the
  document's own title, and always shows three counts, zeros included
  ("0 to use soon").
- The dashboard's use-soon list spends two lines and a full-width "Used"
  button on each item; kitchen cards show large zeros.
- On recipe cards every ingredient the kitchen has gets a filled white dot,
  so the few that matter (low, missing) are hard to find; a full bar, "14 of
  14" and "You have everything" say one thing three times; the card's
  "Ingredients" label sits under a document heading "Ingredients".

### 2.5 Inconsistent

- Three toasts (pantry, dashboard, recipe card), each placed and timed
  differently.
- Native checkboxes and selects in the paste sheet and "I made this";
  custom ones everywhere else.
- Too many words for leaving stock: Used, Used up, Out, Tossed, Remove
  line; and for arriving: Add, Restock, Put away, new batch.
- Dates read "Sat 21 Nov", "exp Yesterday", "Mon 4 Jan 2027 (estimate)",
  "1d left est.".
- `PantryBlock.tsx` is 1,191 lines holding the list, four sheets and the
  bar; the shared pieces exist only as CSS class names.

### 2.6 Missing around it

- The user's `Food` page is empty. Nothing in the product leads to
  `/food dashboard`; the dashboard was built and never met its user.
- Kitchens link back to the hub through a hand-written "Back to Food" line.

### 2.7 What is good and stays

Cook mode (one step, large type, timers). The quick-add grammar and its
preview. The recipe card's scaling and kitchen switch. The freshness model
(§4 of the first plan). The Markdown format for stock. The agent actions.

## 3. Principles for the second pass

1. **A pantry is kept in seconds, not filled in.** Missing information is
   silent. Nothing nags. An item with only a name is a complete item.
2. **Dates are for things that go off.** Fridge and freezer items, and kinds
   with a short shelf life, can be dated and show a ring. Salt never asks.
3. **One obvious action per row; the rest is in the sheet.** No single tap
   removes anything.
4. **The phone is the design target.** Every screen is specified at 360 px
   wide with the keyboard open, then widened. The primary control is always
   on screen.
5. **What you can see you can fix.** Name, amount, how it is counted, place,
   dates and note are all editable from the sheet.
6. **Shopping is a list of its own**, not a flag on stock.
7. **One set of parts, one set of words.**

## 4. The design

### 4.1 Words

| Word | Means | Replaces |
|---|---|---|
| Add | New stock | "Add as a new batch" |
| Used up | None left; the item moves to Ran out | "Used", "Out" |
| Tossed | Thrown away; also logged as waste | |
| Ran out | The group of used-up items | "Out" |
| Restock | Back in stock, dated today | "Put away" outside shopping |
| Put away | Restock everything ticked in the shopping list | |
| Delete | Remove the item for good | "Remove line" |
| about | An estimate | "est.", "(estimate)" |

Dates: "today", "yesterday", "3 days ago", then "21 Nov"; a year only when it
is not this one. Never a weekday.

### 4.2 Shared parts (`extensions/kitchen/ui/`)

Built once and used by every Kitchen screen:

- **Sheet**: title row, scrolling body, **pinned footer** for the one or two
  main actions. On phones a bottom sheet no taller than 85% of the visible
  viewport (measured with `visualViewport`, so it shrinks above the
  keyboard); a dialog on wide screens.
- **Toast**: one per page, fixed to the viewport above the app's bottom
  navigation, with Undo. Through a host API (§7) so it is not tied to where
  the block is scrolled.
- **Dock**: the add bar, fixed above the bottom navigation while its pantry
  is on screen, riding above the keyboard when it opens (§7).
- **Row, Chip, Segmented, Stepper, Checkbox, Select, IconButton**: one
  height scale (44 px touch target, 36 px drawn), one text scale (15 / 13 /
  11 px). Serif only for a sheet's title, at 1.25 rem.

`PantryBlock.tsx` splits into the list, the item sheet, the shopping sheet,
triage and the dock, one file each.

### 4.3 The pantry on a phone

```
┌──────────────────────────────────────┐
│ Dans                     ● You're here│   name hidden when it equals
│ 38 items · 8 to buy                   │   the document's title
├──────────────────────────────────────┤
│ USE SOON                              │   only when something is urgent
│ ◔ Spinach            today    Used  ⋯ │   a short list, not a side-scroll
│ ◑ Yogurt             2 days   Used  ⋯ │
├──────────────────────────────────────┤
│ (All) Fridge 15  Freezer 3  Pantry 20 │
│ FRIDGE                                │
│   Eggs                        − 12 +  │   one line, 44 px
│   Gochujang                           │   nothing to say: nothing shown
│   Milk                           2 L  │
│ ◔ Shredded cheese                Low  │   second line only when it
│   opened 5 Dec · about 1 day left     │   carries information
│   Chicken slices                      │
│   close to expiry                     │   a note is information
│ ▸ Ran out · 3                         │
└──────────────────────────────────────┘
┌──────────────────────────────────────┐
│ ＋ Add or find…                  🛒 8 │   the dock, always at the thumb
└──────────────────────────────────────┘
```

- **Header.** Counts show only what is not zero. No undated chip.
- **Rows.** One line by default: ring (only for a dated item), name, and on
  the right the amount as it is: a stepper for a count, text for a measure
  or a level, nothing for "have it". The whole row opens the sheet. A second
  line appears for a freshness state worth knowing, a note, or more than one
  batch. About three screens for 39 items instead of seven.
- **Level** is text ("Low", in amber) and opens the sheet. No tap-to-step.
- **Stepper** at 1: minus shows "Eggs used up · Undo" in the toast, which is
  now visible.
- **Use soon** is a short vertical list (three shown, "2 more" expands),
  each with Used up and a ⋯ menu (Freeze, Tossed). Side-scrolling cards go.
- **Ran out** is collapsed; a row is the name, "on the list" where true, and
  a quiet Restock. No strike-through, no cart toggle (that is in the sheet).
- **Undated things.** Under Use soon, only when the fridge or freezer holds
  undated items of a kind that goes off: a plain link, "9 things in the
  fridge have no date". It opens triage for those only, starting with "All
  of these came in…: this week / a few weeks ago / not sure". "Not sure"
  dismisses the link for that kitchen until something new arrives undated.
- **Width.** No element in the block is ever wider than the block; long
  names and group lines wrap to two lines, then ellipsis.

### 4.4 The item sheet

```
┌──────────────────────────────────────┐
│ Pasta sauce, 4 cheese            ✎  ×│   tap the name to rename
│ Fridge · opened 7 Dec · about 1 day   │
├──────────────────────────────────────┤
│ How much                              │
│ [  600  ] ml      −¼   −½             │   the number is a field
│ Counted as: amount ▾                  │   count / amount / level / just have it
│ Where    (Fridge)  Freezer  Pantry    │
│ Bought   —                         ›  │   one line each; tap opens a
│ Opened   7 Dec                     ›  │   small picker: Today, Yesterday,
│ Best before  —                     ›  │   a calendar, Clear
│ Note     from mum                  ✎  │
├──────────────────────────────────────┤
│ [ Used up ]   [ Add to list ]      ⋯  │   pinned; ⋯ = Tossed, Move to
└──────────────────────────────────────┘   <kitchen>, Delete
```

- Everything on the line is editable here (principle 5).
- Amount shortcuts are fractions of what is there, so they are right in any
  unit.
- The three date rows collapse to one "Dates" row for shelf-stable items.
- **Batches**: when an item has several, the sheet lists them ("2 · bought
  9 Dec", "2 · bought today"), each with its own stepper; the row on the
  list shows the total.
- **A group** ("Spices") gets its own sheet: its members as chips with ×,
  a field to add one, and Delete. No amount, no dates.

### 4.5 Adding

- **The dock's field** is "Add or find". Typing filters the list in place
  and shows suggestions in a panel above the field; the list does not
  vanish. Each parsed entry is a line in the panel with its place and date
  as chips that can be tapped to change before adding.
- **Something already in stock**: a count is topped up ("Eggs: 6 → 18") when
  the existing line has no date or the same one; otherwise it is added as a
  separate line and the panel says why ("kept apart: bought on a different
  day"). Several entries at once flag each existing one the same way.
- **Names** get a capital first letter as they are added.
- **Paste a list** moves into the panel ("Paste a list" appears when the
  field is focused and empty) and stays in the empty state. Existing counts
  can be topped up; its checkboxes and selects are the shared parts.

### 4.6 Shopping

The list becomes a real list (decision 1 in §9):

```md
:::pantry
### Fridge
- Mayo :level[low] :buy
…
### To buy
- 2 lb Ground beef — one for meat sauce
- Cucumber :got
:::
```

- As built (2026-12-11): the pantry writes amounts the way stock lines do
  (`- 2lb Ground beef — one for meat sauce`; `2 lb` is read too), `:got`
  also ticks a stock line's `:buy`, and a new place is added before the
  section so it stays last. Put away never leaves a line ticked: where the
  sheet cannot tell, it asks; where nothing can be asked (an agent, the
  `putAway` op without a place), the thing goes on the kitchen's shelf and
  the agent is told so.
- A reserved **To buy** section inside the pantry holds things to buy that
  are not stock: an amount, a name, a note. Stock lines keep `:buy` for
  "running low, get more". The list is both, in one place.
- `:got` is a tick, written to the document, so it survives a reload and is
  shared live with whoever else is shopping.
- **Put away** turns each ticked To-buy line into stock (in the place that
  item lived before, else by its kind, asking only when neither is known)
  and restocks ticked stock lines; amounts carry over.
- Existing `:out :buy` lines that were never stock are moved into To buy
  the first time the pantry is edited through the interface, so nothing
  changes hands silently in Source.
- **The sheet** is full screen on a phone: big rows, a field pinned at the
  bottom to add, "Put away N" pinned above it once something is ticked.
  "<kitchen> has some" hints stay.
- **`:::shopping`** on the dashboard becomes the same list, tickable, one
  section per kitchen, so one trip can cover both homes.
- Agents: `shoppingList`, `setBuy` and `addToShoppingList` read and write
  the same lines; `addToShoppingList` gains an optional amount.

### 4.7 The recipe card

```
┌ Serves − 2 +                        ⋯ ┐   ⋯ = units, scale presets
│ At Dans ▾ · 2 missing · Add to list   │   one line; no bar when complete
├───────────────────────────────────────┤
│ ☐ 3 tilapia fillets (100 g each)      │   the box ticks off while cooking
│ ☐ 200 g fettuccine                    │   no mark: you have it
│ ☐ 1 cup 18% table cream           low │
│ ☐ 2 tsp smoked paprika        missing │
│ ☐ 288 g sharp cheddar                 │
│     Use your Shredded cheese? Yes  No │
│   Additional cheese for topping…      │   a remark: no box, not counted
├───────────────────────────────────────┤
│ [ ▶ Cook ]              I made this   │
└───────────────────────────────────────┘
```

- Marks only for exceptions: low, missing, "at <other kitchen>", to confirm.
- A line with no quantity that matches nothing in any kitchen and reads as a
  sentence is a remark: shown, not counted, never "needed".
- The card's own "Ingredients" label is dropped when the block follows a
  heading that already says so.
- **I made this**: the default is Keep unless the arithmetic is certain
  (whole counts, convertible units). Levels are never preselected as used
  up. Leftovers is a small stepper, not a native checkbox.
- **Cook mode**: under each step, the amounts of the ingredients that step
  names ("3 tbsp butter · 4 garlic cloves"). The timer chip reads "20 min".

### 4.8 The Food page

- **Set up**: when Kitchen is enabled, a food folder is set and its hub
  document is empty, the Kitchen settings panel and the pantry's empty state
  offer "Set up the Food page", which inserts the dashboard. For this user,
  an agent fills `Food/Food` once (decision 4).
- **`:::kitchens`**: one compact row per kitchen: name, "You're here" or
  "I'm here now", and only the non-zero facts ("8 to buy · 6 to use soon").
- **`:::use-soon`**: the same one-line rows as the pantry's Use soon list.
- **`:::cookable`**: a missing ingredient chip shows the ingredient's name
  only; remarks never appear.
- **`:::recipes`**: smaller titles, photo first, two facts under it.

### 4.9 Correctness fixes carried by this pass

The longest matching keyword picks the shelf-life rule; leading decimals
and unit-like nouns ("1.5 heads garlic") parse as an amount; triage and
rings apply only to kinds that go off.

## 5. What this does not change

The Markdown format apart from the To buy section and `:got`; the freshness
states; the agent actions' names; the rules note; cook mode's shape; the
"Not now" list in `32_KITCHEN_PLAN.md` §8.

## 6. Ideas held back

Swipe gestures on rows (two taps through the sheet are enough, and swipes
fight the editor's own scrolling); sorting a location by urgency (the
document's order is the user's); barcode scanning; a combined cross-kitchen
stock view.

## 7. Host work (general, for every extension)

1. **Widgets cannot widen the editor.** A Live widget's wrapper gets
   `max-width: 100%` and clips sideways overflow, so no block can make a
   document scroll horizontally. Contract test.
2. **An opaque toolbar on phones**, so document content does not show
   through it or sit under it untappable (B5).
3. **`toast` in the extension API**: one viewport-level toast with an
   optional Undo, placed above the mobile navigation. Tasks' own toast
   (`lib/workspace-toast`) moves onto it if it fits.
4. **A dock slot**: a block may mount one bar fixed above the mobile
   navigation while the block is on screen; the host places it and lifts it
   above the keyboard (`visualViewport`). One dock at a time, the block
   nearest the middle of the screen.

Items 3 and 4 widen the extension API; `extensions/README.md` and
`docs/23_EXTENSION_SDK_PLAN.md` record them when built.

## 8. Verification

- **A real-content fixture**: `extensions/kitchen/fixtures/real-pantry.md`,
  the shape of the user's own list (40 lines, undated, long names, a spice
  group, never-stocked list items).
- **A phone matrix** in `e2e/kitchen.phone.spec.ts`: 360×640 and 412×915,
  Live and Read. For each screen and sheet it asserts: no element in the
  block is wider than the block; the document has no sideways scroll; the
  dock is on screen without scrolling; the toast is on screen after an
  action; a sheet is no taller than the viewport and its footer is on
  screen. These would have caught B1–B4 and B6.
- **Screenshots** of each state kept as test output, looked at before
  shipping a step.
- **On the user's phone** (cannot be emulated): the dock and a sheet's text
  field with the keyboard open; the screen staying awake in cook mode; the
  timer alarm.
- Unit tests for the shelf-life choice, remarks, top-up, and the To buy
  section's parse and put-away.

## 9. Decisions (all agreed by the user, 2026-12-11)

1. **Shopping format** (§4.6): a `### To buy` section and `:got`, moving
   never-stocked `:out :buy` lines into it. Recommended. The alternative
   keeps today's format and only fixes the sheet.
2. **Dates only for things that go off** (§4.3): shelf items stop showing
   "no date" and are never asked about. Recommended.
3. **A fixed add bar** (§4.2, §7 item 4): it stays at the bottom of the
   screen while a pantry is on it, which needs the host dock slot.
   Recommended; the alternative is a bar at the top of the block.
4. **Fill the empty `Food` page** with the dashboard now.

## 10. Open steps

| Step | State | What |
|---|---|---|
| 0. Stop the bleeding | Done 2026-12-11 | B1 (grid column `minmax(0, 1fr)`, sub-lines wrap to two lines), B4 (a Low tap opens the sheet, never marks out), amount chips as fractions ("Used a quarter", "Used half"), longest keyword picks the shelf-life rule (user rules still first), remarks (`CoverageRow.remark`) shown but never counted or missing, host items 1 (widget wrapper and Read-mode block wrapper `max-width: 100%; overflow-x: clip`) and 2 (opaque toolbar under 640 px). Verified: tsc, eslint, vitest `extensions/kitchen`, `kitchen.phone.spec.ts` (new real-pantry test, Live and Read) and `kitchen.spec.ts` |
| 1. Parts and words | Done 2026-12-11 | Host: `showToast`, `ExtensionDock` (§7 item 4, built here so the bar is at the thumb in Live mode: B2, B3) and `useViewportInsets` in `@/lib/extension-api/react`; `lib/viewport-insets.ts`, `lib/extension-host/dock.ts`; the toast clears the phone navigation, the dock and the keyboard, and moves to the top while a sheet is open. Kitchen: `ui/` (`Sheet` with pinned footer, B6; `Row`, `Menu`, `Button`, `IconButton`, `Chip`, `Segmented`, `Stepper`, `Checkbox`, `Select`) and `ui/words.ts` (§4.1, dates "today / yesterday / 3 days ago / 21 Nov", "about 2 days left"); `PantryBlock.tsx` split into `pantry/` (block, row, dock, item, shopping, triage and paste sheets); the item sheet's footer is Used up · Add to list · ⋯ (Tossed, Move to, Delete); three toasts → `showToast`; native checkbox/select in paste and "I made this" → shared parts; styles split into `app/styles/kitchen-{ui,pantry,recipe,food}.css`. No redesign beyond that. Verified: tsc, lint (23, the baseline), vitest (938 incl. `words.test.ts`, `dock.test.ts`), `kitchen.phone.spec.ts` (new: dock and toast at the thumb in Live and Read on the real pantry, sheets fit with their footer on screen, typing in the dock writes nothing until Add, two pantries one dock, none without a pantry; also checked once at 360×640), `kitchen.spec.ts`, the desktop-app toast specs, `npm run build`. Not verifiable here: a real on-screen keyboard |
| 2. The list | Done 2026-12-11 | §4.3 as designed. Header: the name only when it is not the document's title (`widgetContext` returns `self.title`), counts only when not zero. Rows through `Row` (new `meta` prop for amount words inside the open button, `pressed` for ticks): a ring column only in a section where something is dated and goes off; stepper for counts, words for measures and levels ("Low" amber), nothing for "have it". `goesOff` in `lib/freshness.ts`: anything in the freezer; in the fridge, a life of 30 days or less (fridge, else opened, else shelf; no rule = a week), so mayo, mustard, butter, hard cheese and ferments keep quiet; on a shelf, short shelf lives only (bread, fruit, vegetables). Use soon: three, "N more", Used up + ⋯ (Freeze, Tossed). Ran out: collapsed, no strike-through, "on the list", quiet Restock. Undated link and triage for fridge/freezer things that go off, all at once first (This week / A few weeks ago / Not sure), then one at a time; "Not sure" is kept per user in the Kitchen settings (`undatedSeen`, written by the UI-only `dismissUndated` action): settings are the user's own and need no document, while the rules note is shared and meant to be read. Parsing: leading decimals ("0.5 Cabbage") and counting words ("1.5 heads garlic", "2 cans of tuna") read as amounts (a measure in that word); `convert` treats a unit as itself, and `isCertain` (cook) wants whole ones for a counting word. Verified: tsc, eslint, vitest (`item-ops.test.ts`), `kitchen.phone.spec.ts` "the list…" (412 and 360 px, Live and Read) |
| 3. The dock | Done 2026-12-11 | §4.5 as designed: "Add or find" filters the list in place (a name that matches nothing leaves the list whole); the panel above the field lists each entry with place and date as `Select` chips, and what happens to stock there (`planAdd` in `lib/ops.ts`: a count or a measure on an undated or same-day line is topped up, "Eggs: 6 → 18"; otherwise kept apart with the reason; a line that ran out is restocked; an undated "have it" line gets the date). Entries scroll inside the panel, the Add button stays under them; the panel is at most 45% of the visible height. Focused and empty, the panel offers Paste a list (the bar's clipboard button is gone); the paste sheet tops up counts the same way. Departure: Paste a list stays a sheet opened from the panel, not inside it. Verified: `kitchen.phone.spec.ts` "the dock…" (incl. a 430 px tall viewport while focused, as close to a keyboard as an emulator gets). Not verifiable here: a real on-screen keyboard |
| 4. The item sheet | Done 2026-12-11 | §4.4 as designed: tap the name to rename (all batches), number field with unit `Select`, −¼ / −½, Counted as (count / amount / level / just have it), Where, date lines each opening Today / Yesterday / Pick a day / Clear (one "Dates" line for things that keep), note line, batches with their own steppers (tapping one picks it for the rest of the sheet), group sheet (members as chips with ×, a field to add one, Where, Delete). New ops `setNote`, `setMembers` (rename and `setAmount` existed); all go through `editBody` in Live mode and `editPantry` in Read mode (schema extended). Verified: vitest `item-ops.test.ts`, `kitchen.phone.spec.ts` "the item sheet…" (412 and 360 px, Live, and a note in Read mode) |
| 5. Shopping | Done 2026-12-11 | §4.6 as designed. Format: `### To buy` lines parse as items with `toBuy` (and `out`, `buy` set, so every stock reader skips them; not a location); `:got` ticks them and stock `:buy` lines; new places are added before the section. Ops `got`, `editBuy`, `putAway` (ticked To-buy lines go where that item lived, else by kind via `placeFor`, else the place the sheet asked for; left ticked when none says; ticked stock restocks, a level back to full), `migrate` (never-stocked `:out :buy` lines: shown under To buy at once, written on the first interface edit, which runs it before its own ops). `list` puts new names (with an amount and note) under To buy. Full-screen sheet: tick rows, ⋯ (Change amount or note, Take off the list), "Where does it go?" only when unknown, Bought select and Put away N above the pinned add field. `:::shopping`: the same lines per kitchen, tickable through the UI-only `shopTick` action (permission-checked `writeKitchen`), "Put away N in <kitchen>" link. Agents: `shoppingList` returns both kinds with amount, note, ticked; `addToShoppingList` takes `{ name, amount, note }` too; `adjustStock` buy of an unknown name lists it, unbuy removes a To-buy line, add of a listed thing puts it away; `getStock` and `listKitchens` never count To-buy lines. Verified: vitest (`shopping.test.ts`, `server.test.ts`, `dashboard.test.ts`), `kitchen.phone.spec.ts` "shopping…" (360×640) and `kitchen.spec.ts` (dashboard tick, put away and Undo) |
| 6. Recipe card and cooking | Done 2026-12-11 | §4.7 as designed: ⋯ menu for units and scale presets, one status line (kitchen `Select`, only the gaps, quiet Add to list), tick boxes with marks only for exceptions, remarks without a box (also dropped from `cookPlan`, `cookWith`), the label dropped under an Ingredients heading (a DOM look at the preceding element, since a container block is not given the document text; a heading separated from the card is not noticed), Cook / I made this footer. "I made this" is a `Sheet` with a pinned footer, Keep unless the sum is certain (`isCertain` in `lib/cook.ts`), levels never used up, leftovers a `Stepper`. Cook mode: step amounts (`ingredientsInStep`), timer chip "20 min" / "35–40 min". The stray badge in the cook footer is the Next dev indicator, dev only. "As written" now keeps each unit when scaled. Verified: tsc, eslint, vitest kitchen, `kitchen.spec.ts` (card, cook), `kitchen-recipe.phone.spec.ts` (360 and 412 px, Live and Read) |
| 7. The Food page | Done 2026-12-11 | `:::kitchens` compact rows with non-zero facts, `:::use-soon` rows (Used up, ⋯ Freeze / Tossed, three a kitchen then "N more"), `:::cookable` chips with the name only (`shortName`), `:::recipes` photo first with two facts. "Set up the Food page": actions `foodPageStatus` and `setUpFoodPage` (hub = document directly in the food folder titled like it, created when missing, dashboard appended under existing text), offered by `FoodPageOffer` in an empty pantry and described in the settings; the settings panel has no button field, so it is text only. The user's own page was filled by the orchestrator. Verified as step 6 |
| 8. Verification and guide | Done 2026-12-11 | Host: a block at a document's very start was revealed as raw Markdown by any edit from its own UI (the caret rests on its edge by default) and Undo then found no widget; `input.extension` edits never reveal now, and until the selection is first set the default caret selects no block, reveals no line and draws no active-line band (`caretPlacedField`, `isCaretPlaced` in `live-blocks.ts`). The toast's Undo and close are thumb-sized. Loose ends: Put away never leaves a line ticked: where it lived, by kind, else the kitchen's shelf (`putAwayPlace`); the sheet still asks, and an agent's `adjustStock` says where it put it; amounts pluralise in one place (`pluralUnit`: "2 cans", "1½ heads", "2 loaves"); `setUpFoodPage` tests, and a created Food page has no heading repeating its title. Review fixes (every screen at 360, 412 and 1440 px, Live and Read, light and dark): a row with a printed date says it once ("best before yesterday" in red, not "… · past date"); "12 eggs" fills in an "Eggs" line with no amount; kept-apart reasons in a person's order (one is open, a different day, no amount, the unit); a multi-batch top-up names its batch; closing the shopping sheet no longer opens the dock's panel; Best before offers Tomorrow; fresh rings are grey; four place tabs fit 360 px; the dashboard's Use soon rows read like the pantry's; "Put away N in …" looks like a link; scaled amounts round to kitchen fractions ("5¾ tbsp"); a product word or a sauce never matches the thing itself (evaporated milk ≠ milk, pasta sauce ≠ cavatappi); "I made this" leaves out group lines (Used up would have marked every spice out) and capitalises names; cook mode's footer keeps to the step's column on wide screens. Tests: the phone matrix (360 × 640 and 412 × 915, Live and Read) and a document that starts with a pantry or a card in `kitchen.phone.spec.ts`; unit tests listed in `docs/reference/testing.md`. Guide rewritten to match. Seen and left: the active toolbar stays translucent on desktop (host, before this branch); the Live dashboard's blank lines between blocks leave wide gaps; a ring column indents every row of a place that has one dated thing (kept, so names line up) |
