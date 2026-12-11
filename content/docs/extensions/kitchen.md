---
title: Kitchen
slug: kitchen
category: Extensions
order: 50
public: true
---

# Kitchen

Kitchen keeps track of what food you have, what needs using first and what to
buy, and checks your recipes against it. Everything lives in ordinary
documents: a **pantry** for each home, and an **ingredient card** in each
recipe. If you cook in more than one home, each home gets its own pantry.

Turn it on from **Settings → Extensions** (see [[guide:extensions-and-settings]]).
In its settings, pick your **Food folder**: the folder that holds your
pantries and recipes. Kitchen only looks there.

## Making a pantry

Type `/pantry` in a document, or use **Insert pantry** on the toolbar. A new
pantry starts with a Fridge, a Freezer and a Shelf.

If you already keep a list of what is in your kitchen, select it and choose
**Insert pantry**. The list becomes the pantry with its wording kept:
headings (or lines like `Fridge:`) become places, and remarks like "almost
out" or "close to expiry" become a low level or a note.

A pantry is plain Markdown underneath, so it reads well anywhere:

```md
:::pantry
### Fridge
- 12 Eggs :bought[2026-12-01]
- 2L Milk :exp[2026-12-12]
- Pasta sauce :level[half] :opened[2026-12-05]

### Shelf
- Spices: Salt, Pepper, Cumin
- 1.5 heads garlic
- Fusilli :level[low] :buy

### To buy
- 2 lb Ground beef — one for meat sauce
- Cucumber :got
:::
```

Headings are places. Each line is one thing: an amount first if it has one
(`12`, `2L`, `7x100g`, `1.5 heads`), then its name. The small tokens hold its
dates (`bought`, `opened`, `exp` for a printed date, `frozen`, `thawed`), a
level for things you don't count, and whether it is `:out` or on the list
(`:buy`). The **To buy** heading is the shopping list's own: things to buy
that you don't keep yet, with an amount and a note if you like; `:got` is a
tick. You rarely type these yourself: the pantry writes them for you.

## Using the pantry

Each thing is one line: its name, and on the right how much there is (a
**− 6 +** for a count, `2 L` for an amount, **Low** in amber). Tap the line
to open it. A second line appears only when there is something to know: a
note, a group's members, several batches, or that it needs using. Every
change shows a note at the bottom of the screen ("Eggs used up") with
**Undo**, so the last **−** on a count, the one quick way to use something
up, is never a mistake you can't take back.

Dates matter only for things that go off: anything in the freezer, most
fresh things in the fridge, bread and fruit on a shelf. Those get a ring that
empties as they age:

- **Grey**: fresh; the ring empties as it ages.
- **Amber, with days left**: use it soon.
- **Amber outline, "check it"**: past an *estimated* date. It may well be
  fine, so have a look.
- **Red, "past date"**: past a date printed on the pack.

Salt, oil, pasta and mustard never show a ring and are never asked about.
Dates are estimated from when you bought, opened or froze something, using
typical shelf lives, unless it has a printed date.

- **Use soon** at the top lists what needs using first, three at a time
  ("2 more" shows the rest), each with **Used up** and **⋯** (Freeze,
  Tossed). Freezing pauses the clock.
- **"9 things in the fridge have no date"** appears when fresh things have
  no date. It asks once for all of them (this week, a few weeks ago) or one
  at a time. **Not sure** is an answer too: the link goes away until
  something new arrives without a date.
- **Ran out** at the bottom holds what you used up, with **Restock**.
- **Tap a thing** to fix anything on its line: tap the name to rename it,
  type the exact amount (or take a quarter or half off), change how it is
  counted (a count, an amount, a level, or just "have it"), where it is, its
  dates (each opens Today and Yesterday, or Tomorrow for a best-before date,
  and a calendar) and its note. Things that keep, like rice, have one
  **Dates** line instead. Several
  batches of one thing are listed with their own **− +**. A group such as
  "Spices" shows its members; tap one to take it out, or type to add one.
  **Used up**, **Add to list** and **⋯** (Tossed, Move to another kitchen,
  Delete) are always at the bottom.
- **Add or find**, the field at the bottom of the screen, filters the list
  as you type and shows what it will add above the field: `12 eggs exp dec
  20`, `milk, spinach bought yesterday` or just a name. Tap a thing's place
  or date there to change it first. If you already have a count of it with
  no date or the same date, it is topped up ("Eggs: 6 → 18"); a line with no
  amount gets the one you typed ("12 eggs" fills in your "Eggs"); otherwise
  it is kept as a separate batch, and the panel says why (bought on a
  different day, one is open, no amount given). Names get a capital letter.
- **Paste a list** (tap the empty field, or paste several lines into it)
  reads a whole list, a note or a receipt's text. Each line becomes a row you
  can fix before adding; counts you have are topped up, other things you
  already have start unticked. If the stock came in earlier, choose
  **Earlier · date them after**.

### Shopping

