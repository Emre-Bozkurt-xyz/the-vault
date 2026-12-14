import type { Page } from "@playwright/test";

import { editorText, gotoLive, notifyLive, openDoc } from "./support/fixtures";
import { expect, test } from "./support/snippets";

/**
 * CSS snippets in the browser (docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md §9):
 * a seeded snippet applies in Read and Live mode and never in Source mode,
 * stays inside the document body (S1), and the viewer's controls (the
 * per-view pill and the global opt-out) remove it.
 */

const DOC = "# Styled heading\n\nSome **bold words** and `inline code` in the body.\n\nLast line here.\n";

// Recognisable colours, so a computed style can only have come from the snippet.
const HEADING = "rgb(1, 2, 3)";
const BOLD = "rgb(4, 5, 6)";
const OUTLINE = "rgb(7, 8, 9)";
const CODE_BG = "rgb(10, 11, 12)";

const SNIPPET = `
.vault-md-h1 { color: rgb(1, 2, 3); }
.vault-md-strong { color: rgb(4, 5, 6); }
.vault-md-code { background-color: rgb(10, 11, 12); }
* { outline: 3px solid rgb(7, 8, 9); }
/* escape attempts: the compiler drops or confines every one */
:root { --background: rgb(255, 0, 0); }
body { background: rgb(255, 0, 0); }
html .vault-md-p { color: rgb(255, 0, 0); }
.vault-md-p { position: fixed; inset: 0; z-index: 9999; }
.vault-md-hr { background: url(https://example.com/x.png); }
`;

async function setMode(page: Page, mode: "Read" | "Live" | "Source") {
  // The switch stacks its buttons; the active one sits on top and the others
  // fan out on hover.
  await page.locator(".vault-editor-mode-switch").hover();
  await page.locator(".vault-editor-mode-switch button", { hasText: mode }).click();
  await expect(page.locator(".vault-editor-mode-switch button[aria-pressed=true]")).toHaveText(mode);
}

function computed(page: Page, selector: string, property: string) {
  return page.evaluate(
    ([sel, prop]) => {
      const element = document.querySelector(sel);
      return element ? getComputedStyle(element).getPropertyValue(prop) : null;
    },
    [selector, property] as const,
  );
}

/** Marks the current CodeMirror editor element, to tell a remount apart. */
async function markEditor(page: Page) {
  await page.evaluate(() => {
    (document.querySelector(".cm-editor") as HTMLElement & { __snippetMark?: boolean }).__snippetMark = true;
  });
}

async function sameEditor(page: Page) {
  return page.evaluate(
    () => Boolean((document.querySelector(".cm-editor") as (HTMLElement & { __snippetMark?: boolean }) | null)?.__snippetMark),
  );
}

