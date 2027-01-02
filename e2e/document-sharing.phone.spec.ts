import { expect, sql, test } from "./support/fixtures";

/** The document Share dialog on a phone. */
test("the document Share dialog fits a phone", async ({ page, collaborator, seedDoc }) => {
  const id = await seedDoc("Phone share", "# Shared\n");
  await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaborator.id}, 'editor')`;
  await page.goto(`/docs/${id}`);
  // What the command palette sends; the panel holding the dialog opens with it.
  const dialog = page.getByRole("dialog", { name: "Share document" });
  await expect(async () => {
    await page.getByRole("button", { name: "Search", exact: true }).click({ timeout: 2_000 });
    await page.getByPlaceholder(/type \/ for commands/).fill("/share", { timeout: 2_000 });
    await page.getByRole("button", { name: /Share document/ }).click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 5_000 });
  }).toPass();
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  // A long email shortens instead of pushing the role off the edge.
  const list = dialog.getByRole("list", { name: "People with access" });
  expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await expect(list.getByRole("button", { name: /: Can edit$/ })).toBeInViewport({ ratio: 1 });
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/phone-doc-share.png` });
});
