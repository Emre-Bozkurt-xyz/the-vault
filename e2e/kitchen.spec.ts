import { editorReady, editorText, expect, openDoc, settled, stored, test } from "./support/fixtures";

/**
 * The Kitchen pantry widget (docs/32_KITCHEN_PLAN.md §5.1): a `:::pantry`
 * container drawn as a widget in Live mode, whose controls rewrite its own
 * Markdown through `editBody`.
 */
function localDay(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const PANTRY = [
  "# Kitchen test",
  "",
  ':::pantry{name="Test kitchen"}',
  "### Fridge",
  `- 10 Eggs :bought[${localDay(-7)}]`,
  `- Baby spinach :level[half] :bought[${localDay(-5)}]`,
  `- 1L Milk :exp[${localDay(-2)}]`,
  "- Gochujang :level[low]",
  "- Gruyère :out :buy",
  "",
  "### Freezer",
  `- 4 Chicken thighs :frozen[${localDay(-9)}]`,
  "",
  "### Shelf",
  `- 900g Fusilli :bought[${localDay(-27)}]`,
  "- Spices: Salt, Black pepper, Cajun mix",
  ":::",
  "",
  "After the pantry.",
].join("\n");

test.describe("the pantry widget", () => {
  test("renders the kitchen and edits its Markdown", async ({ page, seedDoc }, testInfo) => {
    await openDoc(page, await seedDoc("kitchen", PANTRY));
    const pantry = page.locator(".vault-pantry");
    await expect(pantry).toBeVisible();
    await expect(pantry.getByRole("heading", { name: "Test kitchen" })).toBeVisible();
    await expect(pantry.getByRole("list", { name: "Use soon" }).getByRole("listitem")).toHaveCount(2); // spinach today, milk past date
    await page.screenshot({ path: testInfo.outputPath("pantry.png"), fullPage: false });

    await pantry.getByRole("button", { name: "One less Eggs" }).click();
    await expect.poll(() => editorText(page)).toContain(`- 9 Eggs :bought[${localDay(-7)}]`);

    // Tapping Low opens the sheet (it never marks the item out); "Used up" does.
    await pantry.getByRole("button", { name: /Gochujang: Low/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Used up" }).click();
    await expect.poll(() => editorText(page)).toContain("- Gochujang :out");

    // The find-or-add bar is the host's dock, fixed to the bottom of the pane.
    const dock = page.locator("[data-extension-dock]");
    await expect(dock).toHaveCount(1);
    const input = dock.getByPlaceholder("Add or find…");
    await input.fill("2 lemons exp in 9 days");
    await expect(dock.locator(".vault-pantry-preview")).toContainText("Lemons");
    await input.press("Enter");
    await expect.poll(() => editorText(page)).toContain(`- 2 Lemons :bought[${localDay()}] :exp[${localDay(9)}]`);

    await pantry.getByRole("button", { name: /^Fusilli/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Fusilli" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("item.png") });
    await dialog.getByRole("button", { name: "Used a quarter" }).click();
    await expect.poll(() => editorText(page)).toContain("- 675g Fusilli");
    await dialog.getByRole("button", { name: "Freezer" }).click();
    await expect.poll(() => editorText(page)).toContain(`- 675g Fusilli :bought[${localDay(-27)}] :frozen[${localDay()}]`);
    await page.keyboard.press("Escape");

    await dock.getByRole("button", { name: /Shopping list/ }).click();
    const shop = page.getByRole("dialog");
    await shop.getByRole("button", { name: "Gruyère", exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath("shopping.png") });
    await shop.getByRole("button", { name: "Put away 1 item" }).click();
    await expect.poll(() => editorText(page)).toContain(`- Gruyère :bought[${localDay()}]`);

    // Undo from the toast puts the text back.
    const toast = page.locator("[data-workspace-toast]");
    await expect(toast).toContainText("1 item put away · bought today");
    await page.screenshot({ path: testInfo.outputPath("dock-and-toast.png") });
    await toast.getByRole("button", { name: "Undo" }).click();
    // Undo puts the tick back; Gruyère was never stocked, so it lives under To buy now.
    await expect.poll(() => editorText(page)).toContain("### To buy\n- Gruyère :got");
    expect(await editorText(page)).toContain("After the pantry.");
  });

  test("fits a phone", async ({ page, seedDoc }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page, await seedDoc("kitchen phone", PANTRY));
    const pantry = page.locator(".vault-pantry");
    await expect(pantry).toBeVisible();
    const box = (await pantry.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: testInfo.outputPath("phone.png"), fullPage: false });
    await pantry.getByRole("button", { name: /^Eggs/ }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: "Eggs" })).toBeVisible();
    await settled(sheet);
    const sheetBox = (await sheet.boundingBox())!;
    expect(sheetBox.x).toBeGreaterThanOrEqual(0);
    expect(Math.round(sheetBox.y + sheetBox.height)).toBeGreaterThanOrEqual(843); // docked at the bottom
    await page.screenshot({ path: testInfo.outputPath("phone-item.png") });
  });
});

const RECIPE = [
  "# Mac and cheese",
  "",
  ':::ingredients{serves=6 time="45 min"}',
  "### For the sauce",
  "- 5 tbsp unsalted butter, plus more for greasing",
  "- 3 tbsp (24 g) all-purpose flour",
  "- 710 ml evaporated milk (two 12-fl-oz cans)",
  "- 2½ tsp garlic powder",
  "- 1¼ tsp kosher salt",
  "### Pasta and cheese",
  "- 1 lb (454 g) dry cavatappi",
  "- 288 g sharp cheddar",
  "- 164 g Gruyère",
  "- Fresh parsley, to garnish",
  ":::",
  "",
  "1. Boil the pasta.",
].join("\n");

const RECIPE_KITCHEN = [
  ':::pantry{name="Recipe kitchen"}',
  "### Fridge",
  "- Shredded cheese :level[half]",
  "- Evaporated milk :out",
  `- Butter :bought[${localDay(-2)}]`,
  "### Shelf",
  "- 900g Fusilli",
  "- Flour :level[low]",
  "- Spices: Salt, Garlic powder",
  ":::",
].join("\n");

test.describe("the ingredient card", () => {
  test("checks a recipe against the current kitchen and learns matches", async (
    { page, seedDoc, seedFolder, setExtension, storedMarkdown },
    testInfo,
  ) => {
    test.setTimeout(90_000);
    const folder = await seedFolder("kitchen recipes");
    const kitchen = await seedDoc("recipe kitchen", RECIPE_KITCHEN, { folderId: folder });
    await seedDoc("other kitchen", ':::pantry{name="Other kitchen"}\n### Fridge\n- Gruyère\n:::', { folderId: folder });
    const recipe = await seedDoc("mac and cheese", RECIPE, { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });

    await openDoc(page, recipe, ".vault-ingredients-status");
    const card = page.locator(".vault-ingredients");
    await expect(card).toBeVisible();
    const status = card.locator(".vault-ingredients-status");
    await expect(status).toContainText("At");
    await expect(status.getByRole("combobox", { name: "Kitchen" })).toHaveValue(/.+/);
    await expect(status.locator("option:checked")).toHaveText("Recipe kitchen");
    // Marks are for exceptions only: what the kitchen has carries none, and there is no bar or "n of n".
    await expect(status).toContainText("1 missing · 3 to confirm");
    await expect(card.locator(".vault-ingredients-bar")).toHaveCount(0);
    await expect(card.getByRole("checkbox", { name: /garlic powder/ })).toBeVisible();
    await expect(card.locator(".vault-ingredients-item", { hasText: "garlic powder" }).locator(".vault-ingredients-tag")).toHaveCount(0);
    await expect(card.locator(".vault-ingredients-item", { hasText: "all-purpose flour" }).locator(".vault-ingredients-tag")).toHaveText("low");
    await expect(card.locator(".vault-ingredients-item", { hasText: "evaporated milk" }).locator(".vault-ingredients-tag")).toHaveText("missing");
    await page.screenshot({ path: testInfo.outputPath("card.png") });

    // Scaling and units change the display only.
    await card.getByRole("button", { name: "Units and scale" }).click();
    await page.getByRole("menuitem", { name: "Metric" }).click();
    await expect(card).toContainText("454 g dry cavatappi");
    await card.getByRole("button", { name: "More servings" }).click();
    await expect(card.locator(".vault-kitchen-stepper-value")).toHaveText("7");
    await expect(card).toContainText("529 g dry cavatappi");
    await card.getByRole("button", { name: "Units and scale" }).click();
    await page.getByRole("menuitem", { name: "Amounts as written" }).click();

    // Confirming a likely match is remembered in the rules note.
    const cheddar = card.locator(".vault-ingredients-item", { hasText: "sharp cheddar" });
    await expect(cheddar).toContainText("Use your Shredded cheese?");
    await cheddar.getByRole("button", { name: "Yes" }).click();
    await expect(status).toContainText("1 missing · 2 to confirm");
    const gruyere = card.locator(".vault-ingredients-item", { hasText: "Gruyère" });
    await gruyere.getByRole("button", { name: "No" }).click();
    await expect(gruyere).toContainText("at Other kitchen");

    await card.getByRole("button", { name: "Add 2 missing to Recipe kitchen's list" }).click();
    await stored(() => storedMarkdown(kitchen)).toContain("- Evaporated milk :out :buy");
    // Gruyère was never in this kitchen: it goes under To buy (docs/33_KITCHEN_POLISH_PLAN.md §4.6).
    expect(await storedMarkdown(kitchen)).toContain("### To buy\n- Gruyère");
    await expect(status).toContainText("2 on the list");

    // Ticking a line is for this session only.
    await card.getByRole("checkbox", { name: /garlic powder/ }).check();
    await expect(card.locator(".vault-ingredients-item.is-ticked")).toHaveCount(1);
    expect(await editorText(page)).toBe(RECIPE);

    await page.reload({ waitUntil: "domcontentloaded" });
    await editorReady(page, ".vault-ingredients-status");
    await expect(page.locator(".vault-ingredients-status")).toContainText("2 on the list");

    // Read mode shows the same card, coverage included.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(page.locator(".vault-ingredients-status")).toContainText("2 on the list");
    await page.locator('button[title="Read mode"]').dispatchEvent("click");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".vault-ingredients").scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("card-phone.png"), fullPage: false });
  });
});

