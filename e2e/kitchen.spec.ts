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
