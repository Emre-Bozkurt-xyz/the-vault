import { editorText, expect, openDoc, test } from "./support/fixtures";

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
    await expect(pantry.locator(".vault-pantry-card")).toHaveCount(2); // spinach today, milk past date
    await page.screenshot({ path: testInfo.outputPath("pantry.png"), fullPage: false });

    await pantry.getByRole("button", { name: "One less Eggs" }).click();
    await expect.poll(() => editorText(page)).toContain(`- 9 Eggs :bought[${localDay(-7)}]`);

    await pantry.getByRole("button", { name: /Gochujang: Low/ }).click();
    await expect.poll(() => editorText(page)).toContain("- Gochujang :out");

    const input = pantry.getByPlaceholder(/Find or add/);
    await input.fill("2 lemons exp in 9 days");
    await expect(pantry.locator(".vault-pantry-preview")).toContainText("Lemons");
    await input.press("Enter");
    await expect.poll(() => editorText(page)).toContain(`- 2 Lemons :bought[${localDay()}] :exp[${localDay(9)}]`);

    await pantry.getByRole("button", { name: /^Fusilli/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Fusilli" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("item.png") });
    await dialog.getByRole("button", { name: "Used 100 g" }).click();
    await expect.poll(() => editorText(page)).toContain("- 800g Fusilli");
    await dialog.getByRole("button", { name: "Freezer" }).click();
    await expect.poll(() => editorText(page)).toContain(`- 800g Fusilli :bought[${localDay(-27)}] :frozen[${localDay()}]`);
    await page.keyboard.press("Escape");

    await pantry.getByRole("button", { name: /Shopping list/ }).click();
    const shop = page.getByRole("dialog");
    await shop.getByRole("button", { name: /Gruyère/ }).click();
    await shop.getByRole("button", { name: "Put away 1 item" }).click();
    await expect.poll(() => editorText(page)).toContain(`- Gruyère :bought[${localDay()}]`);

    // Undo from the toast puts the text back.
    await pantry.locator(".vault-pantry-toast").getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => editorText(page)).toContain("- Gruyère :out :buy");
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
    await page.waitForTimeout(400); // the open animation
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
    const folder = await seedFolder("kitchen recipes");
    const kitchen = await seedDoc("recipe kitchen", RECIPE_KITCHEN, { folderId: folder });
    await seedDoc("other kitchen", ':::pantry{name="Other kitchen"}\n### Fridge\n- Gruyère\n:::', { folderId: folder });
    const recipe = await seedDoc("mac and cheese", RECIPE, { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });

    await openDoc(page, recipe);
    const card = page.locator(".vault-ingredients");
    await expect(card).toBeVisible();
    await expect(card.locator(".vault-ingredients-coverage")).toContainText("4 of 8 at Recipe kitchen");
    await expect(card.getByRole("button", { name: "Recipe kitchen", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: testInfo.outputPath("card.png") });

    // Scaling and units change the display only.
    await card.getByRole("button", { name: "Metric" }).click();
    await expect(card).toContainText("454 g dry cavatappi");
    await card.getByRole("button", { name: "More servings" }).click();
    await expect(card.locator(".vault-ingredients-stepper-value")).toHaveText("7");
    await expect(card).toContainText("529 g dry cavatappi");
    await card.getByRole("button", { name: "As written" }).click();

    // Confirming a likely match is remembered in the rules note.
    const cheddar = card.locator(".vault-ingredients-item", { hasText: "sharp cheddar" });
    await expect(cheddar).toContainText("Use your Shredded cheese?");
    await cheddar.getByRole("button", { name: "Yes" }).click();
    await expect(card.locator(".vault-ingredients-coverage")).toContainText("5 of 8");
    const gruyere = card.locator(".vault-ingredients-item", { hasText: "Gruyère" });
    await gruyere.getByRole("button", { name: "No" }).click();
    await expect(gruyere).toContainText("at Other kitchen");

    await card.getByRole("button", { name: "Add 2 missing to Recipe kitchen's list" }).click();
    await expect.poll(() => storedMarkdown(kitchen), { timeout: 15_000 }).toContain("- Evaporated milk :out :buy");
    expect(await storedMarkdown(kitchen)).toContain("- Gruyère :out :buy");
    await expect(card.locator(".vault-ingredients-coverage")).toContainText("2 on the list");

    // Ticking a line is for this session only.
    await card.getByRole("button", { name: /garlic powder/ }).click();
    await expect(card.locator(".vault-ingredients-item.is-ticked")).toHaveCount(1);
    expect(await editorText(page)).toBe(RECIPE);

    await page.reload();
    await page.waitForSelector(".vault-ingredients");
    await expect(page.locator(".vault-ingredients-coverage")).toContainText("5 of 8");

    // Read mode shows the same card, coverage included.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(page.locator(".vault-ingredients-coverage")).toContainText("5 of 8");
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

    await openDoc(page, recipe);
    const card = page.locator(".vault-ingredients");
    await expect(card.locator(".vault-ingredients-coverage")).toContainText("3 of 3");
    await card.getByRole("button", { name: "Cook", exact: true }).click();

    const cook = page.getByRole("dialog");
    await expect(cook.getByText("Step 1 of 2")).toBeVisible();
    await expect(cook.locator(".vault-cook-step")).toHaveText("Whisk the eggs and milk.");
    await cook.getByRole("button", { name: "Next" }).click();
    await expect(cook.locator(".vault-cook-step")).toHaveText("Cook for 3 minutes, stirring.");
    await cook.getByRole("button", { name: /Start 3:00/ }).click();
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
    await made.getByLabel("Keep leftovers").check();
    await page.screenshot({ path: testInfo.outputPath("made.png") });
    await made.getByRole("button", { name: /Update Cooking kitchen · 1 change/ }).click();

    await expect.poll(() => storedMarkdown(kitchen), { timeout: 15_000 }).toContain("- 2 Eggs");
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
