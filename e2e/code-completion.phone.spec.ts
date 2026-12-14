import { editorText, expect, openDoc, setCaret, test } from "./support/fixtures";

/** On a phone suggestions come from the lists; TypeScript is never downloaded. */
test("a dot asks no worker on a phone", async ({ page, seedDoc }) => {
  const id = await seedDoc("Phone completion", "```js\nconst xs = [1];\n\n```\n");
  await openDoc(page, id);
  const at = (await editorText(page)).indexOf(";\n") + 2;
  await setCaret(page, at);
  await page.keyboard.type("Math.ma", { delay: 60 });
  const menu = page.locator(".cm-tooltip-autocomplete");
  await expect(menu).toContainText("max");
  expect(page.workers()).toHaveLength(0);
  // Room for the keyboard: a tap picks.
  expect((await menu.boundingBox())!.height).toBeLessThan(260);
  await page.waitForTimeout(150);
  await menu.locator("li", { hasText: "max" }).first().tap();
  expect(await editorText(page)).toContain("Math.max");
});
