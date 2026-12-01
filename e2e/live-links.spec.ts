import { editorText, expect, lineWith, openDoc, selectedText, selection, setCaret, test } from "./support/fixtures";

/**
 * Live mode around rendered links (2026-11-30 fixes): the caret never stands
 * inside a link's hidden `](url)`, typing beside a link is plain text, and
 * Backspace/Delete beside one remove label characters, never its brackets.
 */
const LINE = "End with [a link](https://example.com/end)";
const DOC = `# Links\n\nBefore text.\n\n${LINE}\n\nMid [mid link](https://example.com/mid) after.\n`;

test.describe("links in Live mode", () => {
  test("→ at a link's end steps past it, so typing writes plain text", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link arrow right", DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf("a link") + "a link".length);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("abc");
    expect(await lineWith(page, "End with")).toBe(`${LINE}abc`);
  });

  test("← from after a link steps into its label, never its URL", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link arrow left", DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf(LINE) + LINE.length);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("Z");
    expect(await lineWith(page, "End with")).toBe("End with [a linZk](https://example.com/end)");
  });

  test("arrows walk through a link in visible steps and keep it rendered", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link walk", DOC));
    const text = await editorText(page);
    const start = text.indexOf("Mid ") + 3;
    await setCaret(page, start);
    const steps: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("ArrowRight");
      steps.push((await selection(page)).head - start);
    }
    // Space, then into the label past "m", through it, then out past `](url)`.
    expect(steps.slice(0, 2)).toEqual([1, 3]);
    expect(steps).toContain(36);
    await expect(page.locator(".cm-line", { hasText: "Mid" }).first()).not.toContainText("https://");
  });

  test("Backspace after a link removes a label letter, not the hidden )", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link backspace", DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf(LINE) + LINE.length);
    await page.keyboard.press("Backspace");
    expect(await lineWith(page, "End with")).toBe("End with [a lin](https://example.com/end)");
  });

  test("Delete before a link removes its first label letter", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link delete", DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf("[mid link]"));
    await page.keyboard.press("Delete");
    expect(await lineWith(page, "Mid")).toBe("Mid [id link](https://example.com/mid) after.");
  });

  test("End, then typing, lands after the link", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link end key", DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf(LINE));
    await page.keyboard.press("End");
    await page.keyboard.type(" tail");
    expect(await lineWith(page, "End with")).toBe(`${LINE} tail`);
  });

  test("typing just before a link keeps it rendered", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link type before", DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf("[mid link]"));
    await page.keyboard.type("Z");
    expect(await lineWith(page, "Mid")).toBe("Mid Z[mid link](https://example.com/mid) after.");
    await expect(page.locator(".cm-line", { hasText: "Mid" }).first()).not.toContainText("https://");
  });

  test("Shift+arrows select across a link without revealing it", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("link shift select", DOC));
    const text = await editorText(page);
    await setCaret(page, text.indexOf("Mid ") + 2);
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Shift+ArrowRight");
      await expect(page.locator(".cm-line", { hasText: "Mid" }).first()).not.toContainText("https://");
    }
    expect(await selectedText(page)).toContain("[mid link](https://example.com/mid)");
  });
});
