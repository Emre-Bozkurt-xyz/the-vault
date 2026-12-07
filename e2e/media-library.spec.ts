import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Page } from "@playwright/test";
import sharp from "sharp";

import { expect, test } from "./support/fixtures";
import { deleteKeys, listKeys, localBucket, objectSize, sql } from "./support/storage";

/**
 * The media library (`/assets`) end to end, against the running dev stack and
 * the LOCAL bucket (SeaweedFS): upload, Details, folders, the Bin, and a
 * multipart upload. Everything is named "E2E media ..." and removed afterwards
 * (rows, folders and bucket objects), also when a test fails.
 */

const PREFIX = "E2E media ";
const MULTIPART_BYTES = 32 * 1024 * 1024 + 1024 * 1024;

type Row = {
  id: string;
  owner_id: string;
  storage_key: string;
  status: string;
  display_name: string;
  size_bytes: number;
  folder_id: string | null;
  rendition_status: string;
};

async function rowByFilename(filename: string) {
  const [row] = await sql<Row[]>`
    select id, owner_id, storage_key, status, display_name, size_bytes::float8 as size_bytes, folder_id, rendition_status
    from assets where original_filename = ${filename} order by created_at desc limit 1`;
  return row;
}

async function statusOf(id: string) {
  return (await sql<{ s: string }[]>`select status as s from assets where id = ${id}`)[0]?.s ?? "gone";
}

function renditionKeys(row: Row) {
  return listKeys(`users/${row.owner_id}/renditions/${row.id}/`);
}