The cart opens the shopping list: what is running low or out, and the **To
buy** list of things you don't keep yet. Type at the bottom to add one, with
an amount if you like ("2 lb ground beef"). Tick things as they go in the
basket: ticks are saved, so they survive a reload and show for anyone else
shopping. **Put away** then puts everything ticked into the pantry, each in
the place it lived before or where its kind belongs; it asks only when it
can't tell. (An assistant can't be asked: it puts such a thing on your shelf
and tells you, so you can move it.) Amounts on the list carry over. The list
also says when another of your kitchens already has something.

Lists written before the To buy heading existed keep working: things that
were only ever on the list move under **To buy** the first time you change
the pantry.

The pantry works the same in Read mode and in the editor. Changes merge live,
so two people can use the same kitchen at once.

### Which kitchen you're in

Press **I'm here now** on a pantry to make it your current kitchen. Recipe
cards, the dashboard and agents use it unless you pick another. Everyone
sharing a kitchen has their own current one.

## Recipes

Turn a recipe's ingredient list into a card: select the list and choose
**Ingredient card** on the toolbar, or type `/ingredients`. The card:

- scales the amounts with **Serves**, rounded the way you measure ("5¾ tbsp",
  "1¼ cups"), and converts units; the **⋯** menu holds
  **Amounts as written**, **Metric** and **US units** (and scale presets, when
  the card has no `serves`);
- has one line, "At Dans · 2 missing · Add to list": the kitchen it checks
  (tap its name to switch), what is short, and one tap to put it on the list.
  Nothing is said when you have everything;
- marks only what is off: **low**, **missing**, **on list**, "at Ems" (another
  kitchen has it). A line you have has no mark. The box beside a line is for
  ticking it off while you cook;
- shows a remark ("Additional cheese for topping, as needed") as plain text,
  with no box. It is never counted and never goes on the list;
- asks when it isn't sure ("sharp cheddar" for your "Shredded cheese"?).
  Your answer is remembered. It never takes a different product for the
  thing itself: your milk is not evaporated milk, and pasta sauce is not
  pasta;
- drops its own "Ingredients" label when the heading right above it already
  says so.

**Cook** opens the recipe a step at a time, full screen, with timers from the
times in the steps (the chip reads "20 min" or "35–40 min"), and keeps the
screen awake. Under each step are the amounts of the ingredients it names ("3
tbsp butter"). **I made this** shows what the recipe used from the kitchen.
Everything starts on **Keep** unless the sum is certain (whole counts, amounts
in units that convert); a level such as "Low" is never marked used up for you.
A group line such as "Spices" is left out: there is nothing to take from it.
Adjust anything, set **Leftovers** (None means none), and it updates the
pantry and records the meal on the card.

## The Food page

Type `/food dashboard` to build a page from five blocks, or, with a Food
folder chosen in the settings, tap **Set up the Food page** in an empty
kitchen: it adds the dashboard to the document in that folder named like it,
under anything already written, or creates that document with just the
dashboard. Each block also
works on its own:

| Block | Shows |
|---|---|
| `:::kitchens` | One row per kitchen: where you are, and only what is not zero ("8 to buy · 6 to use soon"); tap one to open it |
| `:::use-soon` | What needs using in every kitchen, three a kitchen ("N more" opens the rest), each with **Used up** and a **⋯** menu (Freeze, Tossed), and what you tossed this month |
| `:::shopping` | Every kitchen's shopping list, one section each: tick things here as you shop, then put them away in each pantry |
| `:::cookable` | Recipes ranked by what your current kitchen has, with the names of what is missing. Set `{kitchen=Name}` to fix the kitchen, `{limit=6}` for how many |
| `:::recipes` | Every recipe as its photo, title and two facts, filtered by folder. Set `{folder=Mains}` to fix one |

## The rules note

Kitchen keeps a hidden note called `.kitchen` in your Food folder, made the
first time it needs one. You can open and edit it like any document:

- **Staples**: things always assumed in stock (salt, oil, water).
- **Same thing** / **Not the same**: what a recipe calls something you keep
  under another name. The answers you give on recipe cards land here.
- **Shelf life**: your own estimates, such as `kimchi · opened · 3 months`.
- **Tossed**: everything thrown away, one dated line each, so you can see
  what keeps going to waste.

## On the agenda

With Tasks on, the agenda shows when things in your kitchens need using, on
the day they should be used. Anything already past shows on today. Turn this
off in Kitchen's settings with **Expiries on the agenda**.

## With an assistant

When an assistant is connected to Vault, ask it what to make with something
you have: "what can I make with my fish fillets?". It finds them in whichever
kitchen has them, looks at everything else that kitchen holds, and comes up
with a dish from that. It brings up one of your saved recipes only when it
fits well. "What should I make tonight?" works too, starting from what needs
using. It can add what's missing to your list (with amounts), read your list back, and you can hand it a receipt
to add the groceries in one go.

To keep a recipe, share it with the assistant (a link, a caption, a
screenshot or the text) and say which folder it goes in. It saves it laid
out like your other recipes, with an ingredient card and numbered steps that
cook mode follows, and tells you how much of it each kitchen already has.
