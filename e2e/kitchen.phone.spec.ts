import { editorText, expect, openDoc, test } from "./support/fixtures";

/**
 * Kitchen on a phone (touch, 412 px), where it is used most: the pantry and
 * its sheets, paste, the dashboard, and the recipe card into cook mode
 * (docs/32_KITCHEN_PLAN.md §5).
 */
function localDay(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

test.describe("Kitchen on a phone", () => {
  test("the pantry, a pasted list, the dashboard and cook mode fit and work by touch", async (
    { page, seedDoc, seedFolder, setExtension, storedMarkdown },
    testInfo,
  ) => {
    const width = page.viewportSize()!.width;
    const folder = await seedFolder("phone food");
    const kitchen = await seedDoc(
      "phone kitchen",
      [
        "# Phone kitchen",
        "",
        ':::pantry{name="Phone kitchen"}',
        "### Fridge",
        `- 6 Eggs :bought[${localDay(-2)}]`,
        `- 1L Milk :exp[${localDay(-1)}]`,
        `- Spinach :exp[${localDay(1)}]`,
        "",
        "### Shelf",
        "- 500g Pasta",
        ":::",
      ].join("\n"),
      { folderId: folder },
    );
    const recipe = await seedDoc(
      "phone omelette",
      ["# Omelette", "", ":::ingredients{serves=1}", "- 3 eggs", "- 1 handful spinach", "- 20 g butter", ":::", "", "1. Whisk the eggs.", "2. Cook for 2 minutes."].join("\n"),
      { folderId: folder },
    );
    const food = await seedDoc("phone food page", "# Food\n\n:::kitchens\n\n:::use-soon\n\n:::recipes", { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });

    // The pantry: inside the screen, an item opens a sheet docked at the bottom.
    await openDoc(page, kitchen);
    const pantry = page.locator(".vault-pantry");
    await expect(pantry).toBeVisible();
    expect((await pantry.boundingBox())!.width).toBeLessThanOrEqual(width);
    await expect(pantry.locator(".vault-pantry-card")).toHaveCount(2); // milk past, spinach tomorrow
    await pantry.getByRole("button", { name: "One less Eggs" }).tap();
    await expect.poll(() => editorText(page)).toContain(`- 5 Eggs :bought[${localDay(-2)}]`);
    await pantry.getByRole("button", { name: /^Pasta/ }).tap();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: "Pasta" })).toBeVisible();
    await page.waitForTimeout(400); // the open animation
    const sheetBox = (await sheet.boundingBox())!;
    expect(Math.round(sheetBox.y + sheetBox.height)).toBeGreaterThanOrEqual(page.viewportSize()!.height - 1);
    await page.screenshot({ path: testInfo.outputPath("pantry-sheet.png") });
    await page.keyboard.press("Escape");

    // Paste a list, by touch.
    await pantry.getByRole("button", { name: "Paste a list" }).tap();
    const paste = page.getByRole("dialog");
    await paste.getByRole("textbox", { name: "List to add" }).fill("Fridge:\n- 2 lemons\n- Butter");
    await expect(paste.getByRole("list", { name: "Items to add" }).getByRole("listitem")).toHaveCount(2);
    const pasteBox = (await paste.boundingBox())!;
    expect(pasteBox.x).toBeGreaterThanOrEqual(0);
    expect(pasteBox.x + pasteBox.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({ path: testInfo.outputPath("paste.png") });
    await paste.getByRole("button", { name: "Add 2 items" }).tap();
    await expect.poll(() => editorText(page)).toContain(`- 2 Lemons :bought[${localDay()}]`);
    // Saved before leaving the page, so the next one loads cleanly.
    await expect.poll(() => storedMarkdown(kitchen), { timeout: 15_000 }).toContain("- 2 Lemons");

    // The dashboard: kitchens, use soon with its buttons, a two-column gallery.
    await openDoc(page, food);
    const kitchens = page.getByRole("region", { name: "Kitchens" });
    await expect(kitchens).toContainText("Phone kitchen");
    const soon = page.getByRole("region", { name: "Use soon" });
    await expect(soon.getByRole("listitem").filter({ hasText: "Milk" })).toContainText("past date");
    expect((await soon.boundingBox())!.width).toBeLessThanOrEqual(width);
    const cards = page.getByRole("region", { name: "Recipes", exact: true }).getByRole("listitem");
    await expect(cards).toHaveCount(1);
    expect((await cards.first().boundingBox())!.width).toBeLessThan(width * 0.6);
    await page.screenshot({ path: testInfo.outputPath("dashboard.png"), fullPage: true });

    // The recipe card, then cook mode full screen.
    await openDoc(page, recipe);
    const card = page.locator(".vault-ingredients");
    await expect(card).toContainText("Phone kitchen");
    await card.getByRole("button", { name: "Cook" }).tap();
    const cook = page.getByRole("dialog");
    await expect(cook).toContainText("Whisk the eggs.");
    const cookBox = (await cook.boundingBox())!;
    expect(cookBox.width).toBeGreaterThanOrEqual(width - 1);
    await page.screenshot({ path: testInfo.outputPath("cook.png") });
  });
});
