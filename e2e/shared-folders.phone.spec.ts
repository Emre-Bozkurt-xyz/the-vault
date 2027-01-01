import { randomUUID } from "node:crypto";

import { expect, sql, test } from "./support/fixtures";

/** The shared-folder Share dialog and folder page on a phone (docs/39). */
test("the Share dialog and a shared folder fit a phone", async ({ page, owner, collaborator, collaboratorPage }) => {
  const name = `E2E Phone trip ${randomUUID().slice(0, 8)}`;
  const [folder] = await sql<{ id: string }[]>`
    insert into asset_folders (owner_id, name) values (${owner.id}, ${name}) returning id`;
  await sql`
    insert into asset_folder_permissions (folder_id, user_id, role) values (${folder.id}, ${collaborator.id}, 'editor')`;
  const dir = process.env.E2E_SCREENSHOT_DIR;
  try {
    await page.goto(`/assets?folder=${folder.id}`);
    await page.getByRole("button", { name: `Actions for folder ${name}` }).click();
    await page.getByRole("menuitem", { name: "Share…" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Create invitation link" }).click();
    await expect(dialog.getByRole("textbox", { name: "Invitation link" })).toBeVisible();
    expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    if (dir) await page.screenshot({ path: `${dir}/phone-share.png` });

    await collaboratorPage.goto(`/assets?folder=${folder.id}`);
    await expect(collaboratorPage.getByText(`Shared by ${owner.name}`).first()).toBeVisible();
    expect(
      await collaboratorPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    if (dir) await collaboratorPage.screenshot({ path: `${dir}/phone-folder.png` });
  } finally {
    await sql`delete from asset_folders where id = ${folder.id}`;
  }
});
