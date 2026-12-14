import { readFileSync } from "node:fs";

import type { Locator, Page } from "@playwright/test";

import { expect, openDoc, settled, stored, test } from "./support/fixtures";

test.use({ contextOptions: { reducedMotion: "reduce" } });

/**
 * The recipe card, cooking and the Food page on the user's kind of content
 * (docs/33_KITCHEN_POLISH_PLAN.md §4.7, §4.8, §8): a long real pantry, a
 * recipe with a remark line, at 360 px and the default phone, in Live and
 * Read mode. Nothing is wider than its block, sheets fit with their footer on
 * screen, and the Food page offers its own setup.
 */
function localDay(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const MAC = [
  "# Mac & Cheese",
  "",
  "## Ingredients",
  "",
  ':::ingredients{serves=6 time="45 min"}',
  "- 1 lb (454 g) dry cavatappi",
  "- 5 tbsp unsalted butter, plus more for greasing",
  "- 3 tbsp (24 g) all-purpose flour",
  "- 2½ tsp garlic powder",
  "- 288 g sharp cheddar (~2½ cups)",
  "- 1 cup 18% table cream",
  "- Additional cheese for topping as needed for full coverage",
  ":::",
  "",
  "## Steps",
  "",
  "1. Boil the cavatappi for 8 minutes, then drain.",
  "2. Melt the butter, whisk in the flour and the cream, then stir in the cheddar for 3–4 minutes.",
  "3. Bake for 35–40 minutes with the extra cheese.",
].join("\n");

const TILAPIA = [
  "# Lemon Garlic Tilapia Fettuccine",
  "",
  ':::ingredients{serves=2}',
  "- 3 tilapia fillets (100 g each)",
  "- 200 g fettuccine",
  "- 1 cup 18% table cream",
  "- 2 tsp smoked paprika",
  "- 4 garlic cloves",
  "- 3 tbsp butter",
  ":::",
  "",
  "1. Season the tilapia with the smoked paprika.",
  "2. Fry the garlic cloves in the butter for 2 minutes.",
].join("\n");

async function noneWiderThan(block: Locator, selector = "*") {
  return block.evaluate(
    (root, selectorText) => {
      const limit = root.getBoundingClientRect().right + 1;
      return Array.from(root.querySelectorAll(selectorText))
        .filter((element) => element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().right > limit)
        .map((element) => element.className.toString())
        .slice(0, 5);
    },
    selector,
  );
}

/** Scrolls so the block starts just under the editor's toolbar. */
async function showTop(block: Locator) {
  await block.evaluate((element) => {
    element.scrollIntoView({ block: "start" });
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight && getComputedStyle(parent).overflowY !== "visible") {
        parent.scrollTop -= 150;
        break;
      }
    }
  });
}

async function noSidewaysScroll(page: Page) {
  const sideways = await page.locator(".cm-scroller").evaluate((el) => el.scrollWidth - el.clientWidth).catch(() => 0);
  expect(sideways).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
}

