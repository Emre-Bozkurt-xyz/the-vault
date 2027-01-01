import { randomUUID } from "node:crypto";

import type { Page } from "@playwright/test";
import sharp from "sharp";

import { expect, sql, test as base } from "./support/fixtures";
import { deleteKeys, listKeys, localBucket } from "./support/storage";

/**
 * "Restore missing files" end to end, against the running dev stack and the
 * LOCAL bucket (SeaweedFS, `docker compose up -d storage`): upload files
 * through the app, delete their objects straight from the local bucket (the
 * 2026-12-02 incident in miniature), then restore them from the library's
 * banner and check the bytes, the thumbnail and a document embed come back.
 * Refuses to run against anything but a localhost bucket.
 *
 * The files belong to the worker's user, and each test removes its own when
 * it ends: the banner and the dialog count every missing file the user has.
 *
 * Screenshots go to E2E_SCREENSHOT_DIR when set.
 */

/** The incident, for one asset: its original and renditions vanish from the bucket. */
async function deleteStoredObjects(asset: { id: string; ownerId: string; storageKey: string }) {
  await deleteKeys([asset.storageKey, ...(await listKeys(`users/${asset.ownerId}/renditions/${asset.id}/`))]);
}

type Upload = { name: string; mimeType: string; buffer: Buffer };
type Created = { id: string; ownerId: string; storageKey: string; upload: Upload };

const test = base.extend<{
  /** The assets this test uploaded; push to it, and they are deleted afterwards. */
  created: Created[];
}>({
  created: async ({ page }, provide) => {
    const created: Created[] = [];
    await provide(created);
    for (const asset of created) {
      // Through the app: Bin, then delete forever (objects, renditions, quota).
      await page.request.delete(`/api/assets/${asset.id}`).catch(() => undefined);
      await page.request.delete(`/api/assets/${asset.id}?permanent=1`).catch(() => undefined);
      // Anything left in the local bucket (a late rendition), then the row.
      await deleteKeys([
        ...(await listKeys(asset.storageKey)),
        ...(await listKeys(`users/${asset.ownerId}/renditions/${asset.id}/`)),
      ]);
      await sql`delete from assets where id = ${asset.id}`;
    }
  },
});

async function uploadThroughApp(page: Page, upload: Upload): Promise<Created> {
  const response = await page.request.post("/api/assets", { multipart: { file: upload } });
  expect(response.status(), await response.text()).toBe(201);
  const { asset } = (await response.json()) as { asset: { id: string } };
  const [row] = await sql<{ owner_id: string; storage_key: string }[]>`
    select owner_id, storage_key from assets where id = ${asset.id}`;
  return { id: asset.id, ownerId: row.owner_id, storageKey: row.storage_key, upload };
}

async function waitForRenditions(id: string) {
  await expect
    .poll(async () => (await sql<{ s: string }[]>`select rendition_status as s from assets where id = ${id}`)[0]?.s, {
      timeout: 60_000,
      intervals: [100, 100, 200, 250],
    })
    .toBe("ready");
}

async function dropFiles(page: Page, selector: string, files: Upload[]) {
  const dataTransfer = await page.evaluateHandle((items) => {
    const transfer = new DataTransfer();
    for (const item of items) {
      const bytes = Uint8Array.from(atob(item.base64), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], item.name, { type: item.mimeType }));
    }
    return transfer;
  }, files.map((file) => ({ name: file.name, mimeType: file.mimeType, base64: file.buffer.toString("base64") })));
  const target = page.locator(selector);
  await target.dispatchEvent("dragenter", { dataTransfer });
  await target.dispatchEvent("dragover", { dataTransfer });
  await target.dispatchEvent("drop", { dataTransfer });
}

