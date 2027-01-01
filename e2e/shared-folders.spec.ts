import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";
import sharp from "sharp";

import { expect, sql, test as base, type E2EUser } from "./support/fixtures";
import { deleteKeys, listKeys } from "./support/storage";

/**
 * Media folders shared with people (docs/39), with two signed-in browsers:
 * the owner invites, the other person joins, adds and organizes, and a viewer
 * only looks. Files go through the app into the LOCAL bucket; each test
 * removes its folder tree afterwards. Screenshots go to E2E_SCREENSHOT_DIR.
 */

type Trip = { id: string; name: string; day: string };

const test = base.extend<{ trip: Trip }>({
  trip: async ({ owner }, provide) => {
    const name = `E2E Trip ${randomUUID().slice(0, 8)}`;
    const [folder] = await sql<{ id: string }[]>`
      insert into asset_folders (owner_id, name) values (${owner.id}, ${name}) returning id`;
    const [day] = await sql<{ id: string }[]>`
      insert into asset_folders (owner_id, parent_id, name) values (${owner.id}, ${folder.id}, 'Day 1') returning id`;
    await provide({ id: folder.id, name, day: day.id });

    const files = await sql<{ id: string; storage_key: string }[]>`
      select id, storage_key from assets where owner_id = ${owner.id}`;
    for (const file of files) {
      await deleteKeys([file.storage_key, ...(await listKeys(`users/${owner.id}/renditions/${file.id}/`))]);
    }
    await sql`delete from assets where owner_id = ${owner.id}`;
    await sql`delete from asset_folders where owner_id = ${owner.id}`;
  },
});

const photo = async (name: string, color: string) => ({
  name,
  mimeType: "image/png",
  buffer: await sharp({ create: { width: 320, height: 240, channels: 3, background: color } }).png().toBuffer(),
});

async function upload(page: Page, folderId: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  const response = await page.request.post("/api/assets", { multipart: { file, folderId } });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { asset: { id: string } }).asset.id;
}

async function share(trip: Trip, user: E2EUser, role: "viewer" | "editor") {
  await sql`insert into asset_folder_permissions (folder_id, user_id, role) values (${trip.id}, ${user.id}, ${role})`;
}

const folderItem = (page: Page, name: string) =>
  page.locator("[data-folder-tile]").filter({ hasText: name }).getByRole("button", { name: `Folder ${name}` });
const fileItem = (page: Page, id: string) => page.locator(`[data-asset-id="${id}"]`);

