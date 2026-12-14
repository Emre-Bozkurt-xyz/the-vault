import type { Page } from "@playwright/test";

import { editorText, expect, lineWith, openDoc, setCaret, test } from "./support/fixtures";

/**
 * Lists in the editor (`components/markdown/live-lists.ts`): the task
 * shorthand and shortcut, Tab/Shift-Tab with children, Live-mode nesting with
 * wrapped lines aligned to the item's text, and images and code blocks that
 * stay inside a list item in Live and Read modes.
 */

const LONG = "This item is long enough to wrap onto a second line in the editor column, so its wrapped text can be measured against its first line, which is the point of the whole exercise here";

/** The left edges of each visual line of the text node holding `needle`. */
async function wrappedLineStarts(page: Page, needle: string) {
  return page.evaluate((needle) => {
    const lines = [...document.querySelectorAll(".cm-content .cm-line")];
    const line = lines.find((element) => element.textContent?.includes(needle));
    if (!line) return [];
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      const at = text.indexOf(needle);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, text.length);
      // The leftmost rect of each visual line.
      const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
      const tops = [...new Set(rects.map((rect) => Math.round(rect.top)))].sort((a, b) => a - b);
      return tops.map((top) => Math.min(...rects.filter((rect) => Math.round(rect.top) === top).map((rect) => rect.left)));
    }
    return [];
  }, needle);
}

