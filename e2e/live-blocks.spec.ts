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
    // One press: the blank line in between is closed (`live-gaps.ts`).
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(".vault-cm-live-object-selected")).toHaveCount(1);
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

/**
 * Findings from the 2026-12-02 Live-mode exploration: edits that ran into a
 * rendered block's edge used to take the block with them.
 */
test.describe("editing next to rendered blocks keeps them whole", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  async function selectUpToLine(page: Page, startNeedle: string, startOffset: number, blockFirstLine: string) {
    const text = await editorText(page);
    const anchor = text.indexOf(startNeedle) + startOffset;
    const head = text.indexOf(blockFirstLine);
    await setCaret(page, anchor, head);
  }

  test("typing over a selection that ends at a callout keeps the callout", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("type to callout", TABLE_DOC));
    await selectUpToLine(page, "Intro.", 3, "> [!note]");
    await page.keyboard.type("X");
    const text = await editorText(page);
    expect(text).toContain("IntX");
    expect(text).toContain("> [!note] Callout\n> Body line.");
    expect(text).not.toContain("| Name");
    expect(await lineWith(page, "[!note]")).toBe("> [!note] Callout");
  });

  test("typing over a selection that ends at a table keeps the table", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("type to table", TABLE_DOC));
    await selectUpToLine(page, "Intro.", 3, "| Name");
    await page.keyboard.type("X");
    const { lines, at } = await around(page, "IntX");
    expect(lines[at + 1]).toBe("");
    expect(lines[at + 2]).toBe("| Name | Value |");
  });

  test("Backspace over a selection that ends at a callout leaves it a callout", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("backspace to callout", TABLE_DOC));
    await selectUpToLine(page, "| a ", 0, "> [!note]");
    await page.keyboard.press("Backspace");
    expect(await lineWith(page, "[!note]")).toBe("> [!note] Callout");
    await expect(page.locator(".cm-content [data-live-block]").first()).toBeVisible();
  });

  test("copy and cut of a clicked table take the whole table", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("copy table", TABLE_DOC));
    const table = page.locator(".cm-content [data-live-block=table]").first();
    const box = (await table.boundingBox())!;
    await page.mouse.click(box.x + 100, box.y + box.height / 2);
    await expect(page.locator(".vault-cm-live-object-selected")).toHaveCount(1);

    await page.keyboard.press("Control+c");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "| Name | Value |\n| ---- | ----- |\n| a    | 1     |",
    );

    await page.keyboard.press("Control+x");
    const text = await editorText(page);
    expect(text).not.toContain("| Name");
    expect(text).not.toContain("| a ");
    expect(text).toContain("Intro.\n\n> [!note] Callout");
  });
});

test("picking a [[ link suggestion leaves the caret after the link", async ({ page, seedDoc }) => {
  await seedDoc("Link Target Doc", "# Target\n");
  await openDoc(page, await seedDoc("wiki caret", "# Wiki\n\nStart\n"));
  await page.locator(".cm-line", { hasText: "Start" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" See [[E2E Link Targ");
  await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("Link Target Doc");
  // CodeMirror ignores keys for 75 ms after the list updates (`interactionDelay`).
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await page.keyboard.type(" more");
  const line = (await lineWith(page, "See [["))!;
  expect(line).toMatch(/\]\] more$/);
})

test("the code toolbar stays out of a rendered callout that ends in a fence", async ({ page, seedDoc }) => {
  const doc = "# Fences\n\nIntro.\n\n> [!note] Code inside\n> ```js\n> const a = 1;\n> ```\n\n```js\nconst b = 2;\n```\n\nOutro.\n";
  await openDoc(page, await seedDoc("callout fence toolbar", doc));
  const callout = page.locator(".cm-content [data-live-block]").first();
  const box = (await callout.boundingBox())!;
  await page.mouse.click(box.x + 120, box.y + 12);
  await expect(page.locator(".vault-cm-live-object-selected")).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(page.locator(".vault-code-tooltip")).toHaveCount(0);

  // An ordinary fence still gets its tools.
  await page.locator(".cm-line", { hasText: "const b = 2;" }).click();
  await expect(page.locator(".vault-code-tooltip")).toHaveCount(1);
});

