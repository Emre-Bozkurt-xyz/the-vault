import { readFileSync } from "node:fs";

import { editorReady, editorText, expect, openDoc, settled, stored, test } from "./support/fixtures";

test.use({ contextOptions: { reducedMotion: "reduce" } });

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
    await expect(pantry.getByRole("list", { name: "Use soon" }).getByRole("listitem")).toHaveCount(2); // milk past, spinach tomorrow
    await pantry.getByRole("button", { name: "One less Eggs" }).tap();
    await expect.poll(() => editorText(page)).toContain(`- 5 Eggs :bought[${localDay(-2)}]`);
    await pantry.getByRole("button", { name: /^Pasta/ }).tap();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: "Pasta" })).toBeVisible();
    await settled(sheet);
    const sheetBox = (await sheet.boundingBox())!;
    expect(Math.round(sheetBox.y + sheetBox.height)).toBeGreaterThanOrEqual(page.viewportSize()!.height - 1);
    await page.screenshot({ path: testInfo.outputPath("pantry-sheet.png") });
    await page.keyboard.press("Escape");

    // Paste a list, by touch (the dock's panel offers it while the field is empty).
    await page.locator("[data-extension-dock]").getByPlaceholder("Add or find…").tap();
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
    await stored(() => storedMarkdown(kitchen)).toContain("- 2 Lemons");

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
    const markdown = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8").replace(/\r\n/g, "\n");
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
    const markdown = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8").replace(/\r\n/g, "\n");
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
      await onScreen(await dock.getByPlaceholder("Add or find…").boundingBox());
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
    const field = dock.getByPlaceholder("Add or find…");
    await field.fill("Zucchini");
    await expect(dock.locator(".vault-pantry-preview")).toContainText("Zucchini");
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
    const sheetFits = async (primary: RegExp | string, shot: string) => {
      const sheet = page.getByRole("dialog");
      await expect(sheet).toBeVisible();
      await settled(sheet);
      const box = (await sheet.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(-1);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      const foot = sheet.locator(".vault-kitchen-sheet-foot");
      const button = typeof primary === "string" ? foot.getByPlaceholder(primary) : foot.getByRole("button", { name: primary });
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
    await sheetFits("Add to the list… e.g. 2 lb ground beef", "sheet-shopping.png");
    await field.tap();
    await dock.getByRole("button", { name: "Paste a list" }).tap();
    await sheetFits(/Nothing to add yet|^Add/, "sheet-paste.png");
    await pantry.locator(".vault-pantry-undated").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await pantry.locator(".vault-pantry-undated").tap();
    await sheetFits(/One at a time/, "sheet-triage.png");

    // Read mode: the same dock, and Used up from the sheet with Undo.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
    await dockAtTheTop("dock-read.png");
    await expect(dock).toHaveCount(1);
    const readMustard = pantry.locator(".vault-pantry-row").filter({ hasText: "Mustard" });
    await readMustard.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await readMustard.getByRole("button", { name: /^Mustard/ }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Used up" }).tap();
    await stored(() => storedMarkdown(kitchen)).toContain("- Mustard :out");
    await toastShows("Mustard used up");
    await page.screenshot({ path: testInfo.outputPath("toast-read.png") });
    await toast.getByRole("button", { name: "Undo" }).tap();
    await stored(() => storedMarkdown(kitchen)).toMatch(/- Mustard\n/);
  });

  /**
   * The phone matrix (docs/33_KITCHEN_POLISH_PLAN.md §8): at 360 × 640 and
   * 412 × 915, in Live and Read mode, on the real pantry: nothing in the block
   * is wider than the block, the document never scrolls sideways, the dock is
   * on screen, the toast is on screen after an action, and every sheet fits
   * the screen with its footer on it.
   */
  for (const size of [
    { width: 360, height: 640 },
    { width: 412, height: 915 },
  ]) {
    test(`the phone matrix at ${size.width} × ${size.height} in Live and Read`, async ({ page, seedDoc, seedFolder, setExtension }, testInfo) => {
      await page.setViewportSize(size);
      const folder = await seedFolder(`phone matrix ${size.width}`);
      const markdown = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8").replace(/\r\n/g, "\n");
      const kitchen = await seedDoc(`phone matrix ${size.width}`, `# Matrix\n\n${markdown}`, { folderId: folder });
      await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
      await openDoc(page, kitchen);
      const pantry = page.locator(".vault-pantry");
      const dock = page.locator("[data-extension-dock]");
      const toast = page.locator("[data-workspace-toast]");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
      for (const mode of ["Live", "Read"] as const) {
        if (mode === "Read") {
          await page.locator('button[title="Read mode"]').dispatchEvent("click");
          await expect(page.locator(".cm-content")).toHaveCount(0);
          await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
        }
        const navTop = (await page.getByRole("navigation", { name: "Workspace actions" }).boundingBox())!.y;
        const onScreen = (box: { x: number; y: number; width: number; height: number } | null) => {
          expect(box).not.toBeNull();
          expect(box!.y).toBeGreaterThanOrEqual(0);
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
          expect(box!.y + box!.height).toBeLessThanOrEqual(navTop + 1);
        };

        // Nothing wider than the block; no sideways scroll, in the document or the editor.
        const wide = await pantry.evaluate((root) => {
          const limit = root.getBoundingClientRect().right + 1;
          return Array.from(root.querySelectorAll("*"))
            .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > limit)
            .map((el) => el.className.toString());
        });
        expect(wide).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
        if (mode === "Live") {
          expect(await page.locator(".cm-scroller").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        }

        // The dock at the thumb, with the pantry running on below.
        await pantry.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await expect(dock).toBeVisible();
        onScreen(await dock.getByPlaceholder("Add or find…").boundingBox());

        // An action: the toast is on screen, above the dock; Undo puts it back.
        const lemons = pantry.locator(".vault-pantry-sections .vault-pantry-row").filter({ hasText: "Lemons" });
        await lemons.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await lemons.getByRole("button", { name: "One less Lemons" }).tap();
        await expect(toast).toContainText("Lemons used up");
        const toastBox = (await toast.boundingBox())!;
        onScreen(toastBox);
        if (await dock.isVisible()) expect(toastBox.y + toastBox.height).toBeLessThanOrEqual((await dock.boundingBox())!.y + 1);
        await toast.getByRole("button", { name: "Undo" }).tap();
        await expect(toast).toHaveCount(0);
        await expect(lemons.getByRole("button", { name: "One less Lemons" })).toBeVisible({ timeout: 15_000 });

        // Every sheet: inside the screen, its footer on it.
        const sheet = page.getByRole("dialog");
        const sheetFits = async (shot: string) => {
          await expect(sheet).toBeVisible();
          await settled(sheet);
          const box = (await sheet.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(-1);
          expect(box.y).toBeGreaterThanOrEqual(-1);
          expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
          expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
          const foot = await sheet.locator(".vault-kitchen-sheet-foot").boundingBox();
          expect(foot).not.toBeNull();
          expect(foot!.y).toBeGreaterThanOrEqual(box.y);
          expect(foot!.y + foot!.height).toBeLessThanOrEqual(size.height + 1);
          await page.screenshot({ path: testInfo.outputPath(`${mode}-${shot}`) });
          await sheet.getByRole("button", { name: "Close" }).tap();
          await expect(sheet).toHaveCount(0);
        };
        for (const name of ["Jumbo chicken sausages", "Spices"]) {
          const row = pantry.locator(".vault-pantry-sections .vault-pantry-row").filter({ hasText: name }).first();
          await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
          await row.locator(".vault-kitchen-row-main").tap();
          await sheetFits(`sheet-${name}.png`);
        }
        await pantry.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await dock.getByRole("button", { name: /Shopping list/ }).tap();
        await sheetFits("sheet-shopping.png");
        await dock.getByPlaceholder("Add or find…").tap();
        await dock.getByRole("button", { name: "Paste a list" }).tap();
        await sheet.getByRole("textbox", { name: "List to add" }).fill("Fridge:\n- 2 lemons\n- Kiwi\n- 1 L oat milk\n- Butter");
        await sheetFits("sheet-paste.png");
        const undated = pantry.locator(".vault-pantry-undated");
        await undated.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await undated.tap();
        await sheetFits("sheet-triage.png");
      }
    });
  }

  test("a document that starts with a pantry or a card keeps it rendered after a sheet and an edit", async (
    { page, seedDoc, seedFolder, setExtension, storedMarkdown },
    testInfo,
  ) => {
    const folder = await seedFolder("phone top of page");
    const kitchen = await seedDoc("phone top pantry", [":::pantry", "### Fridge", "- 6 Eggs", "- Mayo :level[low]", "- Milk", ":::", "", "After."].join("\n"), {
      folderId: folder,
    });
    const recipe = await seedDoc("phone top card", [":::ingredients{serves=2}", "- 3 eggs", "- 100 ml milk", ":::", "", "1. Whisk."].join("\n"), { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });

    await openDoc(page, kitchen);
    const pantry = page.locator(".vault-pantry");
    const sheet = page.getByRole("dialog");
    const toast = page.locator("[data-workspace-toast]");
    await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
    // The editor's untouched caret (position 0, the block's edge) selects nothing.
    await expect(page.locator(".vault-object-tooltip")).toHaveCount(0);
    await expect(page.locator(".vault-cm-live-object-selected")).toHaveCount(0);

    // Closing a sheet leaves the block rendered and unselected.
    await pantry.getByRole("button", { name: /^Milk/ }).tap();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(pantry).toBeVisible();
    await expect(page.locator(".vault-object-tooltip")).toHaveCount(0);

    // An edit from the sheet keeps the block rendered (no raw Markdown), and Undo works.
    await pantry.getByRole("button", { name: /^Milk/ }).tap();
    await sheet.getByRole("button", { name: "Used up" }).tap();
    await expect.poll(() => editorText(page)).toContain("- Milk :out");
    await expect(pantry).toBeVisible();
    await expect(page.locator(".cm-line").filter({ hasText: ":::pantry" })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("top-pantry-after-edit.png") });
    await toast.getByRole("button", { name: "Undo" }).tap();
    await expect.poll(() => editorText(page)).toContain("- Milk\n:::");
    await expect(pantry).toBeVisible();

    // The stepper, the same.
    await pantry.getByRole("button", { name: "One less Eggs" }).tap();
    await expect.poll(() => editorText(page)).toContain("- 5 Eggs");
    await expect(page.locator(".cm-line").filter({ hasText: ":::pantry" })).toHaveCount(0);

    // Read mode: the same edit goes through the server, and the page stays rendered.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
    await pantry.getByRole("button", { name: /^Mayo/ }).tap();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(pantry).toBeVisible();
    await page.locator('button[title="Read mode"]').dispatchEvent("click");

    // A recipe card first: ticking, scaling and "I made this" keep it rendered.
    await stored(() => storedMarkdown(kitchen)).toContain("- 5 Eggs");
    await openDoc(page, recipe);
    const card = page.locator(".vault-ingredients");
    await expect(card).toBeVisible();
    await expect(page.locator(".vault-object-tooltip")).toHaveCount(0);
    await card.getByRole("checkbox", { name: /eggs/ }).tap();
    await card.getByRole("button", { name: "I made this" }).tap();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(page.locator(".cm-line").filter({ hasText: ":::ingredients" })).toHaveCount(0);
    await expect(page.locator(".vault-object-tooltip")).toHaveCount(0);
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
    // The new dock can mount a frame before the old one unmounts (separate roots).
    await expect(page.locator('[data-extension-dock][aria-label="Add to Downstairs"]')).toHaveCount(1);
    await expect(dock).toHaveCount(1);

    await openDoc(page, plain);
    await expect(page.getByText("Nothing to cook here.")).toBeVisible();
    await expect(page.locator("[data-extension-dock]")).toHaveCount(0);
  });

  test.describe("the polished pantry (docs/33_KITCHEN_POLISH_PLAN.md steps 2–5)", () => {
    /** No element in the block is wider than the block, and the page does not scroll sideways. */
    const fits = async (page: import("@playwright/test").Page) => {
      const pantry = page.locator(".vault-pantry").first();
      const wide = await pantry.evaluate((root) => {
        const limit = root.getBoundingClientRect().right + 1;
        return Array.from(root.querySelectorAll("*")).filter((el) => el.getBoundingClientRect().right > limit).length;
      });
      expect(wide).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    };

    test("the list: one-line rows, rings only for what goes off, Use soon, Ran out and dating in bulk", async (
      { page, seedDoc, seedFolder, setExtension },
      testInfo,
    ) => {
      const folder = await seedFolder("phone list food");
      const kitchen = await seedDoc(
        "phone list kitchen",
        [
          "# Kitchen",
          "",
          ":::pantry",
          "### Fridge",
          "- 6 Eggs",
          `- Spinach :bought[${localDay(-4)}]`,
          `- Yogurt :exp[${localDay(1)}]`,
          `- Milk :exp[${localDay(-1)}]`,
          `- Cream :exp[${localDay()}]`,
          "- Mayo :level[low]",
          "- Chives",
          "### Pantry",
          `- 900g Fusilli :bought[${localDay(-30)}]`,
          "- Salt",
          `- Bread :bought[${localDay(-1)}]`,
          ":::",
        ].join("\n"),
        { folderId: folder },
      );
      await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
      await openDoc(page, kitchen);
      const pantry = page.locator(".vault-pantry");
      const toast = page.locator("[data-workspace-toast]");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();

      // The header: no name (it is the page's title), only counts that are not zero.
      await expect(pantry.locator(".vault-pantry-title")).toHaveCount(0);
      await expect(pantry.locator(".vault-pantry-counts")).toHaveText("10 items");

      // Use soon: a short list, three then "1 more".
      const soon = pantry.getByRole("list", { name: "Use soon" }).getByRole("listitem");
      await expect(soon).toHaveCount(3);
      await pantry.getByRole("button", { name: "1 more" }).tap();
      await expect(soon).toHaveCount(4);
      await expect(soon.first()).toContainText("past date");

      // Rings and dated lines only for things that go off; nothing to say, nothing shown.
      const row = (name: string) => pantry.locator(".vault-pantry-sections .vault-pantry-row").filter({ hasText: name });
      await expect(row("Fusilli").locator(".vault-pantry-ring")).toHaveCount(0);
      await expect(row("Fusilli").locator(".vault-kitchen-row-detail")).toHaveCount(0);
      await expect(row("Salt").locator(".vault-kitchen-row-detail")).toHaveCount(0);
      await expect(row("Bread").locator(".vault-pantry-ring")).toHaveCount(1);
      await expect(row("Eggs").locator(".vault-pantry-ring")).toHaveCount(0);
      await expect(row("Mayo")).toContainText("Low");
      await expect(row("Spinach")).toContainText("bought 4 days ago · about 1 day left");
      await fits(page);
      await page.screenshot({ path: testInfo.outputPath("list-top.png") });

      // The undated link counts only fridge things that go off (eggs, chives; not mayo).
      const link = pantry.getByRole("button", { name: "2 things in the fridge have no date" });
      await link.tap();
      const sheet = page.getByRole("dialog");
      await expect(sheet).toContainText("All of these came in");
      await page.screenshot({ path: testInfo.outputPath("triage-bulk.png") });
      await sheet.getByRole("button", { name: "This week" }).tap();
      await expect.poll(() => editorText(page)).toContain(`- 6 Eggs :bought[${localDay(-3)}]`);
      expect(await editorText(page)).toContain(`- Chives :bought[${localDay(-3)}]`);
      await expect(toast).toContainText("Dated 2 things");
      await expect(link).toHaveCount(0);
      await toast.getByRole("button", { name: "Undo" }).tap();
      await expect(link).toBeVisible();

      // "Not sure" puts the link away, and it stays away after a reload.
      await link.tap();
      const saved = page.waitForResponse((response) => {
        const request = response.request();
        return (
          request.method() === "POST" &&
          !!request.headers()["next-action"] &&
          !!request.postData()?.includes("vault.kitchen.dismissUndated")
        );
      });
      await page.getByRole("dialog").getByRole("button", { name: "Not sure" }).tap();
      await expect(link).toHaveCount(0);
      expect((await saved).ok()).toBe(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await editorReady(page, ".vault-pantry");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
      await expect(pantry.getByRole("button", { name: /have no date|has no date/ })).toHaveCount(0);

      // Used up and ⋯ → Freeze from Use soon, each with Undo.
      await soon.filter({ hasText: "Milk" }).getByRole("button", { name: "Used up" }).tap();
      await expect.poll(() => editorText(page)).toContain(`- Milk :exp[${localDay(-1)}] :out`);
      await expect(toast).toContainText("Milk used up");
      await soon.filter({ hasText: "Cream" }).getByRole("button", { name: "More for Cream" }).tap();
      await page.getByRole("menuitem", { name: "Freeze" }).tap();
      await expect.poll(() => editorText(page)).toMatch(/### Freezer\n- Cream :exp\[[\d-]+\] :frozen\[/);

      // Ran out: collapsed, plain (no strike-through), a quiet Restock.
      const out = pantry.getByRole("button", { name: /Ran out · 1/ });
      await out.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await out.tap();
      const milk = pantry.getByRole("list", { name: "Ran out" }).getByRole("listitem").filter({ hasText: "Milk" });
      await expect(milk.getByRole("button", { name: "Restock" })).toBeVisible();
      expect(await milk.locator(".vault-kitchen-row-title").evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("none");
      await page.screenshot({ path: testInfo.outputPath("list-ran-out.png") });

      // The same at 360 × 640.
      await page.setViewportSize({ width: 360, height: 640 });
      await pantry.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await fits(page);
      await page.screenshot({ path: testInfo.outputPath("list-360.png") });
      await page.locator('button[title="Read mode"]').dispatchEvent("click");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
      await fits(page);
      await page.screenshot({ path: testInfo.outputPath("list-360-read.png") });
    });

    test("the dock: a panel above the field, top-up, chips to change, paste that tops up, the keyboard", async (
      { page, seedDoc, seedFolder, setExtension },
      testInfo,
    ) => {
      const viewport = page.viewportSize()!;
      const folder = await seedFolder("phone dock2 food");
      const markdown = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8").replace(/\r\n/g, "\n");
      const kitchen = await seedDoc("phone dock2 kitchen", `# Dock\n\n${markdown}`, { folderId: folder });
      await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
      await openDoc(page, kitchen);
      const pantry = page.locator(".vault-pantry");
      const dock = page.locator("[data-extension-dock]");
      const field = dock.getByPlaceholder("Add or find…");
      const panel = dock.locator(".vault-pantry-preview");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();

      // Focused and empty: Paste a list.
      await field.tap();
      await expect(panel.getByRole("button", { name: "Paste a list" })).toBeVisible();

      // A count already there is topped up; the list filters in place.
      await field.fill("3 jumbo chicken sausages");
      await expect(panel).toContainText("topped up: 4 → 7");
      await expect(pantry.locator(".vault-pantry-sections .vault-pantry-row")).toHaveCount(1);
      await page.screenshot({ path: testInfo.outputPath("dock-topup.png") });
      await field.press("Enter");
      await expect.poll(() => editorText(page)).toContain("- 7 Jumbo chicken sausages");
      await expect(page.locator("[data-workspace-toast]")).toContainText("Jumbo chicken sausages: 4 → 7");

      // A new thing: its place and date are chips to change before adding.
      await field.fill("2 zucchini");
      await expect(pantry.locator(".vault-pantry-sections .vault-pantry-row").first()).toBeVisible(); // nothing matches: the list stays
      await panel.getByRole("combobox", { name: "Where Zucchini goes" }).selectOption("Fridge");
      await panel.getByRole("combobox", { name: "When Zucchini was bought" }).selectOption("");
      await page.screenshot({ path: testInfo.outputPath("dock-new.png") });
      await field.press("Enter");
      await expect.poll(() => editorText(page)).toMatch(/- 2 Zucchini\n\n### Freezer/);

      // With the keyboard up (a shorter visible screen), the field and its panel stay on screen.
      await field.tap();
      await field.fill("milk, eggs, 2 lemons");
      await page.setViewportSize({ width: viewport.width, height: 430 });
      await expect.poll(async () => {
        const box = await panel.boundingBox();
        return box ? box.y + box.height : Infinity;
      }).toBeLessThanOrEqual(431);
      for (const box of [await field.boundingBox(), await panel.boundingBox()]) {
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(430 + 1);
      }
      await page.screenshot({ path: testInfo.outputPath("dock-keyboard.png") });
      await page.setViewportSize(viewport);
      await field.fill("");

      // Paste a list: a count there is topped up and ticked.
      await field.tap();
      await panel.getByRole("button", { name: "Paste a list" }).tap();
      const paste = page.getByRole("dialog");
      await paste.getByRole("textbox", { name: "List to add" }).fill("Fridge:\n- 2 jumbo chicken sausages\n- Kiwi");
      const rows = paste.getByRole("list", { name: "Items to add" }).getByRole("listitem");
      await expect(rows.first()).toContainText("Jumbo chicken sausages: 7 → 9");
      await expect(rows.first().getByRole("checkbox")).toBeChecked();
      await page.screenshot({ path: testInfo.outputPath("paste-topup.png") });
      await paste.getByRole("button", { name: "Add 2 items" }).tap();
      await expect.poll(() => editorText(page)).toContain("- 9 Jumbo chicken sausages");
      await fits(page);
    });

    test("the item sheet fixes everything on the line, batches and groups included", async (
      { page, seedDoc, seedFolder, setExtension, storedMarkdown },
      testInfo,
    ) => {
      const viewport = page.viewportSize()!;
      const folder = await seedFolder("phone sheet food");
      const kitchen = await seedDoc(
        "phone sheet kitchen",
        [
          "# Kitchen",
          "",
          ":::pantry",
          "### Fridge",
          "- 2L Milk",
          "- Eggs",
          `- 2 Yogurt :bought[${localDay(-3)}]`,
          `- 2 Yogurt :bought[${localDay()}]`,
          `- Pasta sauce :opened[${localDay(-4)}] — from mum`,
          "### Pantry",
          "- Spices: Salt, BP, Cayenne powder",
          "- 1 Lemons",
          "- 900g Fusilli",
          ":::",
        ].join("\n"),
        { folderId: folder },
      );
      await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
      await openDoc(page, kitchen);
      const pantry = page.locator(".vault-pantry");
      const sheet = page.getByRole("dialog");
      const open = async (name: RegExp) => {
        const target = pantry.locator(".vault-pantry-sections").getByRole("button", { name }).first();
        await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await target.tap();
        await expect(sheet).toBeVisible();
        await settled(sheet);
      };
      const close = async () => {
        await sheet.getByRole("button", { name: "Close" }).tap();
        await expect(sheet).toHaveCount(0);
      };
      const fitsScreen = async () => {
        const box = (await sheet.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(-1);
        expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
        const foot = await sheet.locator(".vault-kitchen-sheet-foot").boundingBox();
        if (foot) expect(foot.y + foot.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
      };

      // Rename by tapping the name; a note from its line.
      await open(/^Lemons/);
      await sheet.getByRole("button", { name: /^Lemons.*rename/ }).tap();
      await sheet.getByRole("textbox", { name: "Name" }).fill("Lemon");
      await sheet.getByRole("textbox", { name: "Name" }).press("Enter");
      await expect.poll(() => editorText(page)).toContain("- 1 Lemon\n");
      await expect(sheet.getByRole("heading", { name: /Lemon/ })).toBeVisible();
      await sheet.getByRole("button", { name: /^Note/ }).tap();
      await sheet.getByRole("textbox", { name: "Note" }).fill("from the market");
      await sheet.getByRole("textbox", { name: "Note" }).press("Enter");
      await expect.poll(() => editorText(page)).toContain("- 1 Lemon — from the market");
      await close();

      // The exact amount, a fraction of it, how it is counted.
      await open(/^Milk/);
      await sheet.getByRole("textbox", { name: "How much Milk" }).fill("1.5");
      await sheet.getByRole("textbox", { name: "How much Milk" }).press("Enter");
      await expect.poll(() => editorText(page)).toContain("- 1.5L Milk");
      await sheet.getByRole("button", { name: "Used half" }).tap();
      await expect.poll(() => editorText(page)).toContain("- 0.75L Milk");
      await sheet.getByRole("combobox", { name: "Counted as" }).selectOption("level");
      await expect.poll(() => editorText(page)).toContain("- Milk :level[full]");
      await close();
      await open(/^Eggs/);
      await sheet.getByRole("combobox", { name: "Counted as" }).selectOption("count");
      await expect.poll(() => editorText(page)).toContain("- 1 Eggs");
      await close();

      // Dates: each a line with a small picker; one "Dates" line for things that keep.
      await open(/^Pasta sauce/);
      await sheet.getByRole("button", { name: /^Best before/ }).tap();
      await page.screenshot({ path: testInfo.outputPath("item-dates.png") });
      await sheet.getByRole("group", { name: "Best before" }).getByRole("button", { name: "Today" }).tap();
      await expect.poll(() => editorText(page)).toContain(`- Pasta sauce :opened[${localDay(-4)}] :exp[${localDay()}] — from mum`);
      await fitsScreen();
      await close();
      await open(/^Fusilli/);
      await expect(sheet.getByRole("button", { name: /^Dates/ })).toContainText("None needed");
      await sheet.getByRole("button", { name: /^Dates/ }).tap();
      await expect(sheet.getByRole("button", { name: /^Bought/ })).toBeVisible();
      await close();

      // Batches, each with its own stepper.
      await open(/^Yogurt/);
      await expect(sheet.getByRole("list", { name: "Batches" }).getByRole("listitem")).toHaveCount(2);
      await sheet.getByRole("button", { name: "One more in batch 2" }).tap();
      await expect.poll(() => editorText(page)).toContain(`- 3 Yogurt :bought[${localDay()}]`);
      await page.screenshot({ path: testInfo.outputPath("item-batches.png") });
      await fitsScreen();
      await close();

      // A group: members as chips with ×, a field to add one, Delete.
      await open(/^Spices/);
      await expect(sheet.getByRole("button", { name: "Delete" })).toBeVisible();
      await sheet.getByRole("button", { name: "Remove BP" }).tap();
      await expect.poll(() => editorText(page)).toContain("- Spices: Salt, Cayenne powder\n");
      await sheet.getByRole("textbox", { name: "Add to Spices" }).fill("cumin");
      await sheet.getByRole("textbox", { name: "Add to Spices" }).press("Enter");
      await expect.poll(() => editorText(page)).toContain("- Spices: Salt, Cayenne powder, Cumin");
      await page.screenshot({ path: testInfo.outputPath("item-group.png") });
      await close();

      // At 360 × 640 the tallest sheet still fits with its footer.
      await page.setViewportSize({ width: 360, height: 640 });
      await open(/^Pasta sauce/);
      await fitsScreen();
      await page.screenshot({ path: testInfo.outputPath("item-360.png") });
      await close();
      await page.setViewportSize(viewport);

      // Read mode: the same edits go through the server.
      await page.locator('button[title="Read mode"]').dispatchEvent("click");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
      await open(/^Fusilli/);
      await sheet.getByRole("button", { name: /^Note/ }).tap();
      await sheet.getByRole("textbox", { name: "Note" }).fill("the big bag");
      await sheet.getByRole("textbox", { name: "Note" }).press("Enter");
      await stored(() => storedMarkdown(kitchen)).toContain("- 900g Fusilli — the big bag");
      await page.screenshot({ path: testInfo.outputPath("item-read.png") });
    });

    test("shopping: ticks written down, put away asks only when it must, amounts and the dashboard list", async (
      { page, seedDoc, seedFolder, setExtension, storedMarkdown },
      testInfo,
    ) => {
      await page.setViewportSize({ width: 360, height: 640 });
      const folder = await seedFolder("phone shop food");
      const markdown = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8").replace(/\r\n/g, "\n");
      const kitchen = await seedDoc("phone shop kitchen", `# Shop\n\n${markdown}`, { folderId: folder });
      const food = await seedDoc("phone shop food page", "# Food\n\n:::shopping", { folderId: folder });
      await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: kitchen });
      await openDoc(page, kitchen);
      const pantry = page.locator(".vault-pantry");
      const dock = page.locator("[data-extension-dock]");
      const sheet = page.getByRole("dialog");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
      await pantry.evaluate((el) => el.scrollIntoView({ block: "start" }));

      // Never-stocked lines show under To buy, and move there on the first edit.
      await dock.getByRole("button", { name: /Shopping list/ }).tap();
      await expect(sheet.getByRole("list", { name: "Shopping list" }).getByRole("listitem")).toHaveCount(8);
      await sheet.getByRole("button", { name: "Cucumber", exact: true }).tap();
      await expect.poll(() => editorText(page)).toContain("- Cucumber :got");
      const text = await editorText(page);
      expect(text).toContain("### To buy\n- Ground beef (1 lb)\n- Ground beef (extra 1 lb for meat sauce)\n- Cucumber :got");
      expect(text).not.toContain("Cucumber :out :buy");
      await stored(() => storedMarkdown(kitchen)).toContain("- Cucumber :got");

      // A tick survives a reload.
      await page.reload({ waitUntil: "domcontentloaded" });
      await editorReady(page, ".vault-pantry");
      await expect(pantry.locator(".vault-pantry-row").first()).toBeVisible();
      await pantry.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await dock.getByRole("button", { name: /Shopping list/ }).tap();
      await expect(sheet.getByRole("button", { name: "Cucumber", exact: true })).toHaveAttribute("aria-pressed", "true");

      // The list is full screen, with the add field pinned at the bottom and Put away above it.
      await settled(sheet);
      const box = (await sheet.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(640 - 2);
      const add = sheet.getByPlaceholder(/Add to the list/);
      const addBox = (await add.boundingBox())!;
      expect(addBox.y + addBox.height).toBeLessThanOrEqual(640);
      await add.fill("2 lb chicken thighs");
      await add.press("Enter");
      await expect.poll(() => editorText(page)).toContain("- 2lb Chicken thighs");
      await expect(sheet.getByRole("button", { name: "2 lb Chicken thighs", exact: true })).toBeVisible();

      // Amounts and notes on To-buy lines.
      await sheet.getByRole("button", { name: "More for Ground beef (1 lb)" }).tap();
      await page.getByRole("menuitem", { name: "Change amount or note" }).tap();
      await sheet.getByRole("textbox", { name: "Change Ground beef (1 lb)" }).fill("1 lb ground beef — for meat sauce");
      await sheet.getByRole("textbox", { name: "Change Ground beef (1 lb)" }).press("Enter");
      await expect.poll(() => editorText(page)).toContain("- 1lb Ground beef — for meat sauce");

      // Put away: stock restocks, a new thing goes where its kind says, and asks only when nothing says.
      await sheet.getByRole("button", { name: "Mayo", exact: true }).tap();
      await sheet.getByRole("button", { name: "2 lb Chicken thighs", exact: true }).tap();
      const put = sheet.locator(".vault-kitchen-sheet-foot").getByRole("button", { name: /Put away|Where/ });
      await expect(put).toHaveText("Where does 1 go?");
      await expect(put).toBeDisabled();
      await page.screenshot({ path: testInfo.outputPath("shop-ask.png") });
      await sheet.getByRole("group", { name: "Where Cucumber goes" }).getByRole("button", { name: "Fridge" }).tap();
      await expect(put).toHaveText("Put away 3 items");
      await put.tap();
      await expect.poll(() => editorText(page)).toMatch(/### Fridge\n(- .*\n)*- Cucumber :bought\[/);
      const after = await editorText(page);
      expect(after).toContain(`- Mayo :level[full] :bought[${localDay()}]`);
      expect(after).toMatch(/### Fridge\n(- .*\n)*- 2lb Chicken thighs :bought\[/);
      expect(after).not.toContain(":got");
      await expect(page.locator("[data-workspace-toast]")).toContainText("3 items put away · bought today");
      await stored(() => storedMarkdown(kitchen)).toContain("- 2lb Chicken thighs :bought");

      // The dashboard's :::shopping: the same list, tickable.
      await openDoc(page, food);
      const shopping = page.getByRole("region", { name: "Shopping" });
      await expect(shopping.getByRole("button", { name: "Pasta", exact: true })).toBeVisible();
      await shopping.getByRole("button", { name: "Pasta", exact: true }).tap();
      await stored(() => storedMarkdown(kitchen)).toContain("- Pasta :got");
      await expect(shopping).toContainText("Put away 1 in");
      const wide = await shopping.evaluate((root) => {
        const limit = root.getBoundingClientRect().right + 1;
        return Array.from(root.querySelectorAll("*")).filter((el) => el.getBoundingClientRect().right > limit).length;
      });
      expect(wide).toBe(0);
      await page.screenshot({ path: testInfo.outputPath("dashboard-shopping-360.png") });
    });
  });
});