test.describe("cook mode", () => {
  test("walks the steps with a timer, then takes what was used off the pantry", async (
    { page, seedDoc, seedFolder, setExtension, storedMarkdown },
    testInfo,
  ) => {
    const folder = await seedFolder("kitchen cooking");
    const kitchen = await seedDoc("cooking kitchen", ':::pantry{name="Cooking kitchen"}\n### Fridge\n- 6 Eggs\n- 1L Milk\n:::', { folderId: folder });
    const recipe = await seedDoc(
      "scrambled eggs",
      [
        "# Scrambled eggs",
        "",
        ":::ingredients{serves=2}",
        "- 4 eggs",
        "- 200 ml milk",
        "- 1 tsp salt",
        ":::",
        "",
        "1. Whisk the eggs and milk.",
        "2. Cook for 3 minutes, stirring.",
      ].join("\n"),
      { folderId: folder },
    );
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });

    await openDoc(page, recipe, ".vault-ingredients-status");
    const card = page.locator(".vault-ingredients");
    await expect(card.locator(".vault-ingredients-status")).toContainText("At Cooking kitchen");
    await expect(card.locator(".vault-ingredients-gaps")).toHaveCount(0); // nothing missing: nothing said
    await card.getByRole("button", { name: "Cook", exact: true }).click();

    const cook = page.getByRole("dialog");
    await expect(cook.getByText("Step 1 of 2")).toBeVisible();
    await expect(cook.locator(".vault-cook-step")).toHaveText("Whisk the eggs and milk.");
    // Under the step: what it uses, with amounts.
    await expect(cook.locator(".vault-cook-uses")).toHaveText("4 eggs · 200 ml milk");
    await cook.getByRole("button", { name: "Next" }).click();
    await expect(cook.locator(".vault-cook-step")).toHaveText("Cook for 3 minutes, stirring.");
    await expect(cook.getByRole("button", { name: "Start 3 min timer" })).toHaveText("3 min");
    await cook.getByRole("button", { name: "Start 3 min timer" }).click();
    await expect(cook.getByRole("timer")).toHaveText(/^(3:00|2:5\d)$/);
    await cook.getByRole("button", { name: "Ingredients" }).click();
    await cook.getByRole("button", { name: /4 eggs/ }).click();
    await expect(cook.locator(".vault-cook-ingredient.is-ticked")).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath("cook.png") });

    await cook.getByRole("button", { name: "I made this" }).click();
    const made = page.getByRole("dialog");
    await expect(made.getByRole("heading", { name: "I made this" })).toBeVisible();
    await expect(made.getByRole("group", { name: "Eggs after cooking" }).getByRole("button", { name: "2 left" })).toHaveAttribute("aria-pressed", "true");
    await made.getByRole("group", { name: "Milk after cooking" }).getByRole("button", { name: "Keep" }).click();
    await made.getByRole("button", { name: "More portions" }).click();
    await page.screenshot({ path: testInfo.outputPath("made.png") });
    await made.getByRole("button", { name: /Update Cooking kitchen · 1 change/ }).click();

    await stored(() => storedMarkdown(kitchen)).toContain("- 2 Eggs");
    const pantry = await storedMarkdown(kitchen);
    expect(pantry).toContain("- 1L Milk");
    expect(pantry).toContain(`### Leftovers\n- 1 Leftover e2E scrambled eggs :bought[${localDay()}]`);
    await expect.poll(() => editorText(page)).toContain(`:::ingredients{serves=2 made=1 last=${localDay()}}`);
    await expect(card).toContainText("Made once · last today");

    await page.setViewportSize({ width: 390, height: 844 });
    await card.getByRole("button", { name: "Cook", exact: true }).click();
    await expect(page.getByRole("dialog").locator(".vault-cook-step")).toHaveText("Whisk the eggs and milk.");
    await page.screenshot({ path: testInfo.outputPath("cook-phone.png") });
  });
});

