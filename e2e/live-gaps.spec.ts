import type { Page } from "@playwright/test";

import { editorText, expect, frames, selection, setCaret, test } from "./support/fixtures";

/**
 * The space between blocks in Live mode (`components/markdown/live-gaps.ts`):
 * the blank line between two blocks takes no height until the caret is on it,
 * further ones stay open, the arrows go from block to block, and starting a
 * block moves nothing once it is typed. Hidden frontmatter is never entered.
 */

const DOC = "# Gaps\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n";
/** Three blank lines between the second paragraph and the third. */
const SPACED = "# Gaps\n\nFirst paragraph.\n\nSecond paragraph.\n\n\n\nThird paragraph.\n";
const FRONT = "---\ntags: [a]\n---\n\n";

/** The text of the caret's line, up to the caret. */
async function beforeCaret(page: Page) {
  const text = await editorText(page);
  const { head } = await selection(page);
  return text.slice(text.lastIndexOf("\n", head - 1) + 1, head);
}

test("↓ and ↑ go from block to block over closed gaps", async ({ openLive }) => {
  const page = await openLive(DOC);
  await setCaret(page, DOC.indexOf("First") + 3);
  const stops: string[] = [];
  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"]) {
    await page.keyboard.press(key);
    stops.push(await beforeCaret(page));
  }
  expect(stops.map((stop) => stop.slice(0, 2))).toEqual(["Se", "Th", "Se", "Fi", expect.stringMatching(/^#? ?G?/)]);
  // Past the last block, the document's last line opens for a new one.
  await setCaret(page, DOC.indexOf("Third"));
  await page.keyboard.press("ArrowDown");
  expect((await selection(page)).head).toBe(DOC.length);
});

test("→ steps onto a gap, which opens it, and leaving closes it", async ({ openLive }) => {
  const page = await openLive(DOC);
  const third = page.locator(".cm-line", { hasText: "Third paragraph." });
  const top = async () => (await third.boundingBox())!.y;
  await setCaret(page, DOC.indexOf("Second paragraph.") + "Second paragraph.".length);
  const closedTop = await top();

  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await top()) - closedTop).toBeGreaterThan(20);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Math.abs((await top()) - closedTop)).toBeLessThanOrEqual(1);
});

test("a block started in a gap stays where its caret was", async ({ openLive }) => {
  const doc = "# Gaps\n\n\nFirst paragraph.\n";
  const page = await openLive(doc);
  const first = page.locator(".cm-line", { hasText: "First paragraph." });
  const top = async () => (await first.boundingBox())!.y;
  await setCaret(page, doc.indexOf("# Gaps") + "# Gaps".length);
  await page.keyboard.press("ArrowRight");
  const openTop = await top();
  await page.keyboard.type("New block.");
  await expect(page.locator(".cm-content > .vault-md-p", { hasText: "New block." })).toHaveCount(1);
  // Nothing below moved when the empty line became a paragraph.
  expect(Math.abs((await top()) - openTop)).toBeLessThanOrEqual(1);
  expect(await editorText(page)).toContain("# Gaps\nNew block.\n\nFirst paragraph.");

  // Two Enters after a paragraph start a new paragraph between the two blocks.
  const again = await openLive(DOC);
  await setCaret(again, DOC.indexOf("Second paragraph.") + "Second paragraph.".length);
  await again.keyboard.press("Enter");
  await again.keyboard.press("Enter");
  await again.keyboard.type("Between.");
  await expect(again.locator(".cm-content > .vault-md-p", { hasText: "Between." })).toHaveCount(1);
  expect(await editorText(again)).toContain("Second paragraph.\n\nBetween.\n\nThird paragraph.");
});

test("extra blank lines stay open, and ↓, ↑, Delete and Backspace work through them", async ({ openLive }) => {
  const page = await openLive(SPACED);
  const third = page.locator(".cm-line", { hasText: "Third paragraph." });
  const top = async () => (await third.boundingBox())!.y;
  const second = SPACED.indexOf("Second paragraph.");

  await setCaret(page, second);
  // One blank line of each run closes; the other two before Third show.
  await expect(page.locator(".cm-content .vault-live-gap")).toHaveCount(4);
  const spacedTop = await top();
  const heads: number[] = [];
  for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"]) {
    await page.keyboard.press(key);
    heads.push((await selection(page)).head);
  }
  const blank = second + "Second paragraph.\n".length;
  expect(heads).toEqual([blank, blank + 1, SPACED.indexOf("Third"), blank + 1, blank, second]);

  // Delete at the end of the text above: each press takes something visible.
  await setCaret(page, second + "Second paragraph.".length);
  for (const expected of ["Second paragraph.\n\n\nThird", "Second paragraph.\n\nThird", "Second paragraph.Third"]) {
    await page.keyboard.press("Delete");
    expect(await editorText(page)).toContain(expected);
  }

  // Backspace at the start of the text below, the same.
  const again = await openLive(SPACED);
  await setCaret(again, SPACED.indexOf("Third"));
  await again.keyboard.press("Backspace");
  expect(await editorText(again)).toContain("Second paragraph.\n\n\nThird");
  await expect.poll(async () => spacedTop - (await top())).toBeGreaterThan(20);
  await again.keyboard.press("Backspace");
  expect(await editorText(again)).toContain("Second paragraph.\n\nThird");
  expect(await beforeCaret(again)).toBe("");
  await again.keyboard.press("Backspace");
  expect(await editorText(again)).toContain("Second paragraph.Third");

  // Enter adds a line that shows.
  await setCaret(again, (await editorText(again)).indexOf("First"));
  const before = await top();
  await again.keyboard.press("Enter");
  await again.keyboard.press("Enter");
  await expect.poll(async () => (await top()) - before).toBeGreaterThan(20);
});