for (const size of [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
]) {
  test(`the recipe card, cooking and the Food page at ${size.width} px`, async ({ page, seedDoc, seedFolder, setExtension, storedMarkdown }, testInfo) => {
    await page.setViewportSize(size);
    test.setTimeout(90_000);
    const folder = await seedFolder("recipe food");
    const pantry = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8").replace(/\r\n/g, "\n");
    const dans = await seedDoc("recipe dans", `# Dans\n\n${pantry.replace(":::pantry", ':::pantry{name="Dans"}')}`, { folderId: folder });
    await seedDoc("recipe ems", ':::pantry{name="Ems"}\n### Fridge\n- Smoked paprika\n- Butter\n:::', { folderId: folder });
    const mac = await seedDoc("mac and cheese", MAC, { folderId: folder });
    const tilapia = await seedDoc("lemon garlic tilapia fettuccine", TILAPIA, { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: dans });

    // The card: its label goes (the heading above says it), the remark is read but never counted.
    await openDoc(page, mac, ".vault-ingredients-status");
    const card = page.locator(".vault-ingredients");
    await expect(card).toBeVisible();
    await expect(card.locator(".vault-ingredients-status")).toContainText("At");
    await expect(card.locator(".vault-ingredients-label")).not.toContainText("Ingredients");
    await expect(card.locator(".vault-ingredients-label")).toContainText("45 min");
    const remark = card.locator(".vault-ingredients-remark");
    await expect(remark).toContainText("Additional cheese for topping");
    await expect(remark.getByRole("checkbox")).toHaveCount(0);
    expect(await noneWiderThan(card)).toEqual([]);
    await noSidewaysScroll(page);
    await showTop(card);
    await page.screenshot({ path: testInfo.outputPath(`card-live-${size.width}.png`) });

    // Read mode draws the same card.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(page.locator(".vault-ingredients-status")).toContainText("At");
    await expect(page.locator(".vault-ingredients-label")).not.toContainText("Ingredients");
    expect(await noneWiderThan(page.locator(".vault-ingredients"))).toEqual([]);
    await showTop(page.locator(".vault-ingredients"));
    await page.screenshot({ path: testInfo.outputPath(`card-read-${size.width}.png`) });
    await page.locator('button[title="Read mode"]').dispatchEvent("click");

    // Cook mode: this step's amounts under it, a timer chip that reads "8 min".
    await card.getByRole("button", { name: "Cook", exact: true }).tap();
    const cook = page.getByRole("dialog");
    await expect(cook.locator(".vault-cook-step")).toContainText("Boil the cavatappi");
    await expect(cook.locator(".vault-cook-uses")).toContainText("1 lb");
    await expect(cook.getByRole("button", { name: "Start 8 min timer" })).toHaveText("8 min");
    const box = (await cook.locator(".vault-cook-footer").boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
    await page.screenshot({ path: testInfo.outputPath(`cook-${size.width}.png`) });
    await cook.getByRole("button", { name: "Next" }).tap();
    await expect(cook.getByRole("button", { name: "Start 3–4 min timer" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`cook-step2-${size.width}.png`) });
    await cook.getByRole("button", { name: "Next" }).tap();
    await expect(cook.getByRole("button", { name: "Start 35–40 min timer" })).toBeVisible();

    // "I made this": a sheet with a pinned footer; Keep unless it is certain; levels never used up.
    await cook.getByRole("button", { name: "I made this" }).tap();
    const made = page.getByRole("dialog");
    await expect(made.getByRole("heading", { name: "I made this" })).toBeVisible();
    await settled(made);
    const madeBox = (await made.boundingBox())!;
    expect(madeBox.y).toBeGreaterThanOrEqual(0);
    expect(Math.round(madeBox.y + madeBox.height)).toBeLessThanOrEqual(size.height + 1);
    const footer = made.locator(".vault-kitchen-sheet-foot");
    await expect(footer.getByRole("button", { name: /Just log it|Update Dans/ })).toBeInViewport();
    const cream = made.getByRole("group", { name: "18% table cream after cooking" });
    await expect(cream.getByRole("button", { name: "Keep" })).toHaveAttribute("aria-pressed", "true");
    await expect(cream.getByRole("button", { name: "Used up" })).toHaveAttribute("aria-pressed", "false");
    await expect(made.getByRole("button", { name: "More portions" })).toBeVisible();
    expect(await noneWiderThan(made, ".vault-kitchen-sheet-body *")).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`made-${size.width}.png`) });
    await made.getByRole("button", { name: "Just log it" }).tap();
    await stored(() => storedMarkdown(mac)).toContain("made=1");

    // The card for a recipe that serves 2: the box ticks, marks only for exceptions.
    await openDoc(page, tilapia, ".vault-ingredients-status");
    const second = page.locator(".vault-ingredients");
    await expect(second.locator(".vault-ingredients-label")).toContainText("Ingredients"); // no heading above this one
    await expect(second.locator(".vault-ingredients-item", { hasText: "smoked paprika" }).locator(".vault-ingredients-tag")).toHaveText("at Ems");
    await second.getByRole("checkbox", { name: /fettuccine/ }).check();
    await expect(second.locator(".vault-ingredients-item.is-ticked")).toHaveCount(1);
    await showTop(second);
    await page.screenshot({ path: testInfo.outputPath(`card2-${size.width}.png`) });
  });

  test(`the Food page, its setup offer and its blocks at ${size.width} px`, async ({ page, seedDoc, seedFolder, setExtension, storedMarkdown }, testInfo) => {
    await page.setViewportSize(size);
    const folder = await seedFolder("e2e food page");
    const pantry = readFileSync("extensions/kitchen/fixtures/real-pantry.md", "utf8").replace(/\r\n/g, "\n");
    const dans = await seedDoc("page dans", `# Dans\n\n${pantry.replace(":::pantry", ':::pantry{name="Dans"}')}\n\n- Spinach :exp[${localDay(1)}]`, { folderId: folder });
    await seedDoc("page ems", `:::pantry{name="Ems"}\n### Fridge\n- Milk :exp[${localDay(-1)}]\n- Smoked paprika\n:::`, { folderId: folder });
    await seedDoc("page mac", MAC, { folderId: folder });
    await seedDoc("page tilapia", TILAPIA, { folderId: folder });
    const empty = await seedDoc("empty kitchen", ':::pantry{name="Empty"}\n### Fridge\n:::', { folderId: folder });
    await setExtension("vault.kitchen", true, { folderId: folder, currentKitchen: dans });

    // The empty kitchen offers the dashboard; the folder has no hub yet, so one is created.
    await openDoc(page, empty);
    const offer = page.getByRole("button", { name: "Set up the Food page" });
    await expect(offer).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`offer-${size.width}.png`) });
    await offer.tap();
    await expect(page.getByRole("region", { name: "Kitchens" })).toBeVisible({ timeout: 15_000 });

    const kitchens = page.getByRole("region", { name: "Kitchens" });
    await expect(kitchens.getByRole("listitem").filter({ hasText: "Dans" })).toContainText("You're here");
    await expect(kitchens.getByRole("listitem").filter({ hasText: "Ems" })).toContainText("I'm here now");
    expect(await noneWiderThan(kitchens)).toEqual([]);
    const soon = page.getByRole("region", { name: "Use soon" });
    await expect(soon).toBeVisible();
    expect(await noneWiderThan(soon)).toEqual([]);
    const cookable = page.getByRole("region", { name: "Recipes to cook" });
    await expect(cookable).toBeVisible();
    // Chips say the ingredient only; the remark never appears.
    await expect(cookable).not.toContainText("Additional cheese");
    await expect(cookable).not.toContainText("needs smoked");
    await expect(cookable).toContainText("Needs smoked paprika");
    expect(await noneWiderThan(cookable)).toEqual([]);
    const recipes = page.getByRole("region", { name: "Recipes", exact: true });
    await expect(recipes.getByRole("listitem")).toHaveCount(2);
    expect(await noneWiderThan(recipes)).toEqual([]);
    await noSidewaysScroll(page);
    for (const [name, block] of [["kitchens", kitchens], ["soon", soon], ["cookable", cookable], ["recipes", recipes]] as const) {
      await showTop(block);
      await page.screenshot({ path: testInfo.outputPath(`food-${name}-${size.width}.png`) });
    }

    // Read mode.
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(page.getByRole("region", { name: "Recipes", exact: true })).toBeVisible();
    expect(await noneWiderThan(page.getByRole("region", { name: "Recipes", exact: true }))).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`food-read-${size.width}.png`), fullPage: true });
    await page.locator('button[title="Read mode"]').dispatchEvent("click");

    // Once the page has the dashboard the offer is gone, and nothing was overwritten.
    await openDoc(page, empty);
    await expect(page.getByRole("button", { name: "Set up the Food page" })).toHaveCount(0);
    expect(await storedMarkdown(dans)).toContain("Spinach");
  });
}
