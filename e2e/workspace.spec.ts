import { editorText, expect, openDoc, selection, setCaret, test } from "./support/fixtures";

/** Workspace-level behaviour fixed on 2026-11-30: tab memory and early typing. */
const long = (name: string) =>
  `# ${name}\n\n${Array.from({ length: 120 }, (_, i) => `${name} paragraph ${i + 1}.`).join("\n\n")}\n`;

test("coming back to a tab restores its scroll position and caret", async ({ page, seedDoc }) => {
  const alpha = await seedDoc("tab memory Alpha", long("Alpha"));
  const bravo = await seedDoc("tab memory Bravo", long("Bravo"));
  await openDoc(page, bravo);
  await openDoc(page, alpha);

  await page.locator("main").evaluate((main) => (main.scrollTop = 2400));
  await page.locator(".cm-line", { hasText: "Alpha paragraph 50." }).first().click();
  const caret = await selection(page);
  const leftAt = await page.locator("main").evaluate((main) => Math.round(main.scrollTop));

  await page.locator("[data-tab-strip] a", { hasText: "tab memory Bravo" }).first().click();
  await page.waitForURL(`**/docs/${bravo}`);
  await page.locator("[data-tab-strip] a", { hasText: "tab memory Alpha" }).first().click();
  await page.waitForURL(`**/docs/${alpha}`);
  await page.waitForSelector(".cm-content");

  await expect.poll(() => page.locator("main").evaluate((main) => Math.round(main.scrollTop))).toBe(leftAt);
  expect((await selection(page)).head).toBe(caret.head);
});

test("a link in Read mode opens the other document without reloading the page", async ({ page, seedDoc }) => {
  const target = await seedDoc("read link target", "# Target\n\nTarget body.\n");
  const source = await seedDoc("read link source", "# Source\n\nGo to [[E2E read link target]].\n");
  await openDoc(page, source);
  await page.locator('main button[title="Read mode"]').evaluate((button: HTMLButtonElement) => button.click());
  const link = page.locator(`main a[href="/docs/${target}"]`).first();
  await expect(link).toBeVisible();
  // Survives a client-side navigation, not a full page load.
  await page.evaluate(() => ((window as unknown as { __stay: boolean }).__stay = true));
  await link.evaluate((anchor: HTMLAnchorElement) => anchor.click());
  await page.waitForURL(`**/docs/${target}`);
  await expect(page.locator("main .cm-content")).toContainText("Target body.");
  expect(await page.evaluate(() => (window as unknown as { __stay?: boolean }).__stay)).toBe(true);
});

test("text typed the moment a document opens survives the collaboration swap", async ({ page, seedDoc, storedMarkdown }) => {
  const id = await seedDoc("early typing", "# Early\n\nStart.\n");
  await page.goto(`/docs/${id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".cm-content");
  const text = await editorText(page);
  await setCaret(page, text.indexOf("Start.") + 6);
  await page.keyboard.type(" typed-early", { delay: 10 });
  await expect.poll(() => editorText(page), { timeout: 20_000 }).toContain("typed-early");
  await expect.poll(() => storedMarkdown(id), { timeout: 20_000 }).toContain("typed-early");
});