test("Delete and Backspace join across the blank line between two blocks", async ({ openLive }) => {
  const page = await openLive(DOC);
  await setCaret(page, DOC.indexOf("First paragraph.") + "First paragraph.".length);
  await page.keyboard.press("Delete");
  expect(await editorText(page)).toContain("First paragraph.Second paragraph.");

  await openLive(DOC);
  await setCaret(page, DOC.indexOf("Second"));
  await page.keyboard.press("Backspace");
  expect(await editorText(page)).toContain("First paragraph.Second paragraph.");
});

test("the top of a document with frontmatter: arrows, Enter, Delete and Backspace", async ({ openLive }) => {
  const doc = `${FRONT}First line.\n\nSecond line.\n`;
  const page = await openLive(doc);
  const start = doc.indexOf("First");
  const first = page.locator(".cm-line", { hasText: "First line." });
  const top = async () => (await first.boundingBox())!.y;
  await expect(page.locator(".cm-content > .vault-live-block[data-first-block]")).toHaveCSS("margin-top", "0px");

  // Nothing moves or deletes into the hidden lines.
  await setCaret(page, start);
  for (const key of ["ArrowUp", "ArrowLeft", "Shift+ArrowLeft", "Backspace", "ControlOrMeta+Backspace"]) {
    await page.keyboard.press(key);
    expect(await selection(page), key).toMatchObject({ anchor: start, head: start });
    expect(await editorText(page), key).toBe(doc);
  }
  await setCaret(page, start + 3);
  await page.keyboard.press("ArrowUp");
  expect((await selection(page)).head).toBeGreaterThanOrEqual(start);
  await setCaret(page, start + 3);
  await page.keyboard.press("Shift+ArrowUp");
  expect(await selection(page)).toMatchObject({ anchor: start + 3, head: start });

  // Enter opens a line that shows, and ↑ reaches it and stops there.
  await setCaret(page, start);
  const closedTop = await top();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await top()) - closedTop).toBeGreaterThan(20);
  await page.keyboard.press("ArrowUp");
  expect((await selection(page)).head).toBe(start);
  await page.keyboard.press("ArrowUp");
  expect((await selection(page)).head).toBe(start);

  // Backspace can't reach past it; Delete takes it away again.
  await page.keyboard.press("Backspace");
  expect(await editorText(page)).toBe(`${FRONT}\nFirst line.\n\nSecond line.\n`);
  await page.keyboard.press("Delete");
  expect(await editorText(page)).toBe(doc);
  await expect.poll(async () => Math.abs((await top()) - closedTop)).toBeLessThanOrEqual(1);

  // So does Backspace from the line under it.
  await setCaret(page, start);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Backspace");
  expect(await editorText(page)).toBe(doc);

  // Frontmatter without a trailing blank line still moves text down on Enter.
  const bare = "---\ntags: [a]\n---\nBare body.\n";
  const barePage = await openLive(bare);
  const bareLine = barePage.locator(".cm-line", { hasText: "Bare body." });
  const bareTop = (await bareLine.boundingBox())!.y;
  await setCaret(barePage, bare.indexOf("Bare"));
  await barePage.keyboard.press("Enter");
  await expect.poll(async () => (await bareLine.boundingBox())!.y - bareTop).toBeGreaterThan(20);
});

test("a paragraph typed at the document's end stays where its caret was", async ({ openLive }) => {
  const page = await openLive("# End\n\nOnly paragraph.");
  await setCaret(page, (await editorText(page)).length);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const line = page.locator(".cm-line.cm-activeLine");
  const before = (await line.boundingBox())!.y;
  await page.keyboard.type("Next");
  expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
  await expect(page.locator(".cm-content > .vault-md-p")).toHaveCount(2);
});

test("a click that closes the gap the caret was on stays a click", async ({ openLive }) => {
  const page = await openLive(DOC);
  const third = page.locator(".cm-line", { hasText: "Third paragraph." });
  await setCaret(page, DOC.indexOf("Second paragraph.") + "Second paragraph.".length + 1);
  const box = (await third.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 61, box.y + box.height / 2);
  await frames(page, 2);
  // Held open while the button is down, closed after.
  expect((await third.boundingBox())!.y).toBeCloseTo(box.y, 0);
  await page.mouse.up();
  await expect.poll(async () => (await third.boundingBox())!.y).toBeLessThan(box.y - 10);
  const { anchor, head } = await selection(page);
  expect(anchor).toBe(head);
  const text = await editorText(page);
  expect(text.slice(text.lastIndexOf("\n", head - 1) + 1, head)).toMatch(/^Third/);
});
