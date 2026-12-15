import { expect, openDoc, test } from "./support/fixtures";

/**
 * Drawings on a phone-sized screen (plan 36 step 6c, as far as a browser goes):
 * each draws, fits the screen's width, and the page never scrolls sideways.
 */

const fence = (info: string, body: string) => `\`\`\`${info}\n${body}\n\`\`\``;
const WIDE = '<svg viewBox="0 0 900 200"><title>Wide</title><rect id="wide" width="900" height="200" fill="var(--chart-2)"/></svg>';
const CARDS = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px"><div class="card" style="border:1px solid var(--border);padding:8px">One</div><div class="card" style="border:1px solid var(--border);padding:8px">Two</div></div>';
const FLOW = "flowchart LR\n  A[Idea] --> B{Worth it?}\n  B -->|yes| C[Build it]\n  B -->|no| D[Let it go]";

const DOC = [
  "# Phone",
  fence("svg", WIDE),
  fence("html render", CARDS),
  fence("mermaid", FLOW),
  `- An item\n\n  ${fence("svg", WIDE.replace('id="wide"', 'id="listed"')).replace(/\n/g, "\n  ")}`,
  "End.",
].join("\n\n");

test("drawings fit a phone's width in Live", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("Phone visuals", DOC));

  const drawn = page.locator(".cm-content [data-live-block=visual]");
  await expect(drawn).toHaveCount(4);
  const width = await page.evaluate(() => window.innerWidth);
  for (let index = 0; index < 4; index += 1) {
    const block = drawn.nth(index);
    await block.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(block.locator("iframe")).toBeVisible();
    const box = (await block.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    expect(box.height).toBeGreaterThan(20);
  }
  await expect(drawn.nth(0).frameLocator("iframe").locator("#wide")).toBeVisible();
  await expect(drawn.nth(1).frameLocator("iframe").locator(".card")).toHaveCount(2);
  await expect(drawn.nth(2).frameLocator("iframe").locator("svg")).toBeVisible({ timeout: 20_000 });
  await expect(drawn.nth(3).frameLocator("iframe").locator("#listed")).toBeVisible();

  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth)).toBe(true);
  await drawn.nth(2).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: test.info().outputPath("live.png") });
});
