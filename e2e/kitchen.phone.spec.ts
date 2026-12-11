import { readFileSync } from "node:fs";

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

    // Paste a list, by touch (the button is in the dock).
    await page.locator("[data-extension-dock]").getByRole("button", { name: "Paste a list" }).tap();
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

  test("a long real pantry never widens the card or the editor, and a Low tap never removes", async (
    { page, seedDoc, seedFolder, setExtension },
    testInfo,
  ) => {
    const viewport = page.viewportSize()!;
    const folder = await seedFolder("phone real food");
    const markdown = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8");
    const kitchen = await seedDoc("phone real kitchen", `# Real kitchen

${markdown}`, { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
    await openDoc(page, kitchen);
    const pantry = page.locator(".vault-pantry");
    await expect(pantry).toBeVisible();

    const widest = () =>
      pantry.evaluate((root) => {
        const limit = root.getBoundingClientRect().right + 1;
        return Array.from(root.querySelectorAll(".vault-pantry-row")).filter(
          (row) => row.getBoundingClientRect().right > limit,
        ).length;
      });

    // Live mode: rows fit the card, and the editor does not scroll sideways.
    await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
    expect(await widest()).toBe(0);
    const sideways = await page.locator(".cm-scroller").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(1);
    const sausages = pantry.locator(".vault-pantry-row").filter({ hasText: "Jumbo chicken sausages" });
    await sausages.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const stepper = (await sausages.locator(".vault-pantry-stepper").boundingBox())!;
    expect(stepper.x).toBeGreaterThanOrEqual(0);
    expect(stepper.x + stepper.width).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({ path: testInfo.outputPath("real-live.png") });

    // Tapping Low never marks the item out: it opens the sheet instead.
    const mayo = pantry.locator(".vault-pantry-row").filter({ hasText: "Mayo" });
    await mayo.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await mayo.getByRole("button", { name: /^Mayo: Low/ }).tap();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Mayo" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(mayo).toBeVisible();
    await expect(mayo.getByRole("button", { name: /^Mayo: Low/ })).toBeVisible();
    expect(await editorText(page)).toContain("- Mayo :level[low] :buy");

    // Read mode: the same, with the controls reachable.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
    expect(await widest()).toBe(0);
    const readSausages = pantry.locator(".vault-pantry-row").filter({ hasText: "Jumbo chicken sausages" });
    await readSausages.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const readStepper = (await readSausages.locator(".vault-pantry-stepper").boundingBox())!;
    expect(readStepper.x + readStepper.width).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({ path: testInfo.outputPath("real-read.png") });
  });

  test("the dock and the toast stay at the thumb on a long pantry, in Live and Read mode", async (
    { page, seedDoc, seedFolder, setExtension, storedMarkdown },
    testInfo,
  ) => {
    const viewport = page.viewportSize()!;
    const folder = await seedFolder("phone dock food");
    const markdown = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8");
    const kitchen = await seedDoc("phone dock kitchen", `# Dock kitchen

${markdown}`, { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
    await openDoc(page, kitchen);
    const pantry = page.locator(".vault-pantry");
    const dock = page.locator("[data-extension-dock]");
    const toast = page.locator("[data-workspace-toast]");
    const nav = page.getByRole("navigation", { name: "Workspace actions" });
    await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
    const navTop = (await nav.boundingBox())!.y;

    /** Inside the screen and clear of the bottom navigation. */
    const onScreen = async (box: { x: number; y: number; width: number; height: number } | null) => {
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(navTop + 1);
    };

    const dockAtTheTop = async (shot: string) => {
      await pantry.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await expect(dock).toBeVisible();
      // The pantry runs on for screens below; the add field is here anyway.
      expect((await pantry.boundingBox())!.y + (await pantry.boundingBox())!.height).toBeGreaterThan(viewport.height * 2);
      await onScreen(await dock.getByPlaceholder(/Find or add/).boundingBox());
      await page.screenshot({ path: testInfo.outputPath(shot) });
    };

    /** The toast is on screen, above the dock and the navigation. */
    const toastShows = async (text: string) => {
      await expect(toast).toContainText(text);
      const box = (await toast.boundingBox())!;
      await onScreen(box);
      if (await dock.isVisible()) expect(box.y + box.height).toBeLessThanOrEqual((await dock.boundingBox())!.y + 1);
    };

    // Live mode.
    await dockAtTheTop("dock-live.png");
    await expect(dock).toHaveCount(1);

    // Typing in the dock filters, but writes nothing until Add.
    const before = await editorText(page);
    const field = dock.getByPlaceholder(/Find or add/);
    await field.fill("Zucchini");
    await expect(dock.locator(".vault-pantry-preview")).toContainText("Zucchini");
    await page.waitForTimeout(300);
    expect(await editorText(page)).toBe(before);
    await field.press("Enter");
    await expect.poll(() => editorText(page)).toContain("- Zucchini");
    await toastShows("Added Zucchini");
    await page.screenshot({ path: testInfo.outputPath("toast-live.png") });
    await toast.getByRole("button", { name: "Undo" }).tap();
    await expect.poll(() => editorText(page)).not.toContain("Zucchini");

    // Minus on a count of 1 uses it up, with Undo on screen.
    const lemons = pantry.locator(".vault-pantry-row").filter({ hasText: "Lemons" });
    await lemons.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await lemons.getByRole("button", { name: "One less Lemons" }).tap();
    await expect.poll(() => editorText(page)).toContain("- Lemons :out");
    await toastShows("Lemons used up");
    await toast.getByRole("button", { name: "Undo" }).tap();
    await expect.poll(() => editorText(page)).toContain("- 1 Lemons");

    // Each sheet fits the screen with its main action on it.
    const sheetFits = async (primary: RegExp, shot: string) => {
      const sheet = page.getByRole("dialog");
      await expect(sheet).toBeVisible();
      await page.waitForTimeout(400); // the open animation
      const box = (await sheet.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(-1);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      const button = sheet.locator(".vault-kitchen-sheet-foot").getByRole("button", { name: primary });
      const target = (await button.boundingBox())!;
      expect(target.y).toBeGreaterThanOrEqual(box.y);
      expect(target.y + target.height).toBeLessThanOrEqual(Math.min(viewport.height, box.y + box.height) + 1);
      await page.screenshot({ path: testInfo.outputPath(shot) });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    };
    const mustard = pantry.locator(".vault-pantry-row").filter({ hasText: "Mustard" });
    await mustard.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await mustard.getByRole("button", { name: /^Mustard/ }).tap();
    await sheetFits(/^Used up$/, "sheet-item.png");
    await pantry.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await dock.getByRole("button", { name: /Shopping list/ }).tap();
    await sheetFits(/Tick what you bought|Put away/, "sheet-shopping.png");
    await dock.getByRole("button", { name: "Paste a list" }).tap();
    await sheetFits(/Nothing to add yet|^Add/, "sheet-paste.png");
    await pantry.locator(".vault-pantry-chip--dashed").tap();
    await sheetFits(/Skip/, "sheet-triage.png");

    // Read mode: the same dock, and Used up from the sheet with Undo.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
    await dockAtTheTop("dock-read.png");
    await expect(dock).toHaveCount(1);
    const readMustard = pantry.locator(".vault-pantry-row").filter({ hasText: "Mustard" });
    await readMustard.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await readMustard.getByRole("button", { name: /^Mustard/ }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Used up" }).tap();
    await expect.poll(() => storedMarkdown(kitchen), { timeout: 15_000 }).toContain("- Mustard :out");
    await toastShows("Mustard used up");
    await page.screenshot({ path: testInfo.outputPath("toast-read.png") });
    await toast.getByRole("button", { name: "Undo" }).tap();
    await expect.poll(() => storedMarkdown(kitchen), { timeout: 15_000 }).toMatch(/- Mustard\n/);
  });

  test("two pantries share one dock; a document without one has none", async ({ page, seedDoc, seedFolder, setExtension }) => {
    const folder = await seedFolder("phone two pantries");
    const rows = (prefix: string) => Array.from({ length: 14 }, (_, index) => `- ${prefix} item ${index + 1}`).join("\n");
    const two = await seedDoc(
      "phone two pantries",
      ["# Two homes", "", ':::pantry{name="Upstairs"}', "### Fridge", rows("Up"), ":::", "", ':::pantry{name="Downstairs"}', "### Fridge", rows("Down"), ":::"].join("\n"),
      { folderId: folder },
    );
    const plain = await seedDoc("phone plain note", "# Plain\n\nNothing to cook here.", { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder });

    await openDoc(page, two);
    const pantries = page.locator(".vault-pantry");
    await expect(pantries).toHaveCount(2);
    await pantries.first().evaluate((el) => el.scrollIntoView({ block: "start" }));
    const dock = page.locator("[data-extension-dock]");
    await expect(dock).toHaveCount(1);
    await expect(dock).toHaveAttribute("aria-label", "Add to Upstairs");
    await pantries.nth(1).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect(dock).toHaveAttribute("aria-label", "Add to Downstairs");
    await expect(dock).toHaveCount(1);

    await openDoc(page, plain);
    await expect(page.getByText("Nothing to cook here.")).toBeVisible();
    await expect(page.locator("[data-extension-dock]")).toHaveCount(0);
  });
});