async function shot(page: Page, name: string) {
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

test.describe("restore missing files", () => {
  test.skip(!localBucket, "Needs a localhost bucket in .env.local (never production).");

  // Uploads of up to 34 MB, renditions and a restore of them.
  test.describe.configure({ timeout: 180_000 });

  test("a dismissed banner stays away until another file goes missing", async ({ page, created }) => {
    const tag = randomUUID().slice(0, 8);
    const upload = async (name: string) => {
      const buffer = await sharp({ create: { width: 48, height: 48, channels: 3, background: "#3366aa" } }).png().toBuffer();
      const asset = await uploadThroughApp(page, { name: `e2e-dismiss-${tag}-${name}.png`, mimeType: "image/png", buffer });
      created.push(asset);
      await waitForRenditions(asset.id);
      return asset;
    };
    const first = await upload("first");
    const second = await upload("second");
    await deleteStoredObjects(first);

    const banner = page.getByTestId("missing-files-banner");
    const tile = page.locator(`[data-asset-id="${first.id}"]`).first();
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await shot(page, "dismiss-1-banner");

    const saved = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/assets"));
    await banner.getByRole("button", { name: "Dismiss" }).click();
    await expect(banner).toBeHidden();
    await saved;
    await shot(page, "dismiss-2-hidden");

    // Remembered for the account; the tile still says so, and the menu still restores.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(tile).toContainText("File missing", { timeout: 30_000 });
    await expect(banner).toBeHidden();
    await page.getByPlaceholder("Search all folders…").waitFor();
    const gallery = page.locator("main").getByText("File missing").first();
    const box = (await gallery.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 420, { button: "right" });
    await page.getByRole("menuitem", { name: "Restore missing files" }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Restore missing files" })).toBeVisible();

    await deleteStoredObjects(second);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await expect(banner).toContainText("2 files are missing");
  });

  test("puts deleted files back under their records from the library", async ({ page, seedDoc, created }) => {
    const tag = randomUUID().slice(0, 8);
    const image: Upload = {
      name: `e2e-restore-${tag}.png`,
      mimeType: "image/png",
      buffer: await sharp({
        create: { width: 320, height: 200, channels: 3, background: { r: 30 + (tag.charCodeAt(0) % 200), g: 120, b: 180 } },
      })
        .png()
        .toBuffer(),
    };
    const pdf: Upload = {
      name: `e2e-restore-${tag}.pdf`,
      mimeType: "application/pdf",
      buffer: Buffer.from(`%PDF-1.4\n% restore test ${tag}\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n`),
    };
    const third: Upload = {
      name: `e2e-restore-${tag}-second.png`,
      mimeType: "image/png",
      buffer: await sharp({ create: { width: 64, height: 64, channels: 3, background: "#aa5500" } }).png().toBuffer(),
    };

    for (const upload of [image, pdf, third]) created.push(await uploadThroughApp(page, upload));
    const [imageAsset, pdfAsset, thirdAsset] = created;
    await waitForRenditions(imageAsset.id);
    const docId = await seedDoc(`Restore ${tag}`, `# Restore ${tag}\n\n![[asset:${imageAsset.id}|Restored picture]]\n`);
    // Embeds resolve through the document's asset link, as in a real document.
    const linked = await page.request.post(`/api/assets/${imageAsset.id}/link`, { data: { documentId: docId } });
    expect(linked.status(), await linked.text()).toBe(200);

    // The incident: every object of these assets disappears from the bucket.
    for (const asset of created) await deleteStoredObjects(asset);
    expect((await page.request.get(`/api/assets/${imageAsset.id}/content`)).status()).toBe(404);

    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    const banner = page.getByTestId("missing-files-banner");
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await expect(banner).toContainText(/missing (its|their) contents\. Restore them from your copies\./);
    // Broken tiles say so instead of showing an empty box.
    await expect(page.locator(`[data-asset-id="${thirdAsset.id}"]`).first()).toContainText("File missing");
    await shot(page, "1-banner");

    await banner.getByRole("button", { name: "Restore files" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Restore missing files" })).toBeVisible();

    // Drop: the two originals, the third under another name (size-only), and a stray file.
    await dropFiles(page, '[data-testid="restore-drop-zone"]', [
      image,
      pdf,
      { ...third, name: `renamed-${tag}.png` },
      { name: `notes-${tag}.txt`, mimeType: "text/plain", buffer: Buffer.from("not a match") },
    ]);

    await expect(dialog.getByRole("heading", { name: "Review matches" })).toBeVisible();
    const imageRow = dialog.getByRole("checkbox", { name: new RegExp(image.name.replace(".", "\\.")) });
    const pdfRow = dialog.getByRole("checkbox", { name: new RegExp(pdf.name.replace(".", "\\.")) });
    await expect(imageRow).toBeChecked();
    await expect(pdfRow).toBeChecked();
    const possible = dialog.getByRole("checkbox", { name: `Use renamed-${tag}.png` });
    await expect(possible).not.toBeChecked();
    await expect(dialog).toContainText("1 file you added didn't match anything");
    await shot(page, "2-review");

    // The review step at phone width.
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "2b-review-phone");
    if (desktop) await page.setViewportSize(desktop);

    await dialog.getByRole("button", { name: "Restore 2 files" }).click();
    await expect(dialog.getByRole("heading", { name: /Restore finished|Everything is back/ })).toBeVisible({ timeout: 60_000 });
    await expect(dialog).toContainText("2 restored");
    await expect(dialog).toContainText(third.name);
    await expect(dialog.getByRole("button", { name: "Download list" })).toBeVisible();
    await shot(page, "3-summary");

    // The bytes are back, under the same ids.
    for (const asset of [imageAsset, pdfAsset]) {
      const response = await page.request.get(`/api/assets/${asset.id}/content`);
      expect(response.status()).toBe(200);
      expect(Buffer.from(await response.body()).equals(asset.upload.buffer)).toBe(true);
    }
    expect((await page.request.get(`/api/assets/${thirdAsset.id}/content`)).status()).toBe(404);

    // Restoring the same file again is refused: the object exists now.
    const again = await page.request.post(`/api/assets/missing/${imageAsset.id}/upload`, {
      multipart: { head: { name: "head", mimeType: "application/octet-stream", buffer: image.buffer }, size: String(image.buffer.byteLength) },
    });
    expect(again.status()).toBe(409);

    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();

    // The library thumbnail loads again (renditions regenerated).
    const thumb = page.locator(`[data-asset-id="${imageAsset.id}"] img`).first();
    await expect(thumb).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 60_000 }).toBeGreaterThan(0);

    // And the document that embeds it shows it.
    await page.goto(`/docs/${docId}`, { waitUntil: "domcontentloaded" });
    const embedded = page.locator(`img[src*="${imageAsset.id}"]`).first();
    await expect(embedded).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => embedded.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 60_000 }).toBeGreaterThan(0);
  });

  test("a restore that fails verification removes only what it wrote", async ({ page, created }) => {
    const tag = randomUUID().slice(0, 8);
    const original: Upload = {
      name: `e2e-restore-check-${tag}.png`,
      mimeType: "image/png",
      buffer: await sharp({ create: { width: 200, height: 120, channels: 3, background: "#225588" } })
        .png({ compressionLevel: 0 })
        .toBuffer(),
    };
    const asset = await uploadThroughApp(page, original);
    created.push(asset);
    await waitForRenditions(asset.id);
    await deleteStoredObjects(asset);

    // Same size, same PNG header, different contents after it: the type
    // check passes, the checksum (single-request uploads keep one) does not.
    const impostor = Buffer.from(original.buffer);
    impostor.fill(0x5a, 200);
    const base = `/api/assets/missing/${asset.id}/upload`;
    const started = await page.request.post(base, {
      multipart: {
        head: { name: "head", mimeType: "application/octet-stream", buffer: impostor.subarray(0, 64 * 1024) },
        size: String(impostor.byteLength),
      },
    });
    expect(started.status(), await started.text()).toBe(201);
    const plan = (await started.json()) as { token: string; partCount: number };
    expect(plan.partCount).toBe(1);

    const presigned = await page.request.post(`${base}/${plan.token}/parts`, { data: { partNumbers: [1] } });
    expect(presigned.status()).toBe(200);
    const { parts } = (await presigned.json()) as { parts: { url: string }[] };
    const put = await fetch(parts[0].url, { method: "PUT", body: new Uint8Array(impostor) });
    expect(put.status).toBe(200);
    // Nothing exists at the key until "complete" writes it.
    expect(await listKeys(asset.storageKey)).toEqual([]);

    const completed = await page.request.post(`${base}/${plan.token}/complete`);
    expect(completed.status()).toBe(422);
    expect(((await completed.json()) as { code: string }).code).toBe("CHECKSUM_MISMATCH");
    expect(await listKeys(asset.storageKey)).toEqual([]);
    expect((await page.request.get(`/api/assets/${asset.id}/content`)).status()).toBe(404);

    // An id that isn't the caller's (here: made up) is a plain 404.
    expect((await page.request.post(`/api/assets/missing/${randomUUID()}/upload`, {
      multipart: {
        head: { name: "head", mimeType: "application/octet-stream", buffer: original.buffer.subarray(0, 64 * 1024) },
        size: String(original.buffer.byteLength),
      },
    })).status()).toBe(404);

    // The real file still restores afterwards.
    const retry = await page.request.post(base, {
      multipart: {
        head: { name: "head", mimeType: "application/octet-stream", buffer: original.buffer.subarray(0, 64 * 1024) },
        size: String(original.buffer.byteLength),
      },
    });
    const retryPlan = (await retry.json()) as { token: string };
    const retryParts = (await (await page.request.post(`${base}/${retryPlan.token}/parts`, { data: { partNumbers: [1] } })).json()) as {
      parts: { url: string }[];
    };
    expect((await fetch(retryParts.parts[0].url, { method: "PUT", body: new Uint8Array(original.buffer) })).status).toBe(200);
    expect((await page.request.post(`${base}/${retryPlan.token}/complete`)).status()).toBe(200);
    const content = await page.request.get(`/api/assets/${asset.id}/content`);
    expect(Buffer.from(await content.body()).equals(original.buffer)).toBe(true);
  });

  test("a large video restores in several parts", async ({ page, created }) => {
    const tag = randomUUID().slice(0, 8);
    // ~34 MB: over the direct-upload threshold, three 16 MiB parts.
    const body = Buffer.alloc(34 * 1024 * 1024 + 12_345, 0x11);
    Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from([0, 0, 2, 0]), Buffer.from("isomiso2")]).copy(body);
    body.write(tag, 1024 * 1024);
    const video: Upload = { name: `e2e-restore-${tag}.mp4`, mimeType: "video/mp4", buffer: body };

    /** Start → presign → PUT every part → complete, as the browser does. */
    async function multipart(startUrl: string, startForm: Record<string, string | Upload>, base: (started: Record<string, unknown>) => string) {
      const started = await page.request.post(startUrl, { multipart: startForm });
      expect(started.status(), await started.text()).toBe(201);
      const plan = (await started.json()) as Record<string, unknown> & { partSizeBytes: number; partCount: number };
      const root = base(plan);
      const numbers = Array.from({ length: plan.partCount }, (_, index) => index + 1);
      const presigned = await page.request.post(`${root}/parts`, { data: { partNumbers: numbers } });
      const { parts } = (await presigned.json()) as { parts: { partNumber: number; url: string }[] };
      for (const part of parts) {
        const start = (part.partNumber - 1) * plan.partSizeBytes;
        const chunk = body.subarray(start, Math.min(start + plan.partSizeBytes, body.byteLength));
        expect((await fetch(part.url, { method: "PUT", body: new Uint8Array(chunk) })).status).toBe(200);
      }
      return { plan, completed: await page.request.post(`${root}/complete`) };
    }

    const head = { name: "head", mimeType: "application/octet-stream", buffer: body.subarray(0, 64 * 1024) };
    const uploaded = await multipart(
      "/api/assets/uploads",
      { head, filename: video.name, size: String(body.byteLength), type: video.mimeType },
      (plan) => `/api/assets/uploads/${plan.uploadId as string}`,
    );
    expect(uploaded.completed.status()).toBe(201);
    const { asset } = (await uploaded.completed.json()) as { asset: { id: string } };
    const [row] = await sql<{ owner_id: string; storage_key: string }[]>`
      select owner_id, storage_key from assets where id = ${asset.id}`;
    const created_ = { id: asset.id, ownerId: row.owner_id, storageKey: row.storage_key, upload: video };
    created.push(created_);
    await deleteStoredObjects(created_);
    expect((await page.request.get(`/api/assets/${asset.id}/content`, { headers: { Range: "bytes=0-15" } })).status()).toBe(404);

    const restored = await multipart(
      `/api/assets/missing/${asset.id}/upload`,
      { head, size: String(body.byteLength) },
      (plan) => `/api/assets/missing/${asset.id}/upload/${plan.token as string}`,
    );
    expect(restored.plan.partCount).toBe(3);
    expect(restored.completed.status(), await restored.completed.text()).toBe(200);

    const sample = await page.request.get(`/api/assets/${asset.id}/content`, {
      headers: { Range: `bytes=${1024 * 1024}-${1024 * 1024 + tag.length - 1}` },
    });
    expect(sample.status()).toBe(206);
    expect((await sample.body()).toString()).toBe(tag);
    const full = await page.request.head(`/api/assets/${asset.id}/content`);
    expect(full.headers()["content-length"]).toBe(String(body.byteLength));
  });
});