test.describe("the Food dashboard", () => {
  test("shows every kitchen, what to use, what to buy and what to cook", async (
    { page, seedDoc, seedFolder, setExtension, storedMarkdown },
    testInfo,
  ) => {
    test.setTimeout(90_000);
    const folder = await seedFolder("food");
    const mains = await seedFolder("mains", folder);
    const sides = await seedFolder("sides", folder);
    const milk = `- 1L Milk :exp[${localDay(-2)}]`;
    const home = await seedDoc(
      "dash home",
      [
        ':::pantry{name="Dash home"}',
        "### Fridge",
        milk,
        `- Spinach :exp[${localDay(1)}]`,
        "- 6 Eggs",
        "",
        "### Freezer",
        "- 500g Peas",
        "",
        "### Shelf",
        "- 500g Pasta",
        "- Butter :out :buy",
        ":::",
      ].join("\n"),
      { folderId: folder },
    );
    await seedDoc("dash away", ':::pantry{name="Dash away"}\n### Shelf\n- Butter\n- Flour :buy\n:::', { folderId: folder });
    const pasta = await seedDoc(
      "spinach pasta",
      `:::ingredients{serves=2 made=2 last=${localDay(-3)}}\n- 200 g pasta\n- 200 g spinach\n- 100 ml cream\n:::`,
      { folderId: mains },
    );
    await seedDoc("omelette", ":::ingredients{serves=1}\n- 3 eggs\n- 1 tbsp butter\n:::", { folderId: sides });
    const dashboard = await seedDoc(
      "food",
      [
        "# Food",
        "",
        ":::kitchens",
        "",
        "## Cook tonight",
        "",
        ":::cookable",
        "",
        "## Use soon",
        "",
        ":::use-soon",
        "",
        "## Shopping",
        "",
        ":::shopping",
        "",
        "## Recipes",
        "",
        ":::recipes",
      ].join("\n"),
      { folderId: folder },
    );
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: home });

    // The region mounts before the dashboard action has returned its kitchens.
    await openDoc(page, dashboard, '[aria-label="Kitchens"] li');
    const kitchens = page.getByRole("region", { name: "Kitchens" });
    const homeCard = kitchens.getByRole("listitem").filter({ hasText: "Dash home" });
    await expect(homeCard).toContainText("You're here");
    // One compact row each, with only the facts that are not zero.
    await expect(homeCard).toContainText("1 to buy · 2 to use soon");
    await expect(homeCard.locator("dd")).toHaveCount(0);
    const awayCard = kitchens.getByRole("listitem").filter({ hasText: "Dash away" });
    await expect(awayCard).toContainText("I'm here now");
    await expect(awayCard).toContainText("1 to buy");
    await expect(awayCard).not.toContainText("use soon");

    const cookable = page.getByRole("region", { name: "Recipes to cook" });
    await expect(cookable).toContainText("At Dash home");
    const first = cookable.getByRole("listitem").first();
    await expect(first).toContainText("E2E spinach pasta");
    await expect(first).toContainText("2 of 3");
    await expect(first).toContainText("Needs cream"); // the name only, not the whole line
    await expect(first).toContainText("Uses spinach");

    const shopping = page.getByRole("region", { name: "Shopping" });
    // The same list as each pantry's, tickable here, one section per kitchen.
    const butter = shopping.getByRole("button", { name: "Butter" });
    await expect(shopping.getByRole("listitem").filter({ hasText: "Butter" })).toContainText("Dash away has some");
    await expect(shopping).toContainText("Flour");
    // Tick Butter, then wait for both the `shopTick` action and the follow-up
    // `dashboard` refresh so Butter's button carries the updated `:got` ref.
    let actionResponses = 0;
    const onResponse = (response: { request: () => { method: () => string; headers: () => Record<string, string> } }) => {
      if (response.request().method() === "POST" && response.request().headers()["next-action"]) {
        actionResponses += 1;
      }
    };
    page.on("response", onResponse);
    try {
      await butter.click();
      await expect(butter).toHaveAttribute("aria-pressed", "true");
      await stored(() => storedMarkdown(home)).toContain("- Butter :out :buy :got");
      await expect(shopping).toContainText("Put away 1 in Dash home");
      await expect(shopping.locator(".vault-food-busy")).toHaveCount(0);
      await expect.poll(() => actionResponses, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    } finally {
      page.off("response", onResponse);
    }
    await shopping.getByRole("button", { name: "Butter" }).click();
    await expect(shopping.getByRole("button", { name: "Butter" })).toHaveAttribute("aria-pressed", "false");
    await stored(() => storedMarkdown(home)).toContain("- Butter :out :buy\n");

    const recipes = page.getByRole("region", { name: "Recipes", exact: true });
    await expect(recipes.getByRole("listitem")).toHaveCount(2);
    // Photo (or tint) first, then the title and two facts.
    await expect(recipes.getByRole("listitem").filter({ hasText: "E2E spinach pasta" })).toContainText("2 of 3 at Dash home");
    await recipes.getByRole("button", { name: "E2E sides" }).click();
    await expect(recipes.getByRole("listitem")).toHaveCount(1);
    await expect(recipes.getByRole("listitem")).toContainText("E2E omelette");
    await recipes.getByRole("button", { name: "All" }).click();
    await kitchens.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("dashboard-top.png") });
    await recipes.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("dashboard-recipes.png") });

    // Use soon: Used, then Undo, against the kitchen's own document.
    const soon = page.getByRole("region", { name: "Use soon" });
    const milkRow = soon.getByRole("listitem").filter({ hasText: "Milk" });
    await expect(milkRow).toContainText("past date");
    await milkRow.getByRole("button", { name: "More for Milk" }).click();
    await expect(page.getByRole("menuitem", { name: "Freeze" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Tossed" })).toBeVisible();
    await page.keyboard.press("Escape");
    await milkRow.getByRole("button", { name: "Used up" }).click();
    const toast = page.locator("[data-workspace-toast]");
    await expect(toast).toContainText("Milk used up");
    await stored(() => storedMarkdown(home)).toContain(`- Milk :exp[${localDay(-2)}] :out`);
    await expect(soon.getByRole("listitem").filter({ hasText: "Milk" })).toHaveCount(0);
    await toast.getByRole("button", { name: "Undo" }).click();
    await stored(() => storedMarkdown(home)).toContain(milk);
    await expect(soon.getByRole("listitem").filter({ hasText: "Milk" })).toHaveCount(1);

    await soon.getByRole("button", { name: "More for Spinach" }).click();
    await page.getByRole("menuitem", { name: "Freeze" }).click();
    await stored(() => storedMarkdown(home)).toMatch(/### Freezer\n(- .*\n)*- Spinach .*:frozen\[/);

    // Moving kitchens re-ranks the recipes for the new one.
    await kitchens.getByRole("listitem").filter({ hasText: "Dash away" }).getByRole("button", { name: "I'm here now" }).click();
    await expect(kitchens.getByRole("listitem").filter({ hasText: "Dash away" })).toContainText("You're here");
    await expect(cookable).toContainText("At Dash away");
    await expect(cookable).not.toContainText("E2E spinach pasta"); // nothing for it there

    // Read mode draws the same blocks.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(page.getByRole("region", { name: "Kitchens" })).toContainText("Dash home");
    await expect(page.getByRole("region", { name: "Recipes to cook" })).toContainText("E2E omelette");
    await page.locator('button[title="Read mode"]').dispatchEvent("click");

    await page.setViewportSize({ width: 390, height: 844 });
    await kitchens.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("dashboard-phone.png") });
    await soon.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("dashboard-phone-soon.png") });
    await recipes.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("dashboard-phone-recipes.png") });

    // A recipe card opens the recipe.
    await recipes.getByRole("link", { name: /E2E spinach pasta/ }).click();
    await expect(page).toHaveURL(new RegExp(`/docs/${pasta}`));
  });
});

