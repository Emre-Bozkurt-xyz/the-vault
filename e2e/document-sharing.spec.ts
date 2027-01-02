import type { Page } from "@playwright/test";

import { expect, sql, test } from "./support/fixtures";

/**
 * Sharing documents and their folders from the app's own dialogs, built from
 * the same rows as the media one (`components/share/`): people with a role
 * menu, and the document's single link.
 */

async function shot(page: Page, name: string) {
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function openShare(page: Page, id: string) {
  await page.goto(`/docs/${id}`, { waitUntil: "domcontentloaded" });
  const dialog = page.getByRole("dialog", { name: "Share document" });
  // The palette's command also opens the context panel when it is closed.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await page.getByPlaceholder(/type \/ for commands/).fill("/share", { timeout: 2_000 });
    await page.getByRole("button", { name: /Share document/ }).click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 5_000 });
  }).toPass();
  return dialog;
}

test("people are invited, given another role and removed", async ({ page, collaborator, collaboratorPage, seedDoc, seedFolder }) => {
  const folderId = await seedFolder("Share folder");
  await sql`insert into folder_permissions (folder_id, user_id, role) values (${folderId}, ${collaborator.id}, 'viewer')`;
  const id = await seedDoc("Share people", "# Shared\n", { folderId });
  const roleNow = async () => {
    const [row] = await sql<{ role: string }[]>`
      select role from document_permissions where document_id = ${id} and user_id = ${collaborator.id}`;
    return row?.role ?? null;
  };
  const dialog = await openShare(page, id);
  const people = dialog.getByRole("list", { name: "People with access" }).getByRole("listitem");
  // Access through the folder shows, and can't be changed from here.
  await expect(people).toHaveCount(1);
  await expect(people.first()).toContainText("Through folder “E2E Share folder”");
  await expect(people.getByRole("button")).toHaveCount(0);

  const field = dialog.getByPlaceholder("Add people by name or email");
  await field.fill("nobody-has-this-name");
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("No Vault user with that name or email.");
  await expect(field).toHaveValue("nobody-has-this-name");

  await field.fill(collaborator.email);
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(people).toHaveCount(2);
  await expect(field).toHaveValue("");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(await roleNow()).toBe("viewer");
  expect(await people.evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.parentElement!.clientWidth))).toBe(true);
  await shot(page, "doc-share-people");

  await people.getByRole("button", { name: /: Can view$/ }).click();
  await shot(page, "doc-share-role");
  await page.getByRole("menuitemradio", { name: "Can edit" }).click();
  await expect(people.getByRole("button", { name: /: Can edit$/ })).toBeVisible();
  expect(await roleNow()).toBe("editor");

  await sql`delete from folder_permissions where folder_id = ${folderId}`;
  expect((await collaboratorPage.request.get(`/docs/${id}`)).status()).toBe(200);
  await people.getByRole("button", { name: /: Can edit$/ }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(people.getByRole("button")).toHaveCount(0);
  expect(await roleNow()).toBeNull();
  await expect(dialog).toBeVisible();
});

test("the link is made, limited to members, and turned off", async ({ page, browser, baseURL, seedDoc }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await seedDoc("Share link", "# Shared\n\nA line only readers see.\n");
  const dialog = await openShare(page, id);
  const row = dialog.getByRole("group", { name: "Share link" });
  await shot(page, "doc-share-empty");
  await row.getByRole("button", { name: "Create share link" }).click();
  await row.getByRole("button", { name: "Copy share link" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("/share/");

  // A context with no session: someone without an account.
  const stranger = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const canRead = async () => (await (await stranger.request.get(link)).text()).includes("A line only readers see.");
    expect(await canRead()).toBe(true);

    await row.getByRole("button", { name: "Share link settings" }).click();
    await shot(page, "doc-share-link-menu");
    await page.getByRole("menuitemradio", { name: "Only signed-in people can view" }).click();
    await expect(row).toContainText("Only signed-in people can view.");
    expect(await canRead()).toBe(false);

    // An edit link can be read by anyone, and the row says so.
    await row.getByRole("button", { name: "Share link settings" }).click();
    await page.getByRole("menuitemradio", { name: "Signed-in people can edit" }).click();
    await expect(row).toContainText("Signed-in people can edit, anyone can view.");
    expect(await canRead()).toBe(true);

    await row.getByRole("button", { name: "Share link settings" }).click();
    await page.getByRole("menuitem", { name: "Turn off" }).click();
    await expect(row.getByRole("button", { name: "Create share link" })).toBeVisible();
    expect(await canRead()).toBe(false);
  } finally {
    await stranger.close();
  }
});

test("a document folder is shared from its settings", async ({ page, baseURL, collaborator, seedFolder }) => {
  const folderId = await seedFolder("Share whole folder");
  await page.context().addCookies([
    {
      name: "vault.workspace.layout.v1",
      value: encodeURIComponent(JSON.stringify({ panelMode: "files", leftCollapsed: false })),
      url: baseURL ?? "http://localhost:3000",
    },
  ]);
  await page.goto("/dashboard");
  await page.getByText("E2E Share whole folder").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Share folder…" }).click();
  const dialog = page.getByRole("dialog", { name: "Folder settings" });
  await dialog.getByPlaceholder("Add people by name or email").fill(collaborator.email);
  await dialog.getByRole("button", { name: "Role: Can view" }).click();
  await page.getByRole("menuitemradio", { name: "Can edit" }).click();
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  const people = dialog.getByRole("list", { name: "People with access" }).getByRole("listitem");
  await expect(people).toHaveCount(1);
  await shot(page, "doc-folder-share");
  const roles = await sql<{ role: string }[]>`select role from folder_permissions where folder_id = ${folderId}`;
  expect(roles.map(({ role }) => role)).toEqual(["editor"]);

  await people.getByRole("button", { name: /: Can edit$/ }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(people).toHaveCount(0);
});
