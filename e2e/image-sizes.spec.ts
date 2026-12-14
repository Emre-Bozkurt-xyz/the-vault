import { deflateSync, crc32 } from "node:zlib";

import type { Page } from "@playwright/test";

import { editorReady, expect, frames, openDoc, test } from "./support/fixtures";

/**
 * External images (Markdown pointing at a URL, not a Vault asset) reserve
 * their box before they load once this browser has seen them
 * (`lib/image-size-cache.ts`), so jumping to a heading below them is not
 * undone a second later when they arrive. The images are served by
 * `page.route`, slowly, so the jump always lands before any of them.
 */

const HOST = "https://img.vault-e2e.test";
const SIZES: Array<[number, number]> = [
  [1200, 400],
  [800, 1000],
  [1000, 600],
  [600, 600],
  [1600, 500],
  [900, 1200],
];
const DELAY_MS = 1500;

/** A solid-colour RGB PNG of the given size. */
function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([90, 140, 200], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function paragraphs(prefix: string, count: number) {
  return Array.from(
    { length: count },
    (_, index) => `${prefix} paragraph ${index + 1}: some ordinary prose so the page has length to scroll through.`,
  ).join("\n\n");
}

/** Images near the top, images just above the target heading, one below it. */
function imageDoc() {
  const image = (index: number) => `![picture ${index}](${HOST}/image-${index}.png)`;
  return [
    "# Image shift",
    image(0),
    paragraphs("Intro", 120),
    image(1),
    "Between one.",
    image(2),
    "Between two.",
    image(3),
    "Between three.",
    image(4),
    "## Target heading",
    paragraphs("After", 6),
    image(5),
    paragraphs("Tail", 30),
    "",
  ].join("\n\n");
}

/** Serves the test images after a delay; `pending()` counts unanswered ones. */
async function serveImages(page: Page) {
  const bodies = SIZES.map(([width, height]) => png(width, height));
  let pending = 0;
  await page.route(`${HOST}/**`, async (route) => {
    pending += 1;
    const index = Number(/image-(\d+)\.png/.exec(route.request().url())?.[1] ?? 0);
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    await route.fulfill({ status: 200, contentType: "image/png", body: bodies[index] }).catch(() => {});
    pending -= 1;
  });
  return { pending: () => pending };
}

/**
 * Samples the target heading's on-screen top every frame from now (just
 * after the jump) until `settle` resolves, and returns how far it moved.
 */
async function trackShift(page: Page, selector: "live" | "read", settle: () => Promise<void>) {
  await page.evaluate((mode) => {
    const w = window as unknown as { __shift?: { tops: number[]; stop: boolean } };
    const state = { tops: [] as number[], stop: false };
    w.__shift = state;
    const readHeading = () =>
      Array.from(document.querySelectorAll(".vault-md-h2")).find((heading) => heading.textContent?.trim() === "Target heading");
    const find = () =>
      mode === "live"
        ? Array.from(document.querySelectorAll(".cm-line")).find((line) => line.textContent?.includes("Target heading"))
        : readHeading();
    const tick = () => {
      if (state.stop) return;
      const top = find()?.getBoundingClientRect().top;
      if (typeof top === "number") state.tops.push(top);
      requestAnimationFrame(tick);
    };
    tick();
  }, selector);
  await settle();
  return page.evaluate(() => {
    const state = (window as unknown as { __shift: { tops: number[]; stop: boolean } }).__shift;
    state.stop = true;
    const { tops } = state;
    return {
      first: tops[0],
      last: tops[tops.length - 1],
      shift: tops.length ? Math.max(...tops) - Math.min(...tops) : Number.NaN,
      samples: tops.length,
    };
  });
}

async function imagesSettled(page: Page, server: { pending: () => number }) {
  await expect.poll(() => server.pending(), { timeout: 20_000 }).toBe(0);
  // Off-screen `loading="lazy"` images in Read mode have no `currentSrc` until scrolled near.
  await page.waitForFunction(() => [...document.images].filter((image) => image.currentSrc).every((image) => image.complete));
  await frames(page, 2);
}

/** Scrolls the document's scroller top to bottom, so every image is drawn. */
async function scrollThrough(page: Page) {
  await page.evaluate(async () => {
    const scroller = Array.from(document.querySelectorAll<HTMLElement>("main, .cm-scroller")).find(
      (element) => element.scrollHeight > element.clientHeight + 10,
    );
    if (!scroller) return;
    for (let top = 0; top < scroller.scrollHeight; top += 400) {
      scroller.scrollTop = top;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  });
}

async function jumpWithOutline(page: Page) {
  const reopen = page.locator(".vault-outline-reopen");
  if (await reopen.isVisible()) await reopen.click();
  const item = page.locator(".vault-outline-item", { hasText: "Target heading" }).first();
  // The rail, or the drawer on narrow layouts.
  if (!(await item.isVisible())) await page.locator(".vault-outline-inline-toggle").click();
  await item.click();
  // Wait for CodeMirror's incremental Lezer parser to wrap the jumped-to
  // heading in `.vault-md-h2` and settle its post-scroll measure; external
  // images remain delayed for DELAY_MS (1500 ms), so trackShift still measures
  // every image load.
  await page.locator(".vault-md-h2 .cm-line", { hasText: "Target heading" }).waitFor({ state: "visible" });
  await frames(page, 2);
}

test("Live mode: a heading jumped to stays put while external images load", async ({ page, seedDoc }) => {
  const server = await serveImages(page);
  const id = await seedDoc("image shift live", imageDoc());

  // First visit: nothing is known yet. Reading the whole page fills the cache.
  await openDoc(page, id);
  await imagesSettled(page, server);
  await jumpWithOutline(page);
  const firstVisit = await trackShift(page, "live", () => imagesSettled(page, server));
  await scrollThrough(page);
  await imagesSettled(page, server);
  // Ensure every image's natural size reached localStorage before reloading.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const raw = localStorage.getItem("vault:image-sizes:v1");
        const parsed = raw ? (JSON.parse(raw) as { entries?: unknown[] }) : null;
        return parsed?.entries?.length ?? 0;
      }),
    )
    .toBeGreaterThanOrEqual(SIZES.length);

  await page.reload({ waitUntil: "domcontentloaded" });
  await editorReady(page);
  await imagesSettled(page, server);
  await jumpWithOutline(page);
  const revisit = await trackShift(page, "live", () => imagesSettled(page, server));

  console.log(`[image-sizes] Live first visit ${JSON.stringify(firstVisit)}; revisit ${JSON.stringify(revisit)}`);
  expect(revisit.samples).toBeGreaterThan(5);
  expect(revisit.shift).toBeLessThan(3);
  // The heading is where the jump put it, near the top of the screen.
  expect(revisit.last).toBeGreaterThan(0);
  expect(revisit.last).toBeLessThan(300);
});

