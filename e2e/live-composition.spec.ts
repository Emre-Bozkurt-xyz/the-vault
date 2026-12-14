import type { Page } from "@playwright/test";

import { editorText, expect, openDoc, setCaret, test } from "./support/fixtures";

/**
 * Composed typing in Live mode: how phone keyboards and many languages enter
 * text. The browser owns the line while a word is being composed, so moving it
 * into another element breaks the word off and its first letter comes out
 * twice. Live's block wrappers did exactly that at the start of every new
 * paragraph (2026-12-12 to 2026-12-13); see `createLiveBlockWrappers`.
 */
async function compose(page: Page, word: string) {
  const cdp = await page.context().newCDPSession(page);
  for (let length = 1; length <= word.length; length += 1) {
    await cdp.send("Input.imeSetComposition", { text: word.slice(0, length), selectionStart: length, selectionEnd: length });
    await page.waitForTimeout(60);
  }
  await cdp.send("Input.insertText", { text: word });
  await page.waitForTimeout(200);
  await cdp.detach();
}

/** `|` is the caret. `keys` are pressed before the two words are composed. */
const cases: { name: string; doc: string; keys?: string[]; expected: string; within: string }[] = [
  { name: "an empty document", doc: "|", expected: "Zed fox", within: ".vault-md-p" },
  { name: "the end of a paragraph", doc: "Intro |", expected: "Intro Zed fox", within: ".vault-md-p" },
  { name: "a new paragraph at the end", doc: "Intro.|", keys: ["Enter", "Enter"], expected: "Intro.\n\nZed fox", within: ".vault-md-p" },
  {
    name: "a new paragraph between two",
    doc: "Intro.|\n\nNext.",
    keys: ["Enter", "Enter"],
    expected: "Intro.\n\nZed fox\n\nNext.",
    within: ".vault-md-p",
  },
  { name: "the line under a heading", doc: "# Head|", keys: ["Enter"], expected: "# Head\nZed fox", within: ".vault-md-p" },
  { name: "a new heading", doc: "Intro.\n\n## |", expected: "Intro.\n\n## Zed fox", within: ".vault-md-h2" },
  { name: "a new list item", doc: "- one|", keys: ["Enter"], expected: "- one\n- Zed fox", within: ".vault-md-ul > .vault-md-li" },
  {
    name: "a nested task",
    doc: "- [ ] one\n  - [ ] |\n- two",
    expected: "- [ ] one\n  - [ ] Zed fox\n- two",
    within: ".vault-md-li .vault-md-li",
  },
  { name: "a quote", doc: "> |", expected: "> Zed fox", within: ".vault-md-blockquote" },
];

for (const { name, doc, keys = [], expected, within } of cases) {
  test(`composing in ${name}`, async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc(`compose ${name}`, doc.replace("|", "")));
    await setCaret(page, doc.indexOf("|"));
    for (const key of keys) await page.keyboard.press(key);
    await compose(page, "Zed");
    await page.keyboard.press("Space");
    await compose(page, "fox");
    expect((await editorText(page)).trimEnd()).toBe(expected);
    // The blocks caught up once the words were done.
    await expect(page.locator(`.cm-content ${within}`, { hasText: "Zed fox" })).not.toHaveCount(0);
  });
}