test.describe("lists", () => {
  test("typing [] makes a task, and one undo gives back what was typed", async ({ page, seedDoc, setTasks }) => {
    await setTasks(false);
    await openDoc(page, await seedDoc("lists shorthand", "# Shorthand\n\nIntro.\n\n"));
    await setCaret(page, (await editorText(page)).length);
    await page.keyboard.type("[] milk");
    expect(await lineWith(page, "milk")).toBe("- [ ] milk");
    await expect(page.locator(".cm-line", { hasText: "milk" }).locator(".vault-cm-task-checkbox")).toHaveCount(1);

    // Enter continues the task; Backspace after its box steps back to a bullet.
    await page.keyboard.press("Enter");
    expect((await editorText(page)).endsWith("- [ ] milk\n- [ ] ")).toBe(true);
    await page.keyboard.press("Backspace");
    expect((await editorText(page)).endsWith("- [ ] milk\n- ")).toBe(true);
    await page.keyboard.type("[ ] eggs");
    expect(await lineWith(page, "eggs")).toBe("- [ ] eggs");

    // The conversion is its own undo step.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("1. [] ");
    expect((await editorText(page)).endsWith("1. [ ] ")).toBe(true);
    await page.keyboard.press("ControlOrMeta+z");
    expect((await editorText(page)).endsWith("1. [] ")).toBe(true);
  });

  test("a new task's caret stands where its text starts, and spaces move it on", async ({ openLive }) => {
    const page = await openLive("# Caret\n\nIntro.\n\n");
    await setCaret(page, (await editorText(page)).length);
    await page.keyboard.type("[] ");
    expect((await editorText(page)).endsWith("- [ ] ")).toBe(true);
    const places = () =>
      page.evaluate(() => {
        const box = document.querySelector(".cm-content .vault-cm-task-checkbox")!;
        const cursor = document.querySelector(".cm-cursor-primary")!;
        return {
          caret: cursor.getBoundingClientRect().left,
          // Where the text column starts: the box and its margin.
          text: box.getBoundingClientRect().right + Number.parseFloat(getComputedStyle(box).marginRight),
        };
      });
    // The drawn caret is centred on its position, so up to a pixel before it.
    await expect.poll(async () => Math.abs((await places()).caret - (await places()).text)).toBeLessThanOrEqual(1);
    const { caret } = await places();

    await page.keyboard.press("Space");
    expect((await editorText(page)).endsWith("- [ ]  ")).toBe(true);
    await expect.poll(async () => (await places()).caret - caret).toBeGreaterThan(2);
  });

  test("checkboxes in Read mode can't be clicked", async ({ page, seedDoc, storedMarkdown }) => {
    const doc = "# Read only\n\n- [ ] open task\n- [x] done task\n";
    const id = await seedDoc("lists read only", doc);
    await openDoc(page, id);
    await page.locator('button[title="Read mode"]').dispatchEvent("click");

    const boxes = page.locator(".vault-document-canvas input.vault-md-checkbox");
    await expect(boxes).toHaveCount(2);
    for (const box of await boxes.all()) {
      await expect(box).toBeDisabled();
      await expect(box).not.toHaveCSS("cursor", "pointer");
    }
    await boxes.first().click({ force: true });
    await expect(boxes.first()).not.toBeChecked();
    expect(await storedMarkdown(id)).toBe(doc);
  });

  test("the task shortcut makes a task and toggles it", async ({ page, seedDoc, setTasks }) => {
    await setTasks(false);
    await openDoc(page, await seedDoc("lists shortcut", "# Shortcut\n\nplain line\n\n- bullet\n"));
    const text = await editorText(page);
    await setCaret(page, text.indexOf("plain line") + 3);
    await page.keyboard.press("ControlOrMeta+Enter");
    expect(await lineWith(page, "plain line")).toBe("- [ ] plain line");
    await page.keyboard.press("ControlOrMeta+Enter");
    expect(await lineWith(page, "plain line")).toBe("- [x] plain line");
    await page.keyboard.press("ControlOrMeta+Enter");
    expect(await lineWith(page, "plain line")).toBe("- [ ] plain line");

    await setCaret(page, (await editorText(page)).indexOf("bullet"));
    await page.keyboard.press("ControlOrMeta+Enter");
    expect(await lineWith(page, "bullet")).toBe("- [ ] bullet");
  });

  test("Tab and Shift-Tab move an item with its children", async ({ openLive }) => {
    const page = await openLive("# Tab\n\n- a\n- b\n  - c\n- d\n");
    await setCaret(page, (await editorText(page)).indexOf("- b") + 3);
    await page.keyboard.press("Tab");
    expect(await editorText(page)).toContain("- a\n  - b\n    - c\n- d");
    await page.keyboard.press("Shift+Tab");
    expect(await editorText(page)).toContain("- a\n- b\n  - c\n- d");
    // Tab on the first item of a list changes nothing (and keeps focus).
    await setCaret(page, (await editorText(page)).indexOf("- a") + 3);
    await page.keyboard.press("Tab");
    expect(await editorText(page)).toContain("- a\n- b\n  - c\n- d");
    await expect(page.locator(".cm-content")).toBeFocused();
  });

  test("nested items sit a level apart, and wrapped lines align with the text", async ({ openLive }) => {
    const doc = [
      "# Nesting",
      "",
      `- top ${LONG} A1`,
      "  - level one",
      `  - [ ] two-space task ${LONG} B2`,
      `    1. ordered ${LONG} C3`,
      `       - deep bullet ${LONG} D4`,
      "",
      "- four",
      `    - [ ] four-space task ${LONG} E5`,
      "",
    ].join("\n");
    const page = await openLive(doc);

    const left = async (needle: string) => {
      const starts = await wrappedLineStarts(page, needle);
      expect(starts.length, `${needle} wraps`).toBeGreaterThan(1);
      for (const start of starts.slice(1)) expect(Math.abs(start - starts[0]), needle).toBeLessThanOrEqual(1);
      return starts[0];
    };

    const top = await left("top ");
    const task = await left("two-space task");
    const ordered = await left("ordered ");
    const deep = await left("deep bullet");
    // A level is the same width whatever the source indentation.
    expect(task - top).toBeGreaterThan(16);
    expect(Math.abs(ordered - task - (task - top))).toBeLessThanOrEqual(1);
    expect(Math.abs(deep - ordered - (task - top))).toBeLessThanOrEqual(1);
    expect(Math.abs((await left("four-space task")) - task)).toBeLessThanOrEqual(1);

    // The item's own element draws the marker, as in Read mode.
    const marker = (needle: string) =>
      page.locator(".cm-line", { hasText: needle }).evaluate((line) => getComputedStyle(line.closest(".vault-md-li")!).listStyleType);
    expect(await marker("top ")).toBe("disc");
    expect(await marker("level one")).toBe("circle");
    expect(await marker("two-space task")).toBe("none");
    expect(await marker("ordered ")).toBe("decimal");
  });

  test("an image and a code block indented under an item stay in the list", async ({ page, seedDoc }) => {
    const doc = [
      "# Blocks",
      "",
      "- item text",
      "",
      "  ![a picture](/globe.svg)",
      "",
      "  ```js",
      "  const a = 1;",
      "  ```",
      "- next item",
      "",
    ].join("\n");
    await openDoc(page, await seedDoc("lists blocks", doc));
    // A small picture, so the code block below it is inside the drawn viewport.
    await page.addStyleTag({ content: ".vault-md-img { max-height: 120px !important; width: auto !important; }" });

    const textLeft = await page.locator(".cm-line", { hasText: "item text" }).evaluate((line) => {
      const range = document.createRange();
      const node = [...line.childNodes].find((child) => child.textContent?.includes("item text"))!;
      range.selectNodeContents(node);
      return range.getBoundingClientRect().left;
    });
    const image = page.locator(".vault-md-li > .vault-cm-image-block");
    await expect(image).toHaveCount(1);
    const imageLeft = await image.evaluate((block) => block.getBoundingClientRect().left);
    expect(Math.abs(imageLeft - textLeft)).toBeLessThanOrEqual(1);
    const codeLeft = await page.locator(".cm-line.vault-cm-list-code").first().evaluate((line) => line.getBoundingClientRect().left);
    expect(Math.abs(codeLeft - textLeft)).toBeLessThanOrEqual(1);

    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    const item = page.locator(".vault-md-li", { hasText: "item text" });
    await expect(item.locator("img")).toHaveCount(1);
    await expect(item.locator("pre")).toHaveCount(1);
    await expect(page.locator(".vault-md-ul")).toHaveCount(1);
  });

  test("a code fence inserted in a list item continues the item", async ({ openLive }) => {
    const page = await openLive("# Insert\n\n- first\n- second\n");
    await setCaret(page, (await editorText(page)).indexOf("first") + "first".length);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+Alt+c");
    await page.keyboard.press("Escape");
    expect(await editorText(page)).toContain("- first\n  ```\n  \n  ```\n- second");
  });

  test("a list looks the same in Live and Read", async ({ page, seedDoc }) => {
    const doc = [
      "# Parity", "", "Intro.", "",
      "- bullet one", "- bullet two", "  - nested bullet", "",
      "7. seven", "7. eight", "",
      "- [ ] task one", "  - [x] nested task", "- [ ] task two", "", "Outro one.", "", "Outro two.", "",
      "> Quote one", ">", "> Quote two", "", "Last.", "",
    ].join("\n");
    await openDoc(page, await seedDoc("lists parity", doc));

    const needles = ["bullet one", "bullet two", "nested bullet", "seven", "eight", "task one", "nested task", "task two", "Outro one", "Outro two", "Quote one", "Quote two", "Last."];
    /** Where each text starts, relative to the introduction. */
    const places = (root: string) =>
      page.evaluate(({ root, needles }) => {
        const container = document.querySelector(root)!;
        const at = (needle: string) => {
          const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const index = node.textContent!.indexOf(needle);
            if (index < 0) continue;
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + needle.length);
            const { left, top } = range.getBoundingClientRect();
            return { left, top };
          }
          throw new Error(`No ${needle}`);
        };
        const origin = at("Intro.");
        return needles.map((needle) => [needle, Math.round(at(needle).left - origin.left), Math.round(at(needle).top - origin.top)] as const);
      }, { root, needles });

    await expect(page.locator(".cm-content .vault-md-ol .vault-md-li").nth(1)).toHaveCSS("counter-set", "list-item 8");
    const live = await places(".cm-content");
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(page.locator(".vault-document-canvas .vault-md-ol")).toBeVisible();
    const read = await places(".vault-document-canvas .vault-markdown");
    live.forEach(([needle, left, top], index) => {
      expect(Math.abs(left - read[index][1]), `${needle} left`).toBeLessThanOrEqual(1);
      expect(Math.abs(top - read[index][2]), `${needle} top`).toBeLessThanOrEqual(2);
    });
  });

  test("a new item shows its bullet at once, and its source only with the caret in it", async ({ openLive }) => {
    const page = await openLive("# Marker\n\nIntro.\n\n- first");
    await setCaret(page, (await editorText(page)).length);
    await page.keyboard.press("Enter");
    const items = page.locator(".cm-content .vault-md-li");
    await expect(items).toHaveCount(2);
    await expect(items.nth(1)).toHaveCSS("list-style-type", "disc");
    await expect(items.nth(1).locator(".vault-cm-list-source")).toHaveCount(0);
    await page.keyboard.type("second");
    expect((await editorText(page)).endsWith("- first\n- second")).toBe(true);

    await setCaret(page, (await editorText(page)).indexOf("- second"));
    await expect(items.nth(1).locator(".vault-cm-list-source")).toHaveText("- ");
    await expect(items.nth(1)).toHaveCSS("list-style-type", "none");
  });
});