test("Read mode: a heading scrolled to stays put while external images load", async ({ page, seedDoc }) => {
  const server = await serveImages(page);
  const id = await seedDoc("image shift read", imageDoc());

  const openRead = async () => {
    // Chromium's scroll anchoring hides shifts above the viewport; Safari has
    // none. Turn it off so this measures the layout itself.
    await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
    await page.locator('button[title="Read mode"]').dispatchEvent("click");
    await expect(page.locator(".vault-md-h2", { hasText: "Target heading" })).toBeVisible();
  };
  const jump = async () => {
    await page.locator(".vault-md-h2", { hasText: "Target heading" }).evaluate((heading) => heading.scrollIntoView({ block: "start" }));
    await frames(page);
  };

  await openDoc(page, id);
  await openRead();
  await imagesSettled(page, server);
  await jump();
  const firstVisit = await trackShift(page, "read", () => imagesSettled(page, server));
  await scrollThrough(page);
  await imagesSettled(page, server);
  // Ensure every image's natural size reached localStorage before reloading.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const raw = localStorage.getItem("vault:image-sizes:v1");
        const parsed = raw ? (JSON.parse(raw) as { entries?: unknown[] }) : null;
        return parsed?.entries?.length ?? 0;
      }),
    )
    .toBeGreaterThanOrEqual(SIZES.length);

  await page.reload({ waitUntil: "domcontentloaded" });
  await editorReady(page);
  await openRead();
  await imagesSettled(page, server);
  await jump();
  const revisit = await trackShift(page, "read", () => imagesSettled(page, server));

  console.log(`[image-sizes] Read first visit ${JSON.stringify(firstVisit)}; revisit ${JSON.stringify(revisit)}`);
  expect(revisit.samples).toBeGreaterThan(5);
  expect(revisit.shift).toBeLessThan(3);
});
