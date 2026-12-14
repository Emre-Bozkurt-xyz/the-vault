import { acceptCompletion, editorText, expect, lineWith, openDoc, selectedText, selection, setCaret, stableBox, test } from "./support/fixtures";

/**
 * Live mode around rendered links (2026-11-30 fixes): the caret never stands
 * inside a link's hidden `](url)`, typing beside a link is plain text, and
 * Backspace/Delete beside one remove label characters, never its brackets.
 */
const LINE = "End with [a link](https://example.com/end)";
const DOC = `# Links\n\nBefore text.\n\n${LINE}\n\nMid [mid link](https://example.com/mid) after.\n`;

test.describe("links in Live mode", () => {
  test("→ at a link's end steps past it, so typing writes plain text", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf("a link") + "a link".length);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("abc");
    expect(await lineWith(page, "End with")).toBe(`${LINE}abc`);
  });

  test("← from after a link steps into its label, never its URL", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf(LINE) + LINE.length);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("Z");
    expect(await lineWith(page, "End with")).toBe("End with [a linZk](https://example.com/end)");
  });

  test("arrows walk through a link in visible steps and keep it rendered", async ({ openLive }) => {
    const page = await openLive(DOC);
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

  test("Backspace after a link removes a label letter, not the hidden )", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf(LINE) + LINE.length);
    await page.keyboard.press("Backspace");
    expect(await lineWith(page, "End with")).toBe("End with [a lin](https://example.com/end)");
  });

  test("Delete before a link removes its first label letter", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf("[mid link]"));
    await page.keyboard.press("Delete");
    expect(await lineWith(page, "Mid")).toBe("Mid [id link](https://example.com/mid) after.");
  });

  test("End, then typing, lands after the link", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf(LINE));
    await page.keyboard.press("End");
    await page.keyboard.type(" tail");
    expect(await lineWith(page, "End with")).toBe(`${LINE} tail`);
  });

  test("typing just before a link keeps it rendered", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf("[mid link]"));
    await page.keyboard.type("Z");
    expect(await lineWith(page, "Mid")).toBe("Mid Z[mid link](https://example.com/mid) after.");
    await expect(page.locator(".cm-line", { hasText: "Mid" }).first()).not.toContainText("https://");
  });

  test("Shift+arrows select across a link without revealing it", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf("Mid ") + 2);
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Shift+ArrowRight");
      await expect(page.locator(".cm-line", { hasText: "Mid" }).first()).not.toContainText("https://");
    }
    expect(await selectedText(page)).toContain("[mid link](https://example.com/mid)");
  });

  // 2026-12-07: a selection dragged from a link's right edge to the next line
  // held the hidden `](url)`, so Backspace left `[a link` behind.
  test("deleting from the end of a link to the next line keeps the link", async ({ openLive }) => {
    const page = await openLive(DOC);
    const link = (await page.locator(".cm-line .vault-cm-preview-link", { hasText: "a link" }).boundingBox())!;
    const below = (await page.locator(".cm-line", { hasText: "Mid" }).first().boundingBox())!;
    await page.mouse.move(link.x + link.width - 1, link.y + link.height / 2);
    await page.mouse.down();
    await page.mouse.move(below.x + 1, below.y + below.height / 2, { steps: 6 });
    await page.mouse.up();

    const text = await editorText(page);
    expect(await selection(page)).toMatchObject({ from: text.indexOf(LINE) + LINE.length, to: text.indexOf("Mid [mid link]") });
    await page.keyboard.press("Backspace");
    expect(await lineWith(page, "End with")).toBe(`${LINE}Mid [mid link](https://example.com/mid) after.`);
    await expect(page.locator(".cm-line", { hasText: "End with" }).first()).not.toContainText("https://");
  });

  test("Ctrl+Backspace after a link removes the label's last word, then empties it, then the link", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    await setCaret(page, text.indexOf(LINE) + LINE.length);
    await page.keyboard.press("Control+Backspace");
    expect(await lineWith(page, "End with")).toBe("End with [a ](https://example.com/end)");
    await expect(page.locator(".cm-line", { hasText: "End with" }).first()).not.toContainText("https://");
    // The last word leaves the link, empty, for a new label; then it goes.
    await page.keyboard.press("Control+Backspace");
    expect(await lineWith(page, "End with")).toBe("End with [](https://example.com/end)");
    await page.keyboard.press("Control+Backspace");
    expect(await lineWith(page, "End with")).toBe("End with ");

    await setCaret(page, (await editorText(page)).indexOf("[mid link]"));
    await page.keyboard.press("Control+Delete");
    expect(await lineWith(page, "Mid")).toBe("Mid [ link](https://example.com/mid) after.");
  });

  test("Backspace in a link whose label is empty removes the link whole", async ({ openLive }) => {
    const page = await openLive(`${DOC}\nEmpty [](https://example.com/empty) here.\n`);
    await setCaret(page, (await editorText(page)).indexOf("[](") + 1);
    await page.keyboard.press("Backspace");
    expect(await lineWith(page, "Empty")).toBe("Empty  here.");
  });

  // 2026-12-08: deleting a label's last letter keeps the link, so it can be renamed.
  test("a link's label deleted letter by letter stays a link, ready for a new label", async ({ openLive }) => {
    const page = await openLive(DOC);
    const line = page.locator(".cm-line", { hasText: "End with" }).first();
    await setCaret(page, (await editorText(page)).indexOf(LINE) + LINE.length);
    for (let i = 0; i < "a link".length; i += 1) await page.keyboard.press("Backspace");
    expect(await lineWith(page, "End with")).toBe("End with [](https://example.com/end)");
    // Drawn as an empty slot, not as its source.
    await expect(line.locator(".vault-cm-empty-link-slot")).toBeVisible();
    await expect(line).not.toContainText("https://");

    await page.keyboard.type("new name");
    expect(await lineWith(page, "End with")).toBe("End with [new name](https://example.com/end)");
    await expect(line.locator(".vault-cm-preview-link")).toHaveText("new name");
    await expect(line).not.toContainText("https://");

    // Emptied again and left: the empty link stays, and a click puts the caret back in it.
    for (let i = 0; i < "new name".length; i += 1) await page.keyboard.press("Backspace");
    await page.keyboard.press("Home");
    await line.locator(".vault-cm-empty-link-slot").click();
    await page.keyboard.type("back");
    expect(await lineWith(page, "End with")).toBe("End with [back](https://example.com/end)");
  });

  test("an edit over part of a link's label keeps it a link; over all of it, removes the link", async ({ openLive }) => {
    const page = await openLive(DOC);
    const text = await editorText(page);
    // From inside "a link" to the end of the line: the label's tail, none of `](url)`.
    await setCaret(page, text.indexOf("a link") + 3);
    await page.keyboard.press("Shift+End");
    await page.keyboard.type("X");
    expect(await lineWith(page, "End with")).toBe("End with [a lX](https://example.com/end)");

    // The whole label, selected from the text before it: the link goes whole.
    await setCaret(page, (await editorText(page)).indexOf("Mid ") + 2);
    for (let i = 0; i < 10; i += 1) await page.keyboard.press("Shift+ArrowRight");
    expect(await selectedText(page)).toBe("d [mid link](https://example.com/mid)");
    await page.keyboard.press("Backspace");
    expect(await lineWith(page, "Mi")).toBe("Mi after.");
  });

  // 2026-12-08: typing over exactly a link's label renames the link.
  test("typing over a selected link label renames the link", async ({ openLive }) => {
    const page = await openLive(DOC);
    await setCaret(page, (await editorText(page)).indexOf("[mid link]"));
    for (let i = 0; i < "mid link".length; i += 1) await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.type("renamed");
    expect(await lineWith(page, "Mid")).toBe("Mid [renamed](https://example.com/mid) after.");
    const line = page.locator(".cm-line", { hasText: "Mid" }).first();
    await expect(line.locator(".vault-cm-preview-link")).toHaveText("renamed");
    await expect(line).not.toContainText("https://");
  });
});

