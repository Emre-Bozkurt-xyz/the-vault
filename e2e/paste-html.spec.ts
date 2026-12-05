import type { Page } from "@playwright/test";

import { editorText, expect, openDoc, setCaret, test } from "./support/fixtures";

/**
 * Pasting rich text (2026-12-04): a clipboard with `text/html` inserts the
 * equivalent Markdown, except where text must stay as typed (code fences).
 * The paste is a synthetic ClipboardEvent, which CodeMirror handles exactly
 * like a real one.
 */

const GOOGLE_DOCS_HTML =
  `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234abcd-7fff-0000-1111-222233334444">` +
  `<h2 dir="ltr"><span style="font-size:16pt;font-weight:400;">Pasted heading</span></h2>` +
  `<p dir="ltr"><span style="font-weight:400;">Some </span><span style="font-weight:700;">bold</span>` +
  `<span style="font-weight:400;"> and </span><a href="https://example.com/"><span style="font-weight:400;">a link</span></a></p>` +
  `<ul><li dir="ltr"><p dir="ltr"><span style="font-weight:400;">First</span></p></li>` +
  `<li dir="ltr"><p dir="ltr"><span style="font-weight:400;font-style:italic;">Second</span></p></li></ul></b>`;
const GOOGLE_DOCS_TEXT = "Pasted heading\nSome bold and a link\nFirst\nSecond";

async function paste(page: Page, data: Record<string, string>) {
  await page.evaluate((entries) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) transfer.setData(type, value);
    const event = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
    document.querySelector(".cm-content")!.dispatchEvent(event);
  }, data);
}

test("pasting HTML into Live mode inserts Markdown", async ({ page, seedDoc, storedMarkdown }) => {
  const id = await seedDoc("paste html", "# Paste\n\nIntro line.\n\n");
  await openDoc(page, id);
  const text = await editorText(page);
  await setCaret(page, text.length);
  await paste(page, { "text/html": GOOGLE_DOCS_HTML, "text/plain": GOOGLE_DOCS_TEXT });

  const expected = [
    "## Pasted heading",
    "",
    "Some **bold** and [a link](https://example.com/)",
    "",
    "- First",
    "- *Second*",
  ].join("\n");
  await expect.poll(() => editorText(page)).toBe(`# Paste\n\nIntro line.\n\n${expected}`);
  // It reaches the collaborative document (and so the stored Markdown).
  await expect.poll(() => storedMarkdown(id), { timeout: 20_000 }).toContain(expected);
  // One undo step removes the whole paste.
  await page.keyboard.press("Control+z");
  await expect.poll(() => editorText(page)).toBe("# Paste\n\nIntro line.\n\n");
  // And redo puts it back ("KeyZ": "Control+Shift+z" sends a lowercase z, read as Ctrl+Z).
  await page.keyboard.press("Control+Shift+KeyZ");
  await expect.poll(() => editorText(page)).toBe(`# Paste\n\nIntro line.\n\n${expected}`);
});

test("pasting HTML inside a code fence stays plain text", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("paste html fence", "# Fence\n\n```js\nconst a = 1;\n\n```\n\nAfter.\n"));
  const text = await editorText(page);
  const caret = text.indexOf("const a = 1;\n") + "const a = 1;\n".length;
  await setCaret(page, caret);
  await paste(page, { "text/html": "<p><b>bold</b> and <i>it</i></p>", "text/plain": "bold and it" });
  await expect.poll(() => editorText(page)).toContain("```js\nconst a = 1;\nbold and it\n```");
  expect(await editorText(page)).not.toContain("**");
});

test("pasting plain-text-equivalent HTML pastes the plain text", async ({ page, seedDoc }) => {
  await openDoc(page, await seedDoc("paste html plain", "# Plain\n\nStart \n"));
  const text = await editorText(page);
  await setCaret(page, text.indexOf("Start ") + "Start ".length);
  await paste(page, {
    "text/html": `<span style="color: rgb(0, 0, 0); font-family: Arial;">just words</span>`,
    "text/plain": "just words",
  });
  await expect.poll(() => editorText(page)).toBe("# Plain\n\nStart just words\n");
});
