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
- Fusilli :out :buy
:::
```

Headings are places. Each line is one thing: an amount first if it has one
(`12`, `2L`, `7x100g`), then its name. The small tokens hold its dates
(`bought`, `opened`, `exp` for a printed date, `frozen`, `thawed`), a level
for things you don't count, and whether it is `:out` or on the list (`:buy`).
You rarely type these yourself: the pantry writes them for you.

## Using the pantry

Each item has a ring that empties as it ages:

- **Quiet**: fresh.
- **Amber, with days left**: use it soon.
- **Amber outline, "check it"**: past an *estimated* date. It may well be
  fine, so have a look.
- **Red, "past date"**: past a date printed on the pack.
- **Grey dashed**: no date to go on.

Dates are estimated from when you bought, opened or froze something, using
typical shelf lives, unless it has a printed date.

- **Use soon** at the top lists what needs using first, with **Used**,
  **Freeze** and **Toss**. Freezing pauses the clock.
- **Tap an item** to change its place, amount or dates, mark it used up or
  tossed, put it on the list, or move it to another of your kitchens.
- **The bar at the bottom** finds and adds. Type `12 eggs exp dec 20`,
  `milk, spinach bought yesterday` or just a name: it shows where each thing
  will go before you add it.
- **Paste a list** (the clipboard button, or paste several lines into the
  bar) reads a whole list, a note or a receipt's text. Each line becomes a row
  you can fix before adding. Things you already have start unticked. If the
  stock came in earlier, choose **Earlier · date them after**.
- **"N items have no date · Sort them"** goes through undated things one card
  at a time: this week, a few weeks ago, a month or more, or a printed date.
- **The cart** opens the shopping list. Tick things off as you shop, then
  **Put away** restocks them all with today's date. The list also says when
  another of your kitchens already has something.

The pantry works the same in Read mode and in the editor. Changes merge live,
so two people can use the same kitchen at once.

### Which kitchen you're in

Press **I'm here now** on a pantry to make it your current kitchen. Recipe
cards, the dashboard and agents use it unless you pick another. Everyone
sharing a kitchen has their own current one.

## Recipes

Turn a recipe's ingredient list into a card: select the list and choose
**Ingredient card** on the toolbar, or type `/ingredients`. The card:

- scales the amounts (**Serves**, or a batch size), and converts units
  (**As written**, **Metric**, **US**);
- checks every ingredient against a kitchen, with how much of the recipe you
  can cover, what's missing, and when another kitchen has it;
- asks when it isn't sure ("sharp cheddar" for your "Shredded cheese"?).
  Your answer is remembered;
- adds everything missing to the kitchen's shopping list in one tap.

**Cook** opens the recipe a step at a time, full screen, with timers from
times in the steps, and keeps the screen awake. **I made this** shows what the
recipe used from the kitchen. Adjust anything, keep the leftovers if you
like, and it updates the pantry and records the meal on the card.

## The Food page

Type `/food dashboard` to build a page from five blocks. Each also works on
its own:

| Block | Shows |
|---|---|
| `:::kitchens` | Every kitchen with its counts; tap one to open it |
| `:::use-soon` | What needs using in every kitchen, with Used, Freeze and Toss, and what you tossed this month |
| `:::shopping` | Every kitchen's shopping list |
| `:::cookable` | Recipes ranked by what your current kitchen has. Set `{kitchen=Name}` to fix the kitchen, `{limit=6}` for how many |
| `:::recipes` | Every recipe as a card with its photo, filtered by folder. Set `{folder=Mains}` to fix one |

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
using. It can add what's missing to your list, and you can hand it a receipt
to add the groceries in one go.

To keep a recipe, share it with the assistant (a link, a caption, a
screenshot or the text) and say which folder it goes in. It saves it laid
out like your other recipes, with an ingredient card and numbered steps that
cook mode follows, and tells you how much of it each kitchen already has.