/**
 * Finishing a link (2026-12-08): however a link is completed, it shows
 * rendered at once with the link toolbar, not as source until the caret
 * leaves; and the Link button opens a panel instead of writing a template.
 */
test.describe("finishing links in Live mode", () => {
  const tools = '[aria-label="Link tools"]';

  test("typing a link's closing ) renders it", async ({ openLive }) => {
    const page = await openLive("# Typed\n\nStart\n");
    await setCaret(page, (await editorText(page)).indexOf("Start") + "Start".length);
    await page.keyboard.type(" [site](https://example.com/typed)");
    expect(await lineWith(page, "Start")).toBe("Start [site](https://example.com/typed)");
    const line = page.locator(".cm-line", { hasText: "Start" }).first();
    await expect(line).not.toContainText("https://");
    await expect(page.locator(tools)).toBeVisible();
    await page.keyboard.type(" more");
    expect(await lineWith(page, "Start")).toBe("Start [site](https://example.com/typed) more");
  });

  test("an accepted [[ completion renders the link", async ({ page, seedDoc }) => {
    const target = await seedDoc("Completion target page", "# Target\n");
    await openDoc(page, await seedDoc("link completed", "# Completed\n\nSee\n"));
    await setCaret(page, (await editorText(page)).indexOf("See") + "See".length);
    await page.keyboard.type(" [[Completion target");
    await acceptCompletion(page, "Completion target page");
    expect(await lineWith(page, "See")).toBe(`See [[doc:${target}|E2E Completion target page]]`);
    const line = page.locator(".cm-line", { hasText: "See" }).first();
    await expect(line).not.toContainText("doc:");
    await expect(page.locator(tools)).toBeVisible();
  });

  test("a URL pasted over words links them, rendered", async ({ openLive }) => {
    const page = await openLive("# Pasted\n\nRead the docs today\n");
    const start = (await editorText(page)).indexOf("the docs");
    await setCaret(page, start);
    for (let i = 0; i < "the docs".length; i += 1) await page.keyboard.press("Shift+ArrowRight");
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.com/pasted");
      document.querySelector(".cm-content")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    expect(await lineWith(page, "Read")).toBe("Read [the docs](https://example.com/pasted) today");
    await expect(page.locator(".cm-line", { hasText: "Read" }).first()).not.toContainText("https://");
  });

  test("the link panel links selected words to a web address", async ({ openLive }) => {
    const page = await openLive("# Panel\n\nRead the docs today\n");
    const start = (await editorText(page)).indexOf("the docs");
    await setCaret(page, start);
    for (let i = 0; i < "the docs".length; i += 1) await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Control+Shift+K");
    const panel = page.getByRole("dialog", { name: "Insert link" });
    await expect(panel.getByRole("textbox").first()).toHaveValue("the docs");
    await page.keyboard.type("example.com/panel");
    await page.keyboard.press("Enter");
    await expect(panel).toHaveCount(0);
    expect(await lineWith(page, "Read")).toBe("Read [the docs](https://example.com/panel) today");
    await expect(page.locator(".cm-line", { hasText: "Read" }).first()).not.toContainText("https://");
    expect((await selection(page)).head).toBe(start + "[the docs](https://example.com/panel)".length);
  });

  test("the link panel finds a document by title, and edits a link", async ({ page, seedDoc }) => {
    const target = await seedDoc("Panel target notes", "# Target\n");
    await openDoc(page, await seedDoc("link panel doc", "# Panel\n\nSee here\n"));
    await setCaret(page, (await editorText(page)).indexOf("See") + "See ".length);
    await page.keyboard.press("Control+Shift+K");
    const panel = page.getByRole("dialog", { name: "Insert link" });
    await page.keyboard.type("my notes");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Panel target");
    await expect(panel.getByRole("option", { name: /Panel target notes/ })).toBeVisible();
    await page.keyboard.press("Enter");
    expect(await lineWith(page, "See")).toBe(`See [[doc:${target}|my notes]]here`);

    // Edit link from the toolbar: change its text, keep its target.
    await setCaret(page, (await editorText(page)).indexOf("my notes") + 2);
    await page.locator(tools).getByRole("button", { name: "Edit link" }).click();
    const edit = page.getByRole("dialog", { name: "Edit link" });
    await expect(edit.getByRole("textbox").nth(1)).toHaveValue("E2E Panel target notes");
    await edit.getByRole("textbox").first().fill("the notes");
    await edit.getByRole("button", { name: "Save" }).click();
    expect(await lineWith(page, "See")).toBe(`See [[doc:${target}|the notes]]here`);
  });
});