function item(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

// The workspace sidebar has an upload input of its own (first in the DOM);
// the page's is the last.
const fileInput = 'input[type="file"]:not([webkitdirectory])';
const pageFileInput = (page: Page) => page.locator(fileInput).last();

test.describe("media library", () => {
  test.skip(!localBucket, "Needs a localhost bucket in .env.local (never production).");

  test.afterAll(async ({ browser }) => {
    const context = await browser.newContext({
      storageState: "e2e/.auth/owner.json",
      baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    });
    const rows = await sql<Row[]>`
      select id, owner_id, storage_key, status, display_name, size_bytes, folder_id, rendition_status
      from assets where original_filename like ${`${PREFIX}%`} or display_name like ${`${PREFIX}%`}`;
    for (const row of rows) {
      // Through the app first (frees quota), then whatever is left.
      if (row.status !== "deleted") {
        await context.request.delete(`/api/assets/${row.id}`).catch(() => undefined);
        await context.request.delete(`/api/assets/${row.id}?permanent=1`).catch(() => undefined);
      }
      await deleteKeys([...(await listKeys(row.storage_key)), ...(await renditionKeys(row))]);
      await sql`delete from assets where id = ${row.id}`;
    }
    await sql`delete from asset_folders where name like ${`${PREFIX}%`}`;
    await sql`delete from tags where slug like ${"e2etag%"}`;
    await context.close();
    await sql.end();
  });

  test.describe("one file's life", () => {
    test.describe.configure({ mode: "serial" });

    const tag = randomUUID().slice(0, 8);
    const filename = `${PREFIX}${tag}.png`;
    const folderName = `${PREFIX}folder ${tag}`;
    const renamed = `${PREFIX}renamed ${tag}`;
    const tagName = `e2etag${tag}`;
    let row: Row;

    async function open(page: Page, query = "") {
      await page.goto(`/assets${query}`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    }

    // Select the file and open Details. Retried as a whole: the server-rendered
    // tiles can be clicked before hydration (the click is lost), and the page
    // restores a remembered "Details open" just after hydration.
    async function selectAndShowDetails(page: Page, id: string, name: string) {
      await expect(async () => {
        const card = page.locator(`[data-asset-id="${id}"]`).first();
        if ((await item(page, name).getAttribute("aria-pressed", { timeout: 2000 })) !== "true") {
          await card.getByRole("checkbox", { name: `Select ${name}` }).click({ force: true, timeout: 2000 });
        }
        const toggle = page.getByRole("button", { name: "Details (I)" });
        if ((await toggle.getAttribute("aria-pressed", { timeout: 2000 })) !== "true") await toggle.click({ timeout: 2000 });
        await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(name, { timeout: 2000 });
      }).toPass({ timeout: 30_000 });
    }

    test("uploads a picture and shows its thumbnail", async ({ page }) => {
      const buffer = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#3377bb" } }).png().toBuffer();
      await open(page);
      await pageFileInput(page).setInputFiles({ name: filename, mimeType: "image/png", buffer });

      await expect(item(page, filename)).toBeVisible({ timeout: 60_000 });
      await expect.poll(async () => (await rowByFilename(filename))?.status, { timeout: 60_000 }).toBe("ready");
      await expect.poll(async () => (await rowByFilename(filename))?.rendition_status, { timeout: 60_000 }).toBe("ready");
      row = await rowByFilename(filename);
      expect(row.size_bytes).toBe(buffer.byteLength);
      expect(await objectSize(row.storage_key)).toBe(buffer.byteLength);
      expect((await renditionKeys(row)).length).toBeGreaterThan(0);

      const thumb = page.locator(`[data-asset-id="${row.id}"] img`).first();
      await expect(thumb).toBeVisible({ timeout: 60_000 });
      await expect
        .poll(() => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 60_000 })
        .toBeGreaterThan(0);
    });

    test("renames and tags it in the Details panel; both persist", async ({ page }) => {
      await open(page);
      await selectAndShowDetails(page, row.id, row.display_name);

      const name = page.getByRole("textbox", { name: "Name", exact: true });
      await name.fill(renamed);
      await name.press("Enter");
      await expect
        .poll(async () => (await sql<{ n: string }[]>`select display_name as n from assets where id = ${row.id}`)[0].n)
        .toBe(renamed);

      const tags = page.getByRole("region", { name: "Tags" });
      await tags.getByPlaceholder("Add tags…").fill(tagName);
      await tags.getByPlaceholder("Add tags…").press("Enter");
      await expect(tags.getByRole("button", { name: `Remove tag ${tagName}` })).toBeVisible();
      // It saves as you go: wait for the write before reloading.
      await expect
        .poll(async () => (await sql<{ n: number }[]>`
          select count(*)::int as n from asset_tags at join tags t on t.id = at.tag_id
          where at.asset_id = ${row.id} and t.slug = ${tagName}`)[0].n)
        .toBe(1);

      await page.reload({ waitUntil: "domcontentloaded" });
      await selectAndShowDetails(page, row.id, renamed);
      await expect(page.getByRole("region", { name: "Tags" }).getByRole("button", { name: `Remove tag ${tagName}` })).toBeVisible();
    });

    test("creates a folder and moves the file into it", async ({ page }) => {
      await open(page);
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New folder" }).click();
      const create = page.getByRole("dialog");
      await create.getByRole("textbox", { name: "Folder name" }).fill(folderName);
      await create.getByRole("button", { name: "Create" }).click();
      await expect(create).toBeHidden();
      const folderTile = page.getByRole("button", { name: new RegExp(`^Folder ${folderName},`) });
      await expect(folderTile).toBeVisible();

      await item(page, renamed).click({ button: "right" });
      await page.getByRole("menuitem", { name: /^Move to…/ }).click();
      const move = page.getByRole("dialog");
      await expect(move.getByRole("heading", { name: "Move 1 item" })).toBeVisible();
      await move.getByRole("treeitem", { name: folderName, exact: true }).click();
      await move.getByRole("button", { name: "Move here" }).click();
      await expect(move).toBeHidden();
      await expect(item(page, renamed)).toBeHidden();
      await expect
        .poll(async () => (await sql<{ f: string | null }[]>`select folder_id as f from assets where id = ${row.id}`)[0].f)
        .not.toBeNull();

      // Open the folder: the file is there.
      await folderTile.dblclick();
      await expect(page).toHaveURL(/folder=/);
      await expect(item(page, renamed)).toBeVisible();
    });

    test("bins, restores, bins again and deletes it forever", async ({ page }) => {
      const [folder] = await sql<{ id: string }[]>`
        select id from asset_folders where name = ${folderName} and status = 'active'`;
      await open(page, `?folder=${folder.id}`);
      await item(page, renamed).click({ button: "right" });
      await page.getByRole("menuitem", { name: /^Move to Bin/ }).click();
      await expect(item(page, renamed)).toBeHidden();
      await expect.poll(() => statusOf(row.id)).toBe("trashed");
      // Binning keeps the bytes until it is deleted for good.
      expect(await objectSize(row.storage_key)).not.toBeNull();

      await open(page, "?view=bin");
      // The Bin tile's own name also carries its picture's alt text; the ⋯ button is unambiguous.
      const binned = page.getByRole("button", { name: `Actions for ${renamed}` });
      await expect(binned).toBeVisible();
      await binned.click();
      await page.getByRole("menuitem", { name: "Restore" }).click();
      await expect(binned).toBeHidden();
      await expect.poll(() => statusOf(row.id)).toBe("ready");

      // Back in its folder, then bin it again and delete it forever.
      await open(page, `?folder=${folder.id}`);
      await expect(item(page, renamed)).toBeVisible();
      await item(page, renamed).click({ button: "right" });
      await page.getByRole("menuitem", { name: /^Move to Bin/ }).click();
      await expect.poll(() => statusOf(row.id)).toBe("trashed");

      await open(page, "?view=bin");
      await page.getByRole("button", { name: `Actions for ${renamed}` }).click();
      await page.getByRole("menuitem", { name: "Delete forever" }).click();
      const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
      await expect(confirm.getByText("Delete forever?")).toBeVisible();
      await confirm.getByRole("button", { name: "Delete forever" }).click();
      await expect(page.getByRole("button", { name: `Actions for ${renamed}` })).toBeHidden();

      await expect.poll(() => statusOf(row.id), { timeout: 30_000 }).toMatch(/^(deleted|gone)$/);
      await expect.poll(async () => (await listKeys(row.storage_key)).length, { timeout: 30_000 }).toBe(0);
      await expect.poll(async () => (await renditionKeys(row)).length, { timeout: 30_000 }).toBe(0);
    });
  });

  test("uploads a file over 32 MiB in parts through the progress queue", async ({ page }) => {
    test.slow();
    const tag = randomUUID().slice(0, 8);
    const filename = `${PREFIX}big ${tag}.mp4`;
    const dir = mkdtempSync(path.join(tmpdir(), "vault-e2e-media-"));
    try {
      const body = Buffer.alloc(MULTIPART_BYTES, 0x11);
      Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from([0, 0, 2, 0]), Buffer.from("isomiso2")]).copy(body);
      body.write(tag, 1024 * 1024);
      const file = path.join(dir, filename);
      writeFileSync(file, body);

      await page.goto("/assets", { waitUntil: "domcontentloaded" });
      await pageFileInput(page).setInputFiles(file);

      // The queue lists it while it goes up, and offers Dismiss once it is done.
      await expect(page.getByRole("list", { name: "Uploads" }).getByText(filename)).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("button", { name: `Dismiss ${filename}` })).toBeVisible({ timeout: 240_000 });

      await expect.poll(async () => (await rowByFilename(filename))?.status, { timeout: 60_000 }).toBe("ready");
      const row = await rowByFilename(filename);
      expect(row.size_bytes).toBe(MULTIPART_BYTES);
      expect(await objectSize(row.storage_key)).toBe(MULTIPART_BYTES);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