async function shot(page: Page, name: string) {
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

test("an invitation link lets someone join, add photos and organize them", async ({
  page,
  owner,
  collaboratorPage: guest,
  trip,
}) => {
  test.setTimeout(120_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/assets");
  await folderItem(page, trip.name).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Share…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create invite link" }).click();
  await dialog.getByRole("button", { name: "Copy invite link" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("/join/");
  await shot(page, "share-dialog");

  await guest.goto(new URL(link).pathname);
  await expect(guest.getByRole("heading", { name: trip.name })).toBeVisible();
  await expect(guest.getByText(`${owner.name} invited you`)).toBeVisible();
  await shot(guest, "join-page");
  await guest.getByRole("button", { name: "Join folder" }).click();
  await expect(guest).toHaveURL(new RegExp(`/assets\\?folder=${trip.id}`));
  await expect(guest.getByText(`Shared by ${owner.name}`).first()).toBeVisible();

  // Adds a photo through the page's own picker, and it belongs to the owner.
  await guest
    .locator('main input[type="file"]')
    .first()
    .setInputFiles(await photo("beach.png", "#3aa0d8"));
  await expect(guest.locator("[data-asset-card]")).toHaveCount(1);
  const [saved] = await sql<{ id: string; owner_id: string; uploader_id: string }[]>`
    select id, owner_id, uploader_id from assets where folder_id = ${trip.id}`;
  expect(saved.owner_id).toBe(owner.id);
  expect(saved.uploader_id).not.toBe(owner.id);
  await shot(guest, "guest-folder");

  // Moves it into a subfolder; the destinations are this folder's alone.
  await fileItem(guest, saved.id).click({ button: "right" });
  await expect(guest.getByRole("menuitem", { name: "Share…" })).toHaveCount(0);
  await guest.getByRole("menuitem", { name: "Move to…" }).click();
  const move = guest.getByRole("dialog");
  await expect(move.getByText("All files")).toHaveCount(0);
  await shot(guest, "guest-move");
  await move.getByText("Day 1").click();
  await move.getByRole("button", { name: "Move here" }).click();
  await expect(fileItem(guest, saved.id)).toHaveCount(0);
  await folderItem(guest, "Day 1").dblclick();
  await expect(fileItem(guest, saved.id)).toBeVisible();

  // The owner sees it arrive, and who added it; the guest's bin needs a yes.
  await page.goto(`/assets?folder=${trip.day}`);
  await expect(fileItem(page, saved.id)).toBeVisible();
  await fileItem(guest, saved.id).click({ button: "right" });
  await guest.getByRole("menuitem", { name: "Move to Bin" }).click();
  await shot(guest, "guest-bin");
  await guest.getByRole("dialog").getByRole("button", { name: "Move to Bin" }).click();
  await expect(fileItem(guest, saved.id)).toHaveCount(0);
  await expect(guest.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(fileItem(page, saved.id)).toHaveCount(0);
  await page.goto("/assets?view=bin");
  await expect(page.getByText("beach.png")).toBeVisible();
});

test("the owner invites by name, changes the role and removes the person", async ({
  page,
  collaborator,
  collaboratorPage: guest,
  trip,
}) => {
  test.setTimeout(120_000);
  const photoId = await upload(page, trip.id, await photo("hill.png", "#4a8a3a"));
  await page.goto(`/assets?folder=${trip.id}`);
  await page.getByRole("button", { name: `Actions for folder ${trip.name}` }).click();
  await page.getByRole("menuitem", { name: "Share…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Invite", exact: true })).toHaveCount(0);
  await dialog.getByPlaceholder("Add people by name or email").fill(collaborator.email);
  await dialog.getByRole("button", { name: "Role: Can edit" }).click();
  await page.getByRole("menuitemradio", { name: "Can view" }).click();
  await shot(page, "share-invite");
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  const people = dialog.getByRole("list", { name: "People with access" });
  await expect(people.getByRole("listitem")).toHaveCount(1);
  await shot(page, "share-people");

  // The guest finds it in the sidebar and under Shared, and can only look.
  await guest.goto("/assets?view=shared");
  await expect(guest.getByRole("link", { name: trip.name })).toBeVisible();
  await shot(guest, "guest-shared");
  await folderItem(guest, trip.name).dblclick();
  await expect(guest.getByText("(view only)").first()).toBeVisible();
  await expect(guest.getByRole("button", { name: /^New/ })).toHaveCount(0);
  await fileItem(guest, photoId).click({ button: "right" });
  await expect(guest.getByRole("menuitem", { name: "Download" })).toBeVisible();
  await expect(guest.getByRole("menuitem", { name: /Rename|Move to|Share|Copy embed/ })).toHaveCount(0);
  await shot(guest, "viewer-menu");
  await guest.keyboard.press("Escape");

  // A new role and a removal reach the open page without a reload.
  await people.getByRole("button", { name: /: Can view$/ }).click();
  await shot(page, "share-role-menu");
  await page.getByRole("menuitemradio", { name: "Can edit" }).click();
  await expect(guest.getByText("(view only)")).toHaveCount(0);
  await expect(guest.getByRole("button", { name: /^New/ }).first()).toBeVisible();
  await people.getByRole("button", { name: /: Can edit$/ }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(people).toHaveCount(0);
  await expect(guest.getByRole("heading", { name: "This folder isn't here" })).toBeVisible();
  expect((await guest.request.get(`/api/assets/${photoId}/content`)).status()).toBe(404);
});

test("a view link is made, limited, and turned off from its row", async ({ page, trip }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/assets?folder=${trip.id}`);
  await page.getByRole("button", { name: `Actions for folder ${trip.name}` }).click();
  await page.getByRole("menuitem", { name: "Share…" }).click();
  const row = page.getByRole("dialog").getByRole("group", { name: "View link" });
  const settings = row.getByRole("button", { name: "View link settings" });
  await row.getByRole("button", { name: "Create view link" }).click();
  await row.getByRole("button", { name: "Copy view link" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect((await page.request.get(link)).status()).toBe(200);

  await settings.click();
  await shot(page, "share-view-menu");
  await page.getByRole("menuitemcheckbox", { name: "Allow downloads" }).click();
  await expect(row).toContainText("No downloads.");
  await settings.click();
  await page.getByRole("menuitemradio", { name: "In 7 days" }).click();
  await expect(row).toContainText(/Expires .+ No downloads\./);
  await shot(page, "share-links-on");

  await settings.click();
  await page.getByRole("menuitem", { name: "Turn off" }).click();
  await expect(row.getByRole("button", { name: "Create view link" })).toBeVisible();
  expect((await page.request.get(link)).status()).toBe(404);
});

test("a member can leave, and their own library never mixes with the folder", async ({
  collaborator,
  collaboratorPage: guest,
  page,
  trip,
}) => {
  await upload(page, trip.id, await photo("lake.png", "#2255aa"));
  await share(trip, collaborator, "editor");
  await guest.goto("/assets");
  await expect(guest.getByText("Folders shared with you are under Shared", { exact: false })).toBeVisible();
  await expect(folderItem(guest, trip.name)).toHaveCount(0);

  await guest.goto(`/assets?folder=${trip.id}`);
  await guest.getByRole("button", { name: `Actions for folder ${trip.name}` }).click();
  await expect(guest.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);
  await guest.getByRole("menuitem", { name: "Leave folder…" }).click();
  await guest.getByRole("dialog").getByRole("button", { name: "Leave folder" }).click();
  await expect(guest).toHaveURL(/view=shared/);
  await expect(folderItem(guest, trip.name)).toHaveCount(0);
});

test("an iPhone photo is shown as a picture and downloads as it was", async ({ page, trip }) => {
  const buffer = await readFile("test/fixtures/tiled.heic");
  const id = await upload(page, trip.id, { name: "IMG_0001.HEIC", mimeType: "image/heic", buffer });
  const shown = await page.request.get(`/api/assets/${id}/content`);
  expect(shown.headers()["content-type"]).toBe("image/webp");
  const saved = await page.request.get(`/api/assets/${id}/content?download=1`);
  expect(saved.headers()["content-type"]).toBe("image/heic");
  expect((await saved.body()).equals(buffer)).toBe(true);

  await page.goto(`/assets?folder=${trip.id}`);
  const picture = fileItem(page, id).locator("img").first();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});