test.describe("CSS snippets", () => {
  test("apply in Live and Read, never in Source, and stay inside the document body", async ({
    page,
    seedDoc,
    seedSnippet,
  }) => {
    const id = await seedDoc("Snippets live", DOC);
    await seedSnippet({ documentId: id, css: SNIPPET });
    await openDoc(page, id);

    // Live mode: the scope sits on `.cm-content` itself, with containment.
    const content = page.locator(".cm-content");
    await expect(content).toHaveAttribute("data-vault-snippet-scope", id);
    await expect(page.locator(`style[data-vault-snippet-for="${id}"]`)).toHaveCount(1);
    // `layout paint style` computes as its shorthand, `content`.
    expect(await computed(page, ".cm-content", "contain")).toMatch(/content|paint/);
    await expect.poll(() => computed(page, ".cm-line.vault-cm-preview-heading-1", "color")).toBe(HEADING);
    await expect.poll(() => computed(page, ".cm-content .vault-cm-preview-bold", "color")).toBe(BOLD);
    // Wins over the editor's own (deeper) inline-code styling, as in Read.
    await expect.poll(() => computed(page, ".cm-content .vault-cm-preview-code", "background-color")).toBe(CODE_BG);
    await expect.poll(() => computed(page, ".cm-line", "outline-color")).toBe(OUTLINE);

    // ...and nothing outside the body: not the scope element, the editor
    // frame, its toolbar, the page, nor the escape attempts.
    expect(await computed(page, ".cm-content", "outline-style")).toBe("none");
    expect(await computed(page, ".cm-editor", "outline-style")).toBe("none");
    expect(await computed(page, ".vault-editor-mode-switch button", "outline-style")).toBe("none");
    expect(await computed(page, "body", "background-color")).not.toBe("rgb(255, 0, 0)");
    const css = await page.locator(`style[data-vault-snippet-for="${id}"]`).textContent();
    expect(css).not.toContain("url(");
    expect(css).not.toContain("fixed");
    expect(css).not.toMatch(/(^|[\s,}]):root|(^|[\s,}])body\s*\{|(^|[\s,}])html\s/);

    // Editor chrome CodeMirror keeps outside `.cm-content` is untouched: the
    // slash menu (an autocomplete tooltip) and the block handle.
    const last = page.locator(".cm-line", { hasText: "Last line here." });
    const box = (await last.boundingBox())!;
    // Clicking the line's far right puts the caret at its end: CodeMirror's
    // coordinate mapping still works under the containment.
    await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
    await page.keyboard.type("!");
    await expect.poll(() => editorText(page)).toContain("Last line here.!");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    const menu = page.locator(".cm-tooltip-autocomplete");
    await expect(menu).toBeVisible();
    expect(await computed(page, ".cm-tooltip-autocomplete", "outline-style")).toBe("none");
    expect(await computed(page, ".cm-tooltip-autocomplete li", "outline-style")).toBe("none");
    await page.keyboard.press("Escape");
    await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
    await expect(page.locator(".vault-block-handle-add")).toBeVisible();
    expect(await computed(page, ".vault-block-handle-add", "outline-style")).toBe("none");

    // Source mode: no scope, no sheet, no styling, and the same editor.
    await markEditor(page);
    await setMode(page, "Source");
    await expect(content).not.toHaveAttribute("data-vault-snippet-scope", /.*/);
    await expect(page.locator(`style[data-vault-snippet-for="${id}"]`)).toHaveCount(0);
    await expect.poll(() => computed(page, ".cm-line", "outline-style")).toBe("none");
    expect(await sameEditor(page)).toBe(true);

    // Back to Live: applied again, still without a remount.
    await setMode(page, "Live");
    await expect(content).toHaveAttribute("data-vault-snippet-scope", id);
    await expect(page.locator(`style[data-vault-snippet-for="${id}"]`)).toHaveCount(1);
    await expect.poll(() => computed(page, ".cm-line.vault-cm-preview-heading-1", "color")).toBe(HEADING);
    expect(await sameEditor(page)).toBe(true);

    // Read mode: the canvas around the rendered body carries the scope.
    await setMode(page, "Read");
    const canvas = page.locator(`.vault-document-canvas[data-vault-snippet-scope="${id}"]`);
    await expect(canvas).toHaveCount(1);
    await expect.poll(() => computed(page, ".vault-document-canvas .vault-md-h1", "color")).toBe(HEADING);
    await expect.poll(() => computed(page, ".vault-document-canvas .vault-md-strong", "color")).toBe(BOLD);
    await expect.poll(() => computed(page, ".vault-document-canvas .vault-md-code", "background-color")).toBe(CODE_BG);
    expect(await computed(page, ".vault-document-canvas", "outline-style")).toBe("none");
    await expect(page.locator(`style[data-vault-snippet-for="${id}"]`)).toHaveCount(1);
  });

  test("without a snippet, Live writes in Read's fonts and sizes", async ({ page, seedDoc }) => {
    // Live's lines inherit from `.cm-content`; the editor theme's monospace
    // must never reach them (a regression shipped in 1a1dd7b, docs/35).
    const id = await seedDoc("Unstyled parity", "# Unstyled heading\n\nA plain paragraph.\n\n> A quote.\n");
    await openDoc(page, id);
    const style = (selector: string) =>
      page.evaluate((sel) => {
        const element = document.querySelector(sel);
        if (!element) return null;
        const computed = getComputedStyle(element);
        return { font: computed.fontFamily, size: computed.fontSize, color: computed.color };
      }, selector);
    const liveParagraph = ".cm-content > .vault-md-p .cm-line";
    await expect(page.locator(liveParagraph)).toHaveText("A plain paragraph.");
    const live = { p: await style(liveParagraph), h1: await style(".cm-content .vault-md-h1 .cm-line") };
    expect(live.p?.font).not.toMatch(/mono/i);

    await setMode(page, "Read");
    await expect(page.locator(".vault-markdown .vault-md-p").first()).toBeVisible();
    expect(await style(".vault-markdown .vault-md-p")).toEqual(live.p);
    expect(await style(".vault-markdown .vault-md-h1")).toEqual(live.h1);
  });

  test("a :scope root styles paragraphs and list items the same in Live and Read", async ({
    page,
    seedDoc,
    seedSnippet,
  }) => {
    const id = await seedDoc(
      "Snippets root",
      "# Root heading\n\nA plain paragraph of text.\n\n- a list item\n- another\n",
    );
    await seedSnippet({
      documentId: id,
      css: `
:scope { font-family: Georgia, serif; color: rgb(20, 30, 40); line-height: 2; }
/* the root is the containment box: these are dropped */
:scope { isolation: auto; display: contents; }
.vault-md-p { letter-spacing: 3px; }
`,
    });
    await openDoc(page, id);

    const read = (selector: string) =>
      page.evaluate((sel) => {
        const element = document.querySelector(sel);
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          color: style.color,
          font: style.fontFamily,
          lineHeight: style.lineHeight,
          letterSpacing: style.letterSpacing,
        };
      }, selector);

    // Live: the paragraph's line sits in a real `.vault-md-p` wrapper (docs/35)
    // and inherits from it and from `.cm-content`.
    const paragraph = ".cm-content .vault-md-p .cm-line";
    await expect(page.locator(paragraph)).toHaveText("A plain paragraph of text.");
    await expect.poll(async () => (await read(paragraph))?.color).toBe("rgb(20, 30, 40)");
    const liveParagraph = (await read(paragraph))!;
    const liveItem = (await read(".cm-content .vault-md-li .cm-line"))!;
    expect(liveParagraph.font).toContain("Georgia");
    expect(liveParagraph.letterSpacing).toBe("3px");
    expect(liveItem.color).toBe("rgb(20, 30, 40)");
    expect(liveItem.lineHeight).toBe(liveParagraph.lineHeight);
    const liveHeading = (await read(".cm-line.vault-cm-preview-heading-1"))!;
    expect(liveHeading.color).toBe("rgb(20, 30, 40)");
    // The containment survived the attempt to switch it off.
    expect(await computed(page, ".cm-content", "isolation")).toBe("isolate");
    expect(await computed(page, ".cm-content", "display")).not.toBe("contents");

    // Read: the same values on the rendered paragraph and list item.
    await setMode(page, "Read");
    const readParagraph = ".vault-document-canvas .vault-md-p";
    await expect.poll(async () => (await read(readParagraph))?.color).toBe("rgb(20, 30, 40)");
    expect(await read(readParagraph)).toEqual(liveParagraph);
    const readItem = (await read(".vault-document-canvas .vault-md-li"))!;
    expect(readItem.color).toBe(liveItem.color);
    expect(readItem.font).toBe(liveItem.font);
    expect(readItem.lineHeight).toBe(liveItem.lineHeight);
    expect(await computed(page, ".vault-document-canvas", "isolation")).toBe("isolate");
    const readHeading = (await read(".vault-document-canvas .vault-md-h1"))!;
    expect(readHeading.color).toBe(liveHeading.color);
    expect(readHeading.font).toBe(liveHeading.font);
  });

  test("a viewer's pill and global opt-out remove another author's styling", async ({
    page,
    seedUser,
    seedSharedDoc,
    seedSnippet,
    setApplyAuthorStyling,
  }) => {
    const author = await seedUser();

    // As a viewer: the read view shows the pill, which turns styling off.
    const viewed = await seedSharedDoc({ ownerId: author, title: "Snippets viewer", markdown: DOC, role: "viewer" });
    await seedSnippet({ documentId: viewed, css: SNIPPET, ownerId: author });
    await gotoLive(page, `/docs/${viewed}`);
    const canvas = page.locator(`.vault-document-canvas[data-vault-snippet-scope="${viewed}"]`);
    await expect(canvas).toHaveCount(1);
    await expect.poll(() => computed(page, ".vault-document-canvas .vault-md-h1", "color")).toBe(HEADING);
    const pill = page.getByRole("button", { name: /Custom styling on/ });
    await expect(async () => {
      if (await pill.isVisible()) await pill.click({ timeout: 2000 });
      await expect(canvas).toHaveCount(0, { timeout: 2000 });
    }).toPass();
    await expect(page.locator(`style[data-vault-snippet-for="${viewed}"]`)).toHaveCount(0);
    await expect.poll(() => computed(page, ".vault-md-h1", "color")).not.toBe(HEADING);

    // As an editor: Live mode applies it...
    const edited = await seedSharedDoc({ ownerId: author, title: "Snippets editor", markdown: DOC, role: "editor" });
    await seedSnippet({ documentId: edited, css: SNIPPET, ownerId: author });
    await openDoc(page, edited);
    await expect(page.locator(".cm-content")).toHaveAttribute("data-vault-snippet-scope", edited);
    await expect.poll(() => computed(page, ".cm-line.vault-cm-preview-heading-1", "color")).toBe(HEADING);

    // ...until the viewer turns off other authors' styling: then neither Live
    // nor Read mode, nor the read view, carries it.
    await setApplyAuthorStyling(false);
    await openDoc(page, edited);
    await expect(page.locator(".cm-content")).not.toHaveAttribute("data-vault-snippet-scope", /.*/);
    await expect(page.locator("style[data-vault-snippets]")).toHaveCount(0);
    await expect.poll(() => computed(page, ".cm-line.vault-cm-preview-heading-1", "color")).not.toBe(HEADING);
    await setMode(page, "Read");
    await expect(page.locator("[data-vault-snippet-scope]")).toHaveCount(0);

    await page.goto(`/docs/${viewed}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".vault-md-h1")).toBeVisible();
    await expect(page.locator("[data-vault-snippet-scope]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Custom styling/ })).toHaveCount(0);
  });

  test("an author's snippet reaches a reader's open page without a reload", async ({
    page,
    seedUser,
    seedSharedDoc,
    seedSnippet,
  }) => {
    test.slow();
    const author = await seedUser();
    const id = await seedSharedDoc({ ownerId: author, title: "Snippets live", markdown: DOC, role: "viewer" });
    await gotoLive(page, `/docs/${id}`);
    await expect(page.locator(".vault-md-h1")).toBeVisible();
    await expect(page.locator(`style[data-vault-snippet-for="${id}"]`)).toHaveCount(0);
    await page.evaluate(() => ((window as Window & { __sameLoad?: boolean }).__sameLoad = true));

    // What attachSnippetAction does: attach, then tell the document's readers.
    await seedSnippet({ documentId: id, css: SNIPPET, ownerId: author });
    await expect(async () => {
      await notifyLive("styles", [id]);
      await expect.poll(() => computed(page, ".vault-md-h1", "color"), { timeout: 1_500 }).toBe(HEADING);
    }).toPass({ intervals: [300, 500, 1000], timeout: 10_000 });
    expect(await page.evaluate(() => (window as Window & { __sameLoad?: boolean }).__sameLoad)).toBe(true);
  });

  test("Manage snippets opens the Snippets tab from the command palette", async ({ page, seedDoc, seedSnippet }) => {
    const id = await seedDoc("Snippets palette", DOC);
    const snippetId = await seedSnippet({ documentId: id, css: ".vault-md-h1 { color: rgb(1, 2, 3); }" });

    // The tab opens a snippet straight from its URL.
    await page.goto(`/snippets?snippet=${snippetId}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Editing “e2e-/ })).toBeVisible();
    // Back to the list, which drops the snippet from the URL. (Retried: a click
    // before hydration does nothing.)
    await expect(async () => {
      await page.getByRole("button", { name: "Back" }).click({ timeout: 2000 });
      await expect(page.getByText("Your snippets")).toBeVisible({ timeout: 2000 });
    }).toPass();
    await expect(page).toHaveURL(/\/snippets$/);

    await openDoc(page, id);

    // On an owned document, "Attach snippet…" reveals the Styling card.
    await page.keyboard.press("Control+k");
    const input = page.getByPlaceholder(/type \/ for commands/);
    await input.fill("/attach-snippet");
    await page.getByRole("button", { name: /Attach snippet/ }).click();
    const manage = page.getByRole("link", { name: "Manage snippets" });
    await expect(manage).toBeVisible();
    await expect(manage).toBeFocused();

    await page.keyboard.press("Control+k");
    await input.fill("/snippets");
    await page.getByRole("button", { name: /^\/snippets\s*Manage snippets$/ }).click();
    await expect(page).toHaveURL(/\/snippets$/);
    await expect(page.getByRole("heading", { name: "Snippets", level: 1 })).toBeVisible();
    await expect(page.locator("[data-tab-strip]").getByText("Snippets", { exact: true })).toBeVisible();
  });
});

test("the snippet editor offers classes and only properties that work", async ({ page, seedDoc, seedSnippet }) => {
  const id = await seedDoc("Snippet completion", "Text.");
  const snippetId = await seedSnippet({ documentId: id, css: ".vault-md-p { color: red; }" });
  await page.goto(`/snippets?snippet=${snippetId}`, { waitUntil: "domcontentloaded" });
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("Control+End");
  const menu = page.locator(".cm-tooltip-autocomplete");
  const pick = async (text: string, shown: string) => {
    await page.keyboard.type(text, { delay: 70 });
    await expect(menu).toContainText(shown);
    await page.waitForTimeout(150); // A menu ignores keys for its first moment.
    await page.keyboard.press("Tab");
  };
  await page.keyboard.press("Enter");
  await pick(".blockq", "vault-md-blockquote");
  await page.keyboard.type(" { ");
  await pick("backg", "background");
  await pick("var(--mut", "--muted");
  await expect(editor).toContainText(/\.vault-md-blockquote \{ background(-color)?: var\(--muted(-foreground)?\)/);
});