test.describe("moving in, the waste log and Read mode", () => {
  test("pastes a list, logs a toss and edits the pantry from Read mode", async (
    { page, seedDoc, seedFolder, setExtension, storedMarkdown },
    testInfo,
  ) => {
    const folder = await seedFolder("move in");
    const kitchen = await seedDoc(
      "move-in kitchen",
      ["# Move-in", "", ':::pantry{name="Move-in"}', "### Fridge", `- 6 Eggs :bought[${localDay(-2)}]`, "- Lettuce", "", "### Freezer", ":::", "", ":::use-soon"].join("\n"),
      { folderId: folder },
    );
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
    await openDoc(page, kitchen);
    const pantry = page.locator(".vault-pantry");
    await expect(pantry).toBeVisible();

    // Paste: headings set the place, what is already here starts unticked.
    await page.locator("[data-extension-dock]").getByPlaceholder("Add or find…").click();
    await page.locator("[data-extension-dock]").getByRole("button", { name: "Paste a list" }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("textbox", { name: "List to add" }).fill("Fridge:\n- 12 eggs\n- Cream (almost out)\nFreezer:\n- Peas\n[[doc:x|Back to Food]]");
    const rows = sheet.getByRole("list", { name: "Items to add" }).getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("Already here");
    await expect(rows.first().getByRole("checkbox")).not.toBeChecked();
    await expect(rows.nth(1)).toContainText("Low");
    await expect(rows.nth(2).getByRole("combobox")).toHaveValue("Freezer");
    await sheet.getByRole("button", { name: "Earlier · date them after" }).click();
    await page.screenshot({ path: testInfo.outputPath("paste.png") });
    await sheet.getByRole("button", { name: "Add 2 items" }).click();
    await expect.poll(() => editorText(page)).toMatch(/- Lettuce\n- Cream :level\[low\]\n\n### Freezer\n- Peas/);
    // Undated stock that goes off goes straight to dating, all at once first.
    await expect(page.getByRole("dialog")).toContainText("All of these came in");
    await page.keyboard.press("Escape");

    // Tossed from the item sheet: out in the pantry, a line in the waste log.
    // Wait for Use soon to mount before tossing so its KITCHEN_CHANGED listener is attached.
    await expect(page.getByRole("region", { name: "Use soon" })).toBeVisible();
    await pantry.getByRole("button", { name: /^Lettuce/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "More for Lettuce" }).click();
    await page.getByRole("menuitem", { name: "Tossed" }).click();
    await expect.poll(() => editorText(page)).toContain("- Lettuce :out");
    // The use-soon block on the page hears about it and reloads.
    await expect(page.locator(".vault-food-waste")).toHaveText("Tossed 1 thing this month.", { timeout: 25_000 });

    // Read mode: the pantry still edits, through the server, with Undo.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    const readPantry = page.locator(".vault-pantry");
    await readPantry.getByRole("button", { name: "One less Eggs" }).click();
    await expect(readPantry.locator(".vault-kitchen-stepper-value").first()).toHaveText("5"); // shown at once
    await stored(() => storedMarkdown(kitchen)).toContain(`- 5 Eggs :bought[${localDay(-2)}]`);
    await readPantry.getByRole("button", { name: /Cream: Low/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Used up" }).click();
    await stored(() => storedMarkdown(kitchen)).toContain("- Cream :out");
    await expect(page.locator("[data-extension-dock]")).toHaveCount(1); // the dock works in Read mode too
    await page.locator("[data-workspace-toast]").getByRole("button", { name: "Undo" }).click();
    await stored(() => storedMarkdown(kitchen)).toContain("- Cream :level[low]");
    await page.screenshot({ path: testInfo.outputPath("read-mode.png") });
  });
});

test.describe("expiries on the agenda", () => {
  test("lists what needs using in the Tasks agenda, and stops when turned off", async ({ page, seedDoc, seedFolder, setExtension }) => {
    const folder = await seedFolder("agenda food");
    const kitchen = await seedDoc(
      "agenda kitchen",
      [':::pantry{name="Agenda kitchen"}', "### Fridge", `- Yogurt :exp[${localDay(-1)}]`, `- Cream :exp[${localDay(3)}]`, `- 2 Lemons :exp[${localDay(45)}]`, ":::"].join("\n"),
      { folderId: folder },
    );
    await setExtension("vault.tasks", true);
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    const agenda = page.getByRole("listbox", { name: "Agenda" });
    await expect(agenda).toContainText("Yogurt is past its date");
    await expect(agenda.locator(`#agenda-day-${localDay(3)}`)).toContainText("Cream expires");
    await expect(agenda).not.toContainText("Lemons");

    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen, agendaExpiries: false });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("listbox", { name: "Agenda" }).or(page.getByText("Nothing scheduled"))).toBeVisible();
    await expect(page.getByText("Agenda kitchen")).toHaveCount(0);
  });
});