/**
 * Following links (2026-12-07): in Live mode a click on a rendered link opens
 * it, wherever it is drawn (a line of text, a table, a callout, an embed),
 * and the preview card waits for Ctrl/Cmd.
 */
test.describe("following links in Live mode", () => {
  const card = ".vault-md-definition-card";

  /** A target document and a source document linking to it from every context. */
  async function seedLinked(seedDoc: (title: string, markdown: string) => Promise<string>, name: string) {
    const target = await seedDoc(`${name} target`, "# Target\n\nThe linked page.\n");
    const link = `[[doc:${target}|Target page]]`;
    const source = await seedDoc(
      `${name} source`,
      [
        "# Source",
        "",
        `Inline ${link} here.`,
        "",
        "Web [a site](https://example.com/site) and https://example.com/bare end.",
        "",
        "| Name | Where |",
        "| --- | --- |",
        `| ${link} | [a site](https://example.com/cell) |`,
        "",
        "> [!note] Callout",
        `> In a callout: ${link}`,
        "",
        "Last line of plain text.",
        "",
      ].join("\n"),
    );
    return { target, source };
  }

  /** Records `window.open` calls instead of opening tabs. */
  async function recordOpens(page: import("@playwright/test").Page) {
    await page.evaluate(() => {
      const opened: string[] = [];
      (window as unknown as { __opened: string[] }).__opened = opened;
      window.open = (url) => {
        opened.push(String(url));
        return null;
      };
    });
    return () => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  }

  test("a click on a link in a line opens the document", async ({ page, seedDoc }) => {
    const { target, source } = await seedLinked(seedDoc, "click inline");
    await openDoc(page, source);
    await page.locator(".cm-line .vault-cm-preview-wiki-link", { hasText: "Target page" }).first().click();
    await page.waitForURL(`**/docs/${target}`);
  });

  test("a click on a link in a table opens the document", async ({ page, seedDoc }) => {
    const { target, source } = await seedLinked(seedDoc, "click table");
    await openDoc(page, source);
    await page.locator(".vault-cm-table-rendered [data-href]", { hasText: "Target page" }).click();
    await page.waitForURL(`**/docs/${target}`);
  });

  test("a click on a link in a callout opens the document", async ({ page, seedDoc }) => {
    const { target, source } = await seedLinked(seedDoc, "click callout");
    await openDoc(page, source);
    await page.locator(".vault-cm-callout-rendered [data-href]", { hasText: "Target page" }).click();
    await page.waitForURL(`**/docs/${target}`);
  });

  test("web links open in a new tab and leave the caret where it was", async ({ page, seedDoc }) => {
    const { source } = await seedLinked(seedDoc, "click web");
    await openDoc(page, source);
    const text = await editorText(page);
    const caret = text.indexOf("Last line") + 4;
    await setCaret(page, caret);
    const opened = await recordOpens(page);

    await page.locator(".cm-line .vault-cm-preview-link", { hasText: "a site" }).click();
    await page.locator(".cm-line .vault-cm-preview-link", { hasText: "https://example.com/bare" }).click();
    await page.locator(".vault-cm-table-rendered [data-href]", { hasText: "a site" }).click();

    expect(await opened()).toEqual([
      "https://example.com/site",
      "https://example.com/bare",
      "https://example.com/cell",
    ]);
    expect(await selection(page)).toMatchObject({ anchor: caret, head: caret });
    expect(page.url()).toContain(`/docs/${source}`);
  });

  test("Alt+click puts the caret in a link without following it", async ({ page, seedDoc }) => {
    const { source } = await seedLinked(seedDoc, "alt click");
    await openDoc(page, source);
    const opened = await recordOpens(page);
    await page.locator(".cm-line .vault-cm-preview-link", { hasText: "a site" }).click({ modifiers: ["Alt"] });
    const text = await editorText(page);
    const { head } = await selection(page);
    expect(head).toBeGreaterThanOrEqual(text.indexOf("[a site]"));
    expect(head).toBeLessThanOrEqual(text.indexOf("[a site]") + "[a site".length);
    expect(await opened()).toEqual([]);
    expect(page.url()).toContain(`/docs/${source}`);
  });

  test("a drag that starts on a link selects text and opens nothing", async ({ page, seedDoc }) => {
    const { source } = await seedLinked(seedDoc, "drag from link");
    await openDoc(page, source);
    const opened = await recordOpens(page);
    const box = (await page.locator(".cm-line .vault-cm-preview-link", { hasText: "a site" }).boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 4 });
    await page.mouse.move(box.x + box.width + 60, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    expect((await selectedText(page)).length).toBeGreaterThan(3);
    expect(await opened()).toEqual([]);
    expect(page.url()).toContain(`/docs/${source}`);
  });

  test("links open from headings, lists, tasks, quotes, HTML and embeds", async ({ page, seedDoc }) => {
    const embedded = await seedDoc("contexts embedded", "Embedded [e site](https://example.com/e) text.\n");
    const source = await seedDoc(
      "contexts source",
      [
        "# Heading [h site](https://example.com/h)",
        "",
        "- List [l site](https://example.com/l)",
        "- [ ] Task [t site](https://example.com/t)",
        "",
        "> Quote [q site](https://example.com/q)",
        "",
        'Inline HTML <a href="https://example.com/html">html site</a> here.',
        "",
        `![[doc:${embedded}|Embedded page]]`,
        "",
        "Last line.",
        "",
      ].join("\n"),
    );
    await openDoc(page, source);
    const opened = await recordOpens(page);

    for (const label of ["h site", "l site", "t site", "q site"]) {
      await page.locator(".cm-line .vault-cm-preview-link", { hasText: label }).click();
    }
    await page.locator(".vault-cm-html-inline-preview a", { hasText: "html site" }).click();
    await page.locator(".vault-cm-document-embed-preview [data-href]", { hasText: "e site" }).click();

    expect(await opened()).toEqual(["h", "l", "t", "q", "html", "e"].map((path) => `https://example.com/${path}`));
    expect(page.url()).toContain(`/docs/${source}`);

    // The embed's title is a link to the embedded document.
    await page.locator(".vault-cm-document-embed-preview .vault-md-document-embed-title").click();
    await page.waitForURL(`**/docs/${embedded}`);
  });

  test("Ctrl+click and middle-click open a link in a new tab", async ({ page, seedDoc }) => {
    const { target, source } = await seedLinked(seedDoc, "new tab");
    await openDoc(page, source);
    const opened = await recordOpens(page);

    await page.locator(".cm-line .vault-cm-preview-wiki-link", { hasText: "Target page" }).first().click({ modifiers: ["Control"] });
    await page.locator(".vault-cm-table-rendered [data-href]", { hasText: "Target page" }).click({ button: "middle" });
    await page.mouse.move(5, 400);

    expect(await opened()).toEqual([`/docs/${target}`, `/docs/${target}`]);
    expect(page.url()).toContain(`/docs/${source}`);
  });

  test("a link shown as source is text: a click edits, Ctrl+click follows", async ({ page, seedDoc }) => {
    const { source } = await seedLinked(seedDoc, "revealed");
    await openDoc(page, source);
    const opened = await recordOpens(page);
    const text = await editorText(page);
    // A caret inside the hidden `](url)` shows the link's source.
    await setCaret(page, text.indexOf("https://example.com/site") + 10);
    const url = page.locator(".cm-line", { hasText: "https://example.com/site" }).first();
    await expect(url).toBeVisible();

    const box = (await url.boundingBox())!;
    const at = await page.evaluate((needle) => {
      const walker = document.createTreeWalker(document.querySelector(".cm-content")!, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const index = walker.currentNode.textContent?.indexOf(needle) ?? -1;
        if (index < 0) continue;
        const range = document.createRange();
        range.setStart(walker.currentNode, index + 2);
        range.setEnd(walker.currentNode, index + 3);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + 1, y: rect.top + rect.height / 2 };
      }
      return null;
    }, "example.com/site");
    expect(at).not.toBeNull();
    expect(box.width).toBeGreaterThan(0);

    await page.mouse.click(at!.x, at!.y);
    expect(await opened()).toEqual([]);
    const { head } = await selection(page);
    expect(Math.abs(head - (text.indexOf("example.com/site") + 2))).toBeLessThanOrEqual(1);

    await page.keyboard.down("Control");
    await page.mouse.click(at!.x, at!.y);
    await page.keyboard.up("Control");
    expect(await opened()).toEqual(["https://example.com/site"]);
  });

  test("a click on a link to a document that doesn't exist creates it", async ({ page, seedDoc, seedFolder }) => {
    const folder = await seedFolder("link create");
    const title = `E2E made by click ${Date.now()}`;
    const source = await seedDoc(
      "create source",
      `# Source\n\nSee [[${title}]] here.\n\n| A | B |\n| --- | --- |\n| [[${title}|in a table]] | x |\n`,
      { folderId: folder },
    );
    await openDoc(page, source);
    // The table draws the same link, greyed out, as a click target too.
    await expect(page.locator(".vault-cm-table-rendered [data-wiki-target]")).toHaveText("in a table");
    await page.locator(".cm-line .vault-cm-wiki-unresolved", { hasText: title }).click();
    await page.waitForURL((url) => /\/docs\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(source));
    await expect(page.getByLabel("Document title")).toHaveValue(title);
  });

  test("the preview card waits for Ctrl, in a line and in a table", async ({ page, seedDoc }) => {
    const { source } = await seedLinked(seedDoc, "ctrl preview");
    await openDoc(page, source);

    for (const selector of [".cm-line .vault-cm-preview-wiki-link", ".vault-cm-table-rendered [data-href]"]) {
      await page.locator(selector, { hasText: "Target page" }).first().hover();
      // Longer than any open delay (120/180 ms): resting on a link opens nothing.
      await page.waitForTimeout(300);
      await expect(page.locator(card)).toHaveCount(0);

      await page.keyboard.down("Control");
      await expect(page.locator(card)).toBeVisible();
      await page.keyboard.up("Control");
      // It stays while the pointer is on the link (close delay is 300 ms), and goes when it leaves.
      await page.waitForTimeout(400);
      await expect(page.locator(card)).toBeVisible();
      await page.mouse.move(5, 400);
      await expect(page.locator(card)).toHaveCount(0);
    }

    // Arriving with the key already held opens it too.
    await page.keyboard.down("Control");
    await page.locator(".cm-line .vault-cm-preview-wiki-link", { hasText: "Target page" }).first().hover();
    await expect(page.locator(card)).toBeVisible();
    await page.keyboard.up("Control");
  });

  // 2026-12-07: a web card starts small above the link; when its image loads it
  // no longer fits there and moves below, passing under the pointer. That read
  // as the pointer leaving the card, and the card closed.
  test("a web link's card stays when it grows and moves to the link's other side", async ({ page, seedDoc }) => {
    let releasePreview!: () => void;
    const previewReady = new Promise<void>((resolve) => {
      releasePreview = resolve;
    });
    await page.route("**/api/link-preview**", async (route) => {
      await previewReady;
      await route.fulfill({
        json: {
          preview: {
            url: "https://example.com/site",
            siteName: "example.com",
            title: "A page with a large picture",
            description: "Its card is much taller once the picture is in.",
            image: "https://example.com/e2e-preview.png",
            favicon: null,
          },
        },
      });
    });
    await page.route("https://example.com/e2e-preview.png", (route) =>
      route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
          "base64",
        ),
      }),
    );
    // The link near the top of the window: room above it for the small card only.
    const items = Array.from({ length: 50 }, (_, index) => `- item ${index}`).join("\n");
    await openDoc(page, await seedDoc("web card grows", `# Recipe\n\nSource: [a site](https://example.com/site)\n\n## Ingredients\n\n${items}\n`));
    const link = page.locator(".cm-line .vault-cm-preview-link", { hasText: "a site" });
    await link.evaluate((element) => {
      element.scrollIntoView({ block: "start" });
      for (let node = element.parentElement; node; node = node.parentElement) {
        if (node.scrollTop > 0) {
          node.scrollTop -= 150;
          break;
        }
      }
    });
    const box = await stableBox(link);
    expect(box.y).toBeGreaterThan(140);
    expect(box.y).toBeLessThan(340);

    // An anchor redraw during the 180 ms hold timer or right after open closes the card; retry cleanly.
    let cardTop = 0;
    await expect(async () => {
      const currentBox = await stableBox(link);
      await page.mouse.move(currentBox.x + currentBox.width / 2, currentBox.y + currentBox.height / 2);
      await expect.poll(() => link.evaluate((el) => el.matches(":hover")), { timeout: 2_000 }).toBe(true);
      await page.keyboard.down("Control");
      try {
        await expect(page.locator(card)).toBeVisible({ timeout: 2_000 });
        const cardBox = await page.locator(card).boundingBox({ timeout: 1_000 });
        if (!cardBox) throw new Error("Card closed before measuring");
        cardTop = cardBox.y;
      } catch (error) {
        await page.keyboard.up("Control");
        throw error;
      }
    }).toPass({ timeout: 15_000 });
    expect(cardTop).toBeLessThan(box.y);
    await page.keyboard.up("Control");
    releasePreview();

    await expect(page.locator(`${card} .vault-web-preview-image`)).toBeVisible();
    await expect.poll(async () => (await page.locator(card).boundingBox())?.y ?? 0).toBeGreaterThan(box.y);
    // A hand resting on the link is never quite still (outlasts the 300 ms close timer).
    for (let i = 0; i < 3; i += 1) {
      await page.waitForTimeout(150);
      await page.mouse.move(box.x + box.width / 2 + (i % 2), box.y + box.height / 2);
    }
    await expect(page.locator(card)).toBeVisible();

    // Into the card and back onto the link: still open. Away from both: closed.
    const cardBox = (await page.locator(card).boundingBox())!;
    await page.mouse.move(cardBox.x + 40, cardBox.y + 40, { steps: 5 });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
    await page.waitForTimeout(400);
    await expect(page.locator(card)).toBeVisible();
    await page.mouse.move(5, 400);
    await expect(page.locator(card)).toHaveCount(0);

    // And it opens again on the same link.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => link.evaluate((el) => el.matches(":hover"))).toBe(true);
    await page.keyboard.down("Control");
    await expect(page.locator(card)).toBeVisible();
    await page.keyboard.up("Control");
  });
});
