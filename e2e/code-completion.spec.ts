import type { Page } from "@playwright/test";

import { editorText, expect, openDoc, setCaret, sql, test } from "./support/fixtures";

/**
 * Completion inside code blocks (docs/37_CODE_COMPLETION_PLAN.md): what opens,
 * and what Enter and Tab do with it. What each language offers is unit-tested
 * (`components/markdown/completions/code-source.test.ts`).
 */

const menu = (page: Page) => page.locator(".cm-tooltip-autocomplete");
const option = (page: Page, label: string) => menu(page).locator("li", { has: page.locator(".cm-completionLabel", { hasText: new RegExp(`^${label.replace(/[()]/g, "\\$&")}$`) }) });
const block = (info: string, body: string) => `Above.\n\n\`\`\`${info}\n${body}\n\`\`\`\n\nEnd.\n`;

/** Puts the caret after `needle` and types slowly enough for the menu to follow. */
async function typeAfter(page: Page, needle: string, text: string) {
  const at = (await editorText(page)).indexOf(needle);
  expect(at).toBeGreaterThan(-1);
  await setCaret(page, at + needle.length);
  await page.keyboard.type(text, { delay: 60 });
}

test("Enter starts a new line in code; after the arrow keys it picks", async ({ openLive }) => {
  const page = await openLive(block("css", "a {\n  \n}"));
  await typeAfter(page, "a {\n  ", "col");
  await expect(option(page, "color")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  expect(await editorText(page)).toContain("a {\n  col\n");
  expect(await editorText(page)).not.toContain("color");

  await page.keyboard.type("disp", { delay: 60 });
  await expect(option(page, "display")).toBeVisible();
  await page.waitForTimeout(150); // A menu ignores keys for its first moment.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  expect(await editorText(page)).toContain("display: ");
});

test("Tab picks, in Source mode too, and indents when there is no menu", async ({ page, seedDoc }) => {
  const id = await seedDoc("Tab completion", block("js", "const total = 1;\n"));
  await openDoc(page, id);
  await page.locator(".vault-editor-mode-switch").hover();
  await page.locator(".vault-editor-mode-switch button", { hasText: "Source" }).click();
  await page.waitForSelector(".cm-content");
  await typeAfter(page, "const total = 1;\n", "tot");
  await expect(option(page, "total")).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press("Tab");
  expect(await editorText(page)).toContain("const total = 1;\ntotal\n```");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  expect(await editorText(page)).toMatch(/total\n[ \t]+\n```/);
});

test("a drawing offers Vault's colours, and picking one draws it", async ({ openLive }) => {
  const page = await openLive(block("svg", '<svg viewBox="0 0 100 50">\n<rect id="bar" width="50" height="50" />\n</svg>'));
  await page.locator(".cm-content [data-live-block=visual]").waitFor();
  await typeAfter(page, 'height="50" ', 'fill="');
  const first = option(page, "var(--chart-1)");
  await expect(first).toBeVisible();
  const swatch = first.locator(".vault-completion-swatch");
  const colour = await swatch.evaluate((square) => getComputedStyle(square).backgroundColor);
  await page.waitForTimeout(150);
  await page.keyboard.press("Tab");
  expect(await editorText(page)).toContain('height="50" fill="var(--chart-1)"');
  const bar = page.locator(".vault-cm-visual-preview").frameLocator("iframe").locator("#bar");
  await expect.poll(() => bar.evaluate((rect) => getComputedStyle(rect).fill)).toBe(colour);
});

test("menus outside code keep their Enter", async ({ openLive }) => {
  const page = await openLive("# Title\n\nText.\n\n\n");
  await setCaret(page, (await editorText(page)).length - 1);
  await page.keyboard.type("/head", { delay: 60 });
  await expect(menu(page).locator("li").first()).toContainText("Heading 1");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  expect(await editorText(page)).toContain("\n# ");

  await page.keyboard.type("T", { delay: 60 });
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("```pyth", { delay: 60 });
  await expect(menu(page)).toContainText("Python");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  expect(await editorText(page)).toContain("```python\n");
});

test("the setting keeps the menu shut until Ctrl+Space", async ({ page, seedDoc, owner }) => {
  await sql`
    insert into user_settings (user_id, namespace, key, value)
    values (${owner.id}, 'editor', 'defaults', ${sql.json({ codeSuggestions: false })})
    on conflict (user_id, namespace, key) do update set value = excluded.value`;
  try {
    const id = await seedDoc("Quiet code", block("js", "const total = 1;\n"));
    await openDoc(page, id);
    await typeAfter(page, "const total = 1;\n", "tot");
    await page.waitForTimeout(500);
    await expect(menu(page)).toHaveCount(0);
    await page.keyboard.press("Control+Space");
    await expect(option(page, "total")).toBeVisible();
  } finally {
    await sql`delete from user_settings where user_id = ${owner.id} and namespace = 'editor'`;
  }
});

test("after a dot TypeScript answers, loaded with the first one", async ({ page, seedDoc }) => {
  const id = await seedDoc("Typed completion", block("js", "const xs = [1, 2];\n"));
  await openDoc(page, id);
  await typeAfter(page, "const xs = [1, 2];\n", "cons");
  await expect(option(page, "console")).toBeVisible();
  expect(page.workers()).toHaveLength(0);
  await page.keyboard.press("Enter");

  await page.keyboard.type("xs.ma", { delay: 60 });
  await expect(option(page, "map")).toBeVisible({ timeout: 30_000 });
  expect(page.workers().length).toBe(1);
  await page.waitForTimeout(150);
  await page.keyboard.press("Tab");
  await page.keyboard.type("((x) => x.toF", { delay: 60 });
  await expect(option(page, "toFixed")).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press("Tab");
  expect(await editorText(page)).toContain("xs.map((x) => x.toFixed");
});

test("accepting a class adds the import it needs, undone in one step", async ({ page, seedDoc }) => {
  const id = await seedDoc("Import completion", block("java", "class Main {\n  \n}"));
  await openDoc(page, id);
  await typeAfter(page, "class Main {\n  ", "ArrayLi");
  await expect(option(page, "ArrayList")).toContainText("java.util");
  await page.waitForTimeout(700); // Apart from the typing, for undo.
  await page.keyboard.press("Tab");
  expect(await editorText(page)).toContain("```java\nimport java.util.ArrayList;\nclass Main {\n  ArrayList\n}");
  await page.keyboard.press("Control+z");
  expect(await editorText(page)).not.toContain("import");
  expect(await editorText(page)).not.toContain("ArrayList");
});
