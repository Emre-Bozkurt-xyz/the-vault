import { editorText, expect, openDoc, selection, setCaret, test } from "./support/fixtures";

/**
 * The space between blocks in Live mode (`components/markdown/live-gaps.ts`):
 * blank lines take no height until the caret is on one, the arrows go from
 * block to block, and starting a block at a gap moves nothing once it is typed.
 */

const DOC = "# Gaps\n\nFirst paragraph.\n\nSecond paragraph.\n\n\n\nThird paragraph.\n";

test("↓ and ↑ go from block to block over closed gaps", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("gaps arrows", DOC));
  const at = async () => {
    const text = await editorText(page);
    const { head } = await selection(page);
    return text.slice(text.lastIndexOf("\n", head - 1) + 1, head);
  };
  await setCaret(page, DOC.indexOf("First") + 3);
  const stops: string[] = [];
  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"]) {
    await page.keyboard.press(key);
    stops.push(await at());
  }
  expect(stops.map((stop) => stop.slice(0, 2))).toEqual(["Se", "Th", "Se", "Fi", expect.stringMatching(/^#? ?G?/)]);
  // Past the last block, the document's last line opens for a new one.
  await setCaret(page, DOC.indexOf("Third"));
  await page.keyboard.press("ArrowDown");
  expect((await selection(page)).head).toBe(DOC.length);
});

test("→ steps onto a gap, which opens it, and typing there starts a block in place", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("gaps open", DOC));
  const third = page.locator(".cm-line", { hasText: "Third paragraph." });
  const top = async () => (await third.boundingBox())!.y;
  await setCaret(page, DOC.indexOf("Second paragraph.") + "Second paragraph.".length);
  const closedTop = await top();

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await top()) - closedTop).toBeGreaterThan(20);
  const openTop = await top();
  await page.keyboard.type("New block.");
  await expect(page.locator(".cm-content > .vault-md-p", { hasText: "New block." })).toHaveCount(1);
  // Nothing below moved when the empty line became a paragraph.
  expect(Math.abs((await top()) - openTop)).toBeLessThanOrEqual(1);
  expect(await editorText(page)).toContain("Second paragraph.\n\nNew block.\n\nThird paragraph.");
});

test("a paragraph typed at the document's end stays where its caret was", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("gaps end", "# End\n\nOnly paragraph."));
  await setCaret(page, (await editorText(page)).length);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const line = page.locator(".cm-line.cm-activeLine");
  const before = (await line.boundingBox())!.y;
  await page.keyboard.type("Next");
  expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
  await expect(page.locator(".cm-content > .vault-md-p")).toHaveCount(2);
});

test("a click that closes the gap the caret was on stays a click", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("gaps click", DOC));
  const third = page.locator(".cm-line", { hasText: "Third paragraph." });
  await setCaret(page, DOC.indexOf("Second paragraph.") + "Second paragraph.".length + 1);
  const box = (await third.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 61, box.y + box.height / 2);
  await page.waitForTimeout(100);
  // Held open while the button is down, closed after.
  expect((await third.boundingBox())!.y).toBeCloseTo(box.y, 0);
  await page.mouse.up();
  await expect.poll(async () => (await third.boundingBox())!.y).toBeLessThan(box.y - 10);
  const { anchor, head } = await selection(page);
  expect(anchor).toBe(head);
  const text = await editorText(page);
  expect(text.slice(text.lastIndexOf("\n", head - 1) + 1, head)).toMatch(/^Third/);
});