test("Enter on an empty list item ends the list, keeping it tight", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("list exit", "# List\n\n- one\n- two\n\nAfter.\n"));
  await page.locator(".cm-line", { hasText: "two" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Out");
  const text = await editorText(page);
  expect(text).toContain("- one\n- two\n");
  expect(text).not.toContain("- one\n\n- two");
  // A blank line ends the list, so "Out" is its own paragraph, not part of "two".
  expect(text).toContain("- one\n- two\n\nOut\n\nAfter.");
});

test.describe("double-click reveals the source where it was clicked", () => {
  test("in a table cell, the caret lands in that cell", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("table dblclick cell", TABLE_DOC));
    const cell = page.locator(".cm-content [data-live-block=table] td", { hasText: "1" }).first();
    const box = (await cell.boundingBox())!;
    // The digit sits at the cell's left padding; aim just right of it.
    await page.mouse.dblclick(box.x + 18, box.y + box.height / 2);
    await expect(page.locator(".cm-content [data-live-block=table]")).toHaveCount(0);
    const text = await editorText(page);
    const row = text.indexOf("| a    | 1     |");
    const digit = row + "| a    | ".length;
    const range = await selection(page);
    expect(range.from).toBe(range.to);
    expect(range.from).toBeGreaterThanOrEqual(digit);
    expect(range.from).toBeLessThanOrEqual(digit + 1);
  });

  test("in a callout, the caret lands in the clicked text", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("callout dblclick text", TABLE_DOC));
    const body = page.locator(".cm-content [data-live-block=callout] .callout-content");
    const box = (await body.boundingBox())!;
    await page.mouse.dblclick(box.x + 30, box.y + box.height / 2);
    await expect(page.locator(".cm-content [data-live-block=callout]")).toHaveCount(0);
    const text = await editorText(page);
    const start = text.indexOf("Body line.");
    const range = await selection(page);
    expect(range.from).toBeGreaterThan(start);
    expect(range.from).toBeLessThan(start + "Body line.".length);
  });
});

test("a folded callout's title folds and unfolds it in Live mode", async ({ page, seedDoc }) => {
  const markdown = "# Fold\n\nIntro.\n\n> [!tip]- Hidden title\n> Secret body.\n\nOutro.\n";
  await openDoc(page, await seedDoc("callout fold", markdown));
  const details = page.locator(".cm-content [data-live-block=callout] details");
  await expect(details).not.toHaveAttribute("open", /.*/);
  await expect(page.getByText("Secret body.")).toBeHidden();

  const summary = (await details.locator("summary").boundingBox())!;
  await page.mouse.click(summary.x + 60, summary.y + summary.height / 2);
  await expect(details).toHaveAttribute("open", /.*/);
  await expect(page.getByText("Secret body.")).toBeVisible();
  // Still rendered (not revealed as source), and the Markdown is unchanged.
  await expect(page.locator(".cm-content [data-live-block=callout]")).toHaveCount(1);
  expect(await editorText(page)).toBe(markdown);

  await page.mouse.click(summary.x + 60, summary.y + summary.height / 2);
  await expect(details).not.toHaveAttribute("open", /.*/);
});

test("/table selects the first header, so typing names the column", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("slash table", "# Table\n\nText.\n\n\n"));
  const text = await editorText(page);
  await setCaret(page, text.length - 1);
  await page.keyboard.type("/table");
  await expect(page.locator(".cm-tooltip-autocomplete li").first()).toContainText(/table/i);
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Name");
  expect(await editorText(page)).toContain("| Name | Column |\n| --- | --- |");
});

test("an embed whose asset is unavailable shows a card", async ({ page, seedDoc }) => {
  const markdown = "# Missing\n\n![[asset:00000000-0000-4000-8000-000000000000|Old screenshot]]\n\nAfter.\n";
  await openDoc(page, await seedDoc("missing asset", markdown));
  const card = page.locator(".cm-content .vault-asset-embed--missing");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Old screenshot");
  await expect(card).toContainText("Deleted, in the Bin, or not shared with you");
});
