import type { Page } from "@playwright/test";

import { editorText, expect, lineWith, openDoc, selection, setCaret, test } from "./support/fixtures";

/**
 * Live mode's block tools (2026-11-30 fixes): the block handle's `+`, the
 * slash menu, and rendered tables/callouts, which must never get text glued
 * against them (Markdown would make it a table row or a quote line).
 */
const HANDLE_DOC = "# Handle\n\nFirst paragraph here.\n\n- item one\n- item two\n\nLast paragraph.\n";
const TABLE_DOC =
  "# Objects\n\nIntro.\n\n| Name | Value |\n| ---- | ----- |\n| a    | 1     |\n\n> [!note] Callout\n> Body line.\n\nOutro.\n";

async function pressPlusBeside(page: Page, lineText: string) {
  const line = page.locator(".cm-line", { hasText: lineText }).first();
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
  const plus = page.locator(".vault-block-handle-add");
  await expect(plus).toBeVisible();
  const plusBox = (await plus.boundingBox())!;
  await page.mouse.move(plusBox.x + plusBox.width / 2, plusBox.y + plusBox.height / 2, { steps: 6 });
  await page.mouse.down();
  await page.mouse.up();
}

/** The lines around the first line containing `needle`. */
async function around(page: Page, needle: string) {
  const lines = (await editorText(page)).split("\n");
  const at = lines.findIndex((line) => line.includes(needle));
  return { lines, at };
}

test.describe("the block handle", () => {
  test("+ works while the editor has focus, and opens the slash menu", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("handle focused", HANDLE_DOC));
    await page.locator(".cm-line", { hasText: "First paragraph" }).first().click();
    await pressPlusBeside(page, "First paragraph");
    await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
    expect(await editorText(page)).toContain("First paragraph here.\n\n/");
  });

  test("Escape after + leaves no stray slash", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("handle escape", HANDLE_DOC));
    await page.locator(".cm-line", { hasText: "First paragraph" }).first().click();
    await pressPlusBeside(page, "First paragraph");
    await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await editorText(page)).includes("\n/\n")).toBe(false);
  });

  test("picking from the menu after + inserts the block (not an HTML tag)", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("handle pick", HANDLE_DOC));
    await page.locator(".cm-line", { hasText: "First paragraph" }).first().click();
    await pressPlusBeside(page, "First paragraph");
    await page.keyboard.type("head");
    await expect(page.locator(".cm-tooltip-autocomplete li").first()).toContainText("Heading 1");
    // CodeMirror ignores Enter for a moment after the list changes (its
    // guard against accidental picks).
    await page.waitForTimeout(200);
    await page.keyboard.press("Enter");
    const text = await editorText(page);
    expect(text).toContain("First paragraph here.\n\n# ");
    expect(text).not.toContain("<");
  });

  test("+ on a list continues the list", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("handle list", HANDLE_DOC));
    await pressPlusBeside(page, "item two");
    await page.keyboard.type("item three");
    expect(await lineWith(page, "item three")).toBe("- item three");
  });
});

test("the slash menu ranks Heading 1 first for /head", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("slash rank", "# Slash\n\nText.\n\n\n"));
  const text = await editorText(page);
  await setCaret(page, text.length - 1);
  await page.keyboard.type("/head");
  await expect(page.locator(".cm-tooltip-autocomplete li").first()).toContainText("Heading 1");
});

test.describe("rendered tables and callouts", () => {
  test("a click selects the table; typing starts its own paragraph", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("table click type", TABLE_DOC));
    const table = page.locator(".cm-content [data-live-block=table]").first();
    const box = (await table.boundingBox())!;
    await page.mouse.click(box.x + 100, box.y + box.height / 2);
    await expect(page.locator(".vault-cm-live-object-selected")).toHaveCount(1);
    await page.keyboard.type("Z");
    const { lines, at } = await around(page, "Z");
    expect(lines[at - 1]).toBe("");
    expect(lines[at - 2]).toContain("| a");
    expect(lines[at + 1]).toBe("");
  });

  test("Enter on a selected table opens a separate paragraph", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("table enter", TABLE_DOC));
    const box = (await page.locator(".cm-content [data-live-block=table]").first().boundingBox())!;
    await page.mouse.click(box.x + 100, box.y + box.height / 2);
    await page.keyboard.press("Enter");
    await page.keyboard.type("after");
    const { lines, at } = await around(page, "after");
    expect(lines[at - 1]).toBe("");
    expect(lines[at + 1]).toBe("");
  });

  test("arriving from above selects the top edge; typing goes above", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("table from above", TABLE_DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf("Intro.") + 6);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("hello");
    const { lines, at } = await around(page, "hello");
    expect(lines[at + 1]).toBe("");
    expect(lines[at + 2]).toContain("| Name");
    expect(lines[at - 1]).toBe("");
  });

  test("double-click shows the source with nothing selected", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("table dblclick", TABLE_DOC));
    const box = (await page.locator(".cm-content [data-live-block=table]").first().boundingBox())!;
    await page.mouse.dblclick(box.x + 100, box.y + box.height / 2);
    await expect(page.locator(".cm-content [data-live-block=table]")).toHaveCount(0);
    const range = await selection(page);
    expect(range.from).toBe(range.to);
  });

  test("text composed by a phone keyboard beside a selected table stands alone", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("table compose", TABLE_DOC));
    const box = (await page.locator(".cm-content [data-live-block=table]").first().boundingBox())!;
    await page.mouse.click(box.x + 100, box.y + box.height / 2);
    const cdp = await page.context().newCDPSession(page);
    for (const partial of ["Z", "Ze", "Zed"]) {
      await cdp.send("Input.imeSetComposition", { text: partial, selectionStart: partial.length, selectionEnd: partial.length });
    }
    await cdp.send("Input.insertText", { text: "Zed" });
    await expect.poll(async () => {
      const { lines, at } = await around(page, "Zed");
      return lines[at - 1] === "" && lines[at + 1] === "" && lines[at].trim() === "Zed";
    }).toBe(true);
  });
});
