import type { Page } from "@playwright/test";

import { editorText, expect, lineWith, openDoc, selection, setCaret, test } from "./support/fixtures";

/**
 * The formatting toolbar (`components/markdown/MarkdownToolbar.tsx`): one row
 * of `[Text v] [B] [I] [<>] [link] [List v] [+ Insert v]` at every width, whose
 * Text menu names and sets the caret line's style, and whose Insert menu
 * carries extensions' toolbar items.
 */

const DOC = ["First line here", "", "Second line", "", "- a bullet"].join("\n");

const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Formatting" });
const textTrigger = (page: Page) => page.getByTestId("toolbar-text");

/** The toolbar row's controls (and the mode switch) sit on one line, inside the viewport. */
async function expectOneRow(page: Page) {
  const layout = await page.evaluate(() => {
    const row = document.querySelector(".vault-editor-toolbar-row") as HTMLElement;
    const controls = [
      ...row.querySelectorAll<HTMLElement>("[data-toolbar-control]"),
      row.querySelector<HTMLElement>(".vault-editor-mode-switch"),
    ].filter((element): element is HTMLElement => element !== null);
    const boxes = controls.map((element) => element.getBoundingClientRect());
    return {
      count: controls.length,
      tops: boxes.map((box) => box.top),
      rightmost: Math.max(...boxes.map((box) => box.right)),
      viewport: window.innerWidth,
      rowOverflow: row.scrollWidth - row.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  // Text, B, I, code, link, List, Insert, and the mode switch.
  expect(layout.count).toBe(8);
  expect(Math.max(...layout.tops) - Math.min(...layout.tops)).toBeLessThanOrEqual(4);
  expect(layout.rightmost).toBeLessThanOrEqual(layout.viewport);
  expect(layout.rowOverflow).toBeLessThanOrEqual(0);
  expect(layout.pageOverflow).toBeLessThanOrEqual(0);
}

test.describe("the formatting toolbar", () => {
  test("stays one row at desktop, tablet and phone widths", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("toolbar row", DOC));
    await expect(toolbar(page)).toBeVisible();

    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(async () => expectOneRow(page)).toPass({ timeout: 5_000 });
    }
    // Narrow: the Text trigger keeps its icon and chevron, its label folds away.
    await expect(textTrigger(page).getByText("Paragraph")).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(textTrigger(page).getByText("Paragraph")).toBeVisible();
  });

  test("Text > Heading 2 styles the caret's line and the trigger follows the caret", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("toolbar text style", DOC));
    const second = DOC.indexOf("Second") + 3;
    await setCaret(page, second);
    await expect(textTrigger(page)).toContainText("Paragraph");

    await textTrigger(page).click();
    await page.getByRole("menuitemradio", { name: /Heading 2/ }).click();

    await expect.poll(() => lineWith(page, "Second line")).toBe("## Second line");
    await expect(textTrigger(page)).toContainText("Heading 2");
    // Focus is back in the editor, caret still in the word it was in.
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".cm-content") !== null)).toBe(true);
    expect((await selection(page)).head).toBe(second + "## ".length);

    // Choosing it again changes nothing (the menu sets a style, it does not toggle).
    await textTrigger(page).click();
    await page.getByRole("menuitemradio", { name: /Heading 2/ }).click();
    await expect.poll(() => lineWith(page, "Second line")).toBe("## Second line");

    // Moving the caret updates the trigger, and Paragraph clears the heading.
    await setCaret(page, 2);
    await expect(textTrigger(page)).toContainText("Paragraph");
    await setCaret(page, (await editorText(page)).indexOf("Second"));
    await expect(textTrigger(page)).toContainText("Heading 2");
    await textTrigger(page).click();
    await page.getByRole("menuitemradio", { name: /Paragraph/ }).click();
    await expect.poll(() => lineWith(page, "Second line")).toBe("Second line");

    // The List trigger names the list the caret is in.
    await setCaret(page, (await editorText(page)).indexOf("a bullet"));
    await expect(page.getByTestId("toolbar-list")).toHaveAttribute("aria-label", "List: Bullet list");
  });

  test("List switches a nested item's type in place, keeping it nested", async ({ page, seedDoc }) => {
    const doc = ["- parent", "  - [ ] child task", "  - sibling", "- after"].join("\n");
    await openDoc(page, await seedDoc("toolbar list switch", doc));
    const list = page.getByTestId("toolbar-list");
    const pick = async (name: RegExp) => {
      await list.click();
      await page.getByRole("menuitemradio", { name }).click();
    };

    await setCaret(page, (await editorText(page)).indexOf("child task") + 2);
    await expect(list).toHaveAttribute("aria-label", "List: Task list");
    await pick(/Bullet list/);
    await expect.poll(() => lineWith(page, "child task")).toBe("  - child task");

    await pick(/Numbered list/);
    await expect.poll(() => lineWith(page, "child task")).toBe("  1. child task");
    await expect(list).toHaveAttribute("aria-label", "List: Numbered list");

    // The sibling numbers on from it, not from the parent.
    await setCaret(page, (await editorText(page)).indexOf("sibling") + 2);
    await pick(/Numbered list/);
    await expect.poll(() => lineWith(page, "sibling")).toBe("  2. sibling");

    // Choosing the list it is in removes the marker but keeps the indent.
    await pick(/Numbered list/);
    await expect.poll(() => lineWith(page, "sibling")).toBe("  sibling");
    expect(await lineWith(page, "parent")).toBe("- parent");
    expect(await lineWith(page, "after")).toBe("- after");
  });

  test("works from the keyboard", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("toolbar keyboard", DOC));
    const second = DOC.indexOf("Second") + 2;
    await setCaret(page, second);

    // Arrow keys move between the toolbar's controls.
    await textTrigger(page).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("button", { name: "Bold" })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(textTrigger(page)).toBeFocused();

    // Enter opens the menu, End reaches its last item (Quote), Enter picks it.
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect.poll(() => lineWith(page, "Second line")).toBe("> Second line");
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".cm-content") !== null)).toBe(true);
    expect((await selection(page)).head).toBe(second + "> ".length);

    // Escape closes a menu and leaves focus on its trigger.
    await textTrigger(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(textTrigger(page)).toBeFocused();
  });

  test("an extension's insert runs from the Insert menu",async ({ page, seedDoc, setExtension }) => {
    await setExtension("vault.calendar", true);
    await openDoc(page, await seedDoc("toolbar insert", DOC));
    await setCaret(page, DOC.length);

    const insert = page.getByTestId("toolbar-insert");
    await insert.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Table" })).toBeVisible();
    await expect(menu.getByText("Calendar", { exact: true }).first()).toBeVisible();
    await menu.getByRole("menuitem", { name: "Calendar", exact: true }).click();

    await expect.poll(() => editorText(page)).toMatch(/:::calendar\{id=[^}]+\}/);
    await expect(menu).toBeHidden();
  });
});
