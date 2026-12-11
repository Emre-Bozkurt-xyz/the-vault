import type { Page } from "@playwright/test";

import { expect, openDoc, test } from "./support/fixtures";

/**
 * The Ctrl+K palette: arrow keys while the mouse rests over the list, and what
 * the palette leaves to the editor's `/` menu.
 */
const token = "zzpalettenav";

const input = (page: Page) => page.getByPlaceholder("Search docs, assets, guides");
const palette = (page: Page) => input(page).locator("xpath=../..");
const list = (page: Page) => palette(page).locator("div.overflow-y-auto");
const rows = (page: Page) => list(page).locator("a, button");

/** The selected row's position as shown, top to bottom. */
const selectedRow = (page: Page) =>
  list(page).evaluate((element) =>
    [...element.querySelectorAll("a, button")].findIndex(
      (row) => row.getAttribute("data-selected") === "true" || row.getAttribute("aria-selected") === "true",
    ),
  );

/** Presses `key` at key-repeat speed and records the selection after each press. */
async function hold(page: Page, key: string, times: number) {
  const seen: number[] = [];
  for (let press = 0; press < times; press += 1) {
    await page.keyboard.press(key);
    await page.waitForTimeout(40);
    seen.push(await selectedRow(page));
  }
  return seen;
}

const counting = (from: number, to: number) =>
  Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => (from < to ? from + i : from - i));

/** Opens the palette with the mouse already resting where its list will be. */
async function openUnderPointer(page: Page) {
  await page.mouse.move(720, 420);
  await page.keyboard.press("Control+k");
  await expect(input(page)).toBeFocused();
}

test.beforeEach(async ({ seedDoc }) => {
  for (let i = 1; i <= 20; i += 1) {
    await seedDoc(`palette nav ${String(i).padStart(2, "0")}`, `# Nav ${i}\n\n${token}\n`);
  }
});

test("arrow keys walk the search results in order under a resting mouse", async ({ page }) => {
  await page.goto("/workspace");
  await page.waitForTimeout(1500);
  await openUnderPointer(page);
  await input(page).fill(token);
  await expect(rows(page)).toHaveCount(20);
  await page.waitForTimeout(300);

  // Results appearing under a pointer that has not moved select nothing.
  expect(await selectedRow(page)).toBe(0);
  expect(await hold(page, "ArrowDown", 19)).toEqual(counting(1, 19));
  // Wraps at both ends.
  expect(await hold(page, "ArrowDown", 1)).toEqual([0]);
  expect(await hold(page, "ArrowUp", 20)).toEqual([...counting(19, 0)]);

  // Moving the mouse still selects, and the keys carry on from there.
  await list(page).evaluate((element) => (element.scrollTop = 0));
  const box = (await rows(page).nth(3).boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 4 });
  await expect.poll(() => selectedRow(page)).toBe(3);
  expect(await hold(page, "ArrowDown", 12)).toEqual(counting(4, 15));
});

test("arrow keys walk the command list in the order shown", async ({ page }) => {
  await page.goto("/workspace");
  await page.waitForTimeout(1500);
  await openUnderPointer(page);
  await input(page).fill("/");
  const count = await rows(page).count();
  expect(count).toBeGreaterThan(18);
  await page.waitForTimeout(300);

  expect(await selectedRow(page)).toBe(0);
  expect(await hold(page, "ArrowDown", count - 1)).toEqual(counting(1, count - 1));
});

test("a repeat answer with the same results keeps the selection", async ({ page }) => {
  await page.goto("/workspace");
  await page.waitForTimeout(1500);
  await page.keyboard.press("Control+k");
  await input(page).fill(token);
  await expect(rows(page)).toHaveCount(20);

  // A slow answer for a longer query that matches the same documents.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/content/search?*", async (route) => {
    await held;
    await route.continue();
  });
  await input(page).fill(token.slice(0, -1));
  await page.waitForTimeout(400);
  const steady = await selectedRow(page);
  await hold(page, "ArrowDown", 3);
  const answered = page.waitForResponse((response) => response.url().includes("/api/content/search"));
  release();
  await answered;
  await page.waitForTimeout(500);

  expect(await selectedRow(page)).toBe(steady + 3);
});

test("inserting belongs to the editor's / menu, not the palette", async ({ page, seedDoc, setExtension }) => {
  for (const id of ["vault.calc", "vault.calendar", "vault.dictionary", "vault.kitchen", "vault.stickers"]) {
    await setExtension(id, true);
  }
  const doc = await seedDoc("palette inserts", "# Inserts\n\nBody.\n\n");
  await openDoc(page, doc);

  await page.keyboard.press("Control+k");
  // The document's own commands are there once the page has registered itself.
  await input(page).fill("/sticker");
  await expect(rows(page).filter({ hasText: "Toggle sticker layer" })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: "Add sticker" })).toHaveCount(0);

  await input(page).fill("/insert");
  await expect(palette(page)).toContainText("No matching command.");
  await input(page).fill("/");
  for (const label of [
    "Insert",
    "Make an ingredient card",
    "Define a term",
    "Reference a definition",
    "Add sticker",
  ]) {
    await expect(rows(page).filter({ hasText: label })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");

  await page.locator(".cm-line", { hasText: "Body." }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  const menu = page.locator(".cm-tooltip-autocomplete");
  await expect(menu).toBeVisible();
  for (const title of [
    "Calc value",
    "Calc declarations",
    "Calendar",
    "Define a term",
    "Reference a definition",
    "Pantry",
    "Ingredient card",
    "Food dashboard",
    "Sticker",
  ]) {
    await expect(menu.locator("li").filter({ hasText: title }).first()).toBeAttached();
  }

  // The new `/sticker` item runs the same command the palette used to.
  await page.keyboard.type("sticker");
  await expect(menu.locator("li[aria-selected]")).toContainText("Sticker");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").filter({ hasText: "Pick a sticker" })).toBeVisible();
});
