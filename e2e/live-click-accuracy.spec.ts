import { expect, test } from "./support/snippets";
import { editorText, openDoc } from "./support/fixtures";

/**
 * Where a click lands in Live mode (docs/35_LIVE_BLOCK_ARCHITECTURE_PLAN.md).
 * CodeMirror places the caret from its own measure of each line; before the
 * gap patch (`patches/@codemirror+view+*.patch`) it left out the margins
 * between blocks, so a snippet's margins put every click below them lines too
 * low (2026-12-11, the Welcome page). This drives one snippet that spaces,
 * frames and floats blocks every way it can, then clicks lines from the top of
 * a long document to the bottom and checks the caret each time.
 */

const sections = Array.from({ length: 16 }, (_, n) => {
  const i = n + 1;
  return [
    `## Section ${i}`,
    "",
    `Paragraph ${i} first line with some words in it.`,
    `Paragraph ${i} second source line of the same paragraph.`,
    "",
    `> Quote ${i} line one`,
    `> Quote ${i} line two`,
    "",
    `- Item ${i} alpha`,
    `- Item ${i} beta`,
    "",
  ].join("\n");
}).join("\n");

const SNIPPET = `
:scope { font-size: 1.05rem; line-height: 1.9; }
.vault-md-h2 { margin: 2.5em 0 0.75em; padding-bottom: 0.3em; border-bottom: 2px solid rgb(200, 100, 50); }
.vault-md-h2::before { content: "❧"; display: block; margin-bottom: 0.4em; }
.vault-md-p { margin: 0 0 1.25em; }
.vault-md-blockquote { margin: 0.6em 0; padding-left: 1em; border-left: 4px solid rgb(50, 100, 200); }
.vault-md-li { margin: 0.35em 0; }
`;

const targets = [
  "Paragraph 2 second source",
  "Quote 3 line two",
  "Item 5 beta",
  "Paragraph 9 first line",
  "Quote 12 line one",
  "Item 15 alpha",
  "Paragraph 16 second source",
];

for (const width of [1280, 390]) {
  test(`clicks land on the clicked line under a spacing-heavy snippet at ${width}px`, async ({
    page,
    seedDoc,
    seedSnippet,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const id = await seedDoc("Click accuracy", `# Click accuracy\n\n${sections}`);
    await seedSnippet({ documentId: id, css: SNIPPET });
    await openDoc(page, id);
    await expect(page.locator(".cm-content")).toHaveAttribute("data-vault-snippet-scope", id);

    const misses: string[] = [];
    for (const needle of targets) {
      // CodeMirror draws only what is near the screen: bring the line in by
      // putting the caret just below it, then centre it clear of the toolbar.
      await page.evaluate((text) => {
        type View = { state: { doc: { toString(): string } }; dispatch(spec: unknown): void };
        const view = (document.querySelector(".cm-content") as HTMLElement & { cmTile: { root: { view: View } } })
          .cmTile.root.view;
        const doc = view.state.doc.toString();
        const below = doc.indexOf(String.fromCharCode(10), doc.indexOf(text)) + 1;
        view.dispatch({ selection: { anchor: Math.min(doc.length, below) }, scrollIntoView: true });
      }, needle);
      const line = page.locator(".cm-line", { hasText: needle });
      await expect(line).toBeVisible();
      await line.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(150);
      const box = (await line.boundingBox())!;
      await page.mouse.click(box.x + Math.min(box.width - 4, 40), box.y + box.height / 2);
      await page.keyboard.type("@");
      const landed = (await editorText(page)).split("\n").find((entry) => entry.includes("@")) ?? "(nowhere)";
      if (!landed.replace("@", "").includes(needle)) misses.push(`${needle} -> ${landed}`);
      await page.keyboard.press("Backspace");
    }
    expect(misses).toEqual([]);
  });
}

// Hidden frontmatter lines are `display: none` and measure as nothing at the
// page's corner; counting the way down from there as a gap put every click in a
// document with frontmatter a screen too high (2026-12-13).
test("clicks land on the clicked line below hidden frontmatter", async ({ page, seedDoc }) => {
  const body = Array.from({ length: 30 }, (_, n) => `Paragraph number ${n + 1} text.`).join("\n\n");
  const frontmatter = ["---", "status: draft", "tags: [a, b]", "---", ""].join("\n");
  await openDoc(page, await seedDoc("Click frontmatter", `${frontmatter}\n${body}\n`));

  for (const number of [1, 4, 8]) {
    const text = `Paragraph number ${number} text.`;
    const line = page.locator(".cm-line", { hasText: text });
    await expect(line).toBeVisible();
    const box = (await line.boundingBox())!;
    await page.mouse.click(box.x + 60, box.y + box.height / 2);
    await page.keyboard.type("@");
    const landed = (await editorText(page)).split("\n").find((entry) => entry.includes("@")) ?? "(nowhere)";
    expect(landed.replace("@", "")).toBe(text);
    await page.keyboard.press("Backspace");
  }
});
