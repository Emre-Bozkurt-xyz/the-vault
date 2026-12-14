import { expect, openDoc, test } from "./support/fixtures";

/**
 * Following links on a phone (2026-12-07): a tap on a rendered link in Live
 * mode opens it, in a line of text and inside a rendered table. Touch has no
 * hover and no Ctrl, so there is no preview card to check here.
 */
test.describe("links in Live mode on a phone", () => {
  async function seedLinked(seedDoc: (title: string, markdown: string) => Promise<string>, name: string) {
    const target = await seedDoc(`${name} target`, "# Target\n\nThe linked page.\n");
    const link = `[[doc:${target}|Target page]]`;
    const source = await seedDoc(
      `${name} source`,
      `# Source\n\nInline ${link} here.\n\n| Name | Where |\n| --- | --- |\n| ${link} | x |\n\nLast line.\n`,
    );
    return { target, source };
  }

  test("a tap on a link in a line opens the document", async ({ page, seedDoc }) => {
    const { target, source } = await seedLinked(seedDoc, "tap inline");
    await openDoc(page, source);
    const link = page.locator(".cm-line .vault-cm-preview-wiki-link", { hasText: "Target page" }).first();
    // A tap right as the initial layout or wiki-link map settles can miss; retry cleanly.
    await expect(async () => {
      if (!page.url().includes(`/docs/${target}`)) await link.tap({ timeout: 2_000 });
      await expect(page).toHaveURL(new RegExp(`/docs/${target}`), { timeout: 3_000 });
    }).toPass({ timeout: 15_000 });
  });

  test("a tap on a link in a table opens the document; a tap beside it selects the table", async ({ page, seedDoc }) => {
    const { target, source } = await seedLinked(seedDoc, "tap table");
    await openDoc(page, source);
    await page.locator(".vault-cm-table-rendered td", { hasText: "x" }).tap({ force: true });
    await expect(page.locator(".vault-cm-live-object-selected")).toHaveCount(1);
    expect(page.url()).toContain(`/docs/${source}`);
    await page.locator(".vault-cm-table-rendered [data-href]", { hasText: "Target page" }).tap();
    await page.waitForURL(`**/docs/${target}`);
  });
});
