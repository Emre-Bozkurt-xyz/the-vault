import type { Page } from "@playwright/test";

import { editorText, expect, setCaret, stableBox, test } from "./support/fixtures";

/** The code toolbar sits in its block's corner, off the code (`code-tools.ts`). */

const toolbar = (page: Page) => page.locator(".vault-code-tooltip");
const doc = (lines: number) => `Above.\n\n\`\`\`python\n${Array.from({ length: lines }, (_, i) => `line_${i + 1} = ${i + 1}`).join("\n")}\n\`\`\`\n\nEnd.\n`;

async function caretAfter(page: Page, needle: string) {
  await setCaret(page, (await editorText(page)).indexOf(needle) + needle.length);
}

test("stays level with the opening line while typing, covering no code", async ({ openLive }) => {
  const page = await openLive(doc(6));
  await caretAfter(page, "line_4 = 4");
  const before = await stableBox(toolbar(page));
  const opening = (await page.locator(".cm-line", { hasText: "```python" }).boundingBox())!;
  const firstCode = (await page.locator(".cm-line", { hasText: "line_1 = 1" }).boundingBox())!;
  expect(before.y + before.height).toBeLessThanOrEqual(firstCode.y + 1);
  expect(before.y + before.height).toBeGreaterThan(opening.y);
  expect(Math.abs(before.x + before.width - (opening.x + opening.width))).toBeLessThan(12);

  // The same toolbar, in the same place, not a new one for every key.
  await toolbar(page).evaluate((element) => element.setAttribute("data-same", "yes"));
  await page.keyboard.type("5 + x", { delay: 30 });
  await page.keyboard.press("ArrowUp");
  await expect(page.locator(".vault-code-tooltip[data-same]")).toHaveCount(1);
  const after = await stableBox(toolbar(page));
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);

  await page.locator(".cm-line", { hasText: "End." }).click();
  await expect(toolbar(page)).toHaveCount(0);
});

test("stays in reach in a long block, and leaves with it", async ({ openLive }) => {
  const page = await openLive(doc(90));
  await caretAfter(page, "line_60 = 60");
  await page.locator(".cm-line", { hasText: "line_60 = 60" }).evaluate((line) => line.scrollIntoView({ block: "center" }));
  const bar = (await page.locator(".vault-editor-toolbar-row").boundingBox())!;
  const box = await stableBox(toolbar(page));
  expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(box.y).toBeLessThan(bar.y + bar.height + 40);
  await toolbar(page).getByRole("button", { name: /copy/i }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("line_90 = 90");
});
