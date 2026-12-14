import type { Page } from "@playwright/test";

import type { WorkspaceTab } from "../components/workspace/workspace-types";
import { workspaceTabsCookie } from "../lib/workspace-layout";
import { editorReady, expect, frames, openDoc, test } from "./support/fixtures";
import {
  clearRecordedCalls,
  desktopUserAgent,
  emitWindowState,
  installDesktopShell,
  recordedCommands,
} from "./support/desktop";

/**
 * The Windows desktop app's web side (plan 27, slice 3): the merged title bar,
 * caption buttons, tab shortcuts and the fallback title bar. The shell is a
 * stub (e2e/support/desktop.ts); the real one is exercised by hand.
 */

const tabCloseButtons = (page: Page) => page.locator("[data-tab-strip] [data-tab-close]");
const tabLink = (page: Page, title: string) =>
  page.locator("[data-tab-strip] a", { hasText: title }).first();
const captionButtons = (page: Page) => page.locator("[data-tab-strip] [data-window-controls] button");
const switcher = (page: Page) => page.locator("[data-tab-switcher]");
const switcherItems = (page: Page) => page.locator("[data-tab-switcher] [data-tab-switcher-item]");
const selectedItem = (page: Page) =>
  page.locator("[data-tab-switcher] [data-tab-switcher-item][aria-selected='true']");

async function openWithTabs(page: Page, baseURL: string, docs: [id: string, title: string][]) {
  const tabs: WorkspaceTab[] = docs.map(([id, title]) => {
    const href = `/docs/${id}`;
    return { id: href, href, title: `E2E ${title}`, type: "document" };
  });
  const context = page.context();
  await context.addCookies([{
    name: workspaceTabsCookie,
    value: encodeURIComponent(JSON.stringify(tabs)),
    url: new URL("/", baseURL).href,
    sameSite: "Lax",
  }]);
  // The strip is oldest first, while the switcher reads newest first from localStorage.
  await context.addInitScript(({ origin, hrefs }) => {
    const key = "vault.workspace.recentTabs.v1";
    if (location.origin === origin && localStorage.getItem(key) === null) {
      localStorage.setItem(key, JSON.stringify(hrefs));
    }
  }, { origin: new URL(baseURL).origin, hrefs: tabs.map((tab) => tab.href).reverse() });
  await openDoc(page, docs.at(-1)![0]);
}

test.describe("desktop shell", () => {
  test.use({ userAgent: desktopUserAgent });
  test.beforeEach(async ({ context }) => installDesktopShell(context));

  test("caption buttons sit in the tab strip and call the shell", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("caption", "# Caption\n"));

    const strip = page.locator("[data-tab-strip]");
    const controls = strip.locator("[data-window-controls]");
    await expect(controls).toBeVisible();
    const box = (await captionButtons(page).first().boundingBox())!;
    expect(Math.round(box.width)).toBe(46);
    // As tall as the bar's content box (the bar's bottom border is outside it).
    expect(Math.round(box.height)).toBe(Math.round((await strip.boundingBox())!.height) - 1);
    for (const button of await captionButtons(page).all()) {
      await expect(button).toHaveAttribute("tabindex", "-1");
    }

    // The drag area is the empty strip; tabs and buttons never carry the attribute.
    await expect(strip.locator(".vault-tab-drag")).toBeVisible();
    await expect(strip).toHaveAttribute("data-tauri-drag-region", "");
    const dragging = await strip
      .locator("a, button")
      .evaluateAll((els) => els.filter((el) => el.hasAttribute("data-tauri-drag-region")).length);
    expect(dragging).toBe(0);

    await clearRecordedCalls(page);
    await controls.getByRole("button", { name: "Minimize" }).click();
    await controls.getByRole("button", { name: "Maximize" }).click();
    await controls.getByRole("button", { name: "Close" }).click();
    await expect
      .poll(() => recordedCommands(page))
      .toEqual(["window_minimize", "window_toggle_maximize", "window_close"]);
  });

  test("the maximize glyph follows the window state", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("glyph", "# Glyph\n"));
    const button = captionButtons(page).nth(1);
    await expect(button).toHaveAttribute("aria-label", "Maximize");
    await expect(button).toHaveAttribute("data-caption", "maximize");

    await emitWindowState(page, { maximized: true });
    await expect(button).toHaveAttribute("aria-label", "Restore");
    await expect(button).toHaveAttribute("data-caption", "restore");

    await emitWindowState(page, { maximized: false, focused: false });
    await expect(button).toHaveAttribute("aria-label", "Maximize");
    await expect(page.locator("[data-tab-strip] [data-window-controls]")).toHaveAttribute(
      "data-focused",
      "false",
    );
  });

  test("resting on maximize asks for the snap layouts only once opted in", async ({ page, seedDoc }) => {
    await page.clock.install();
    await openDoc(page, await seedDoc("snap", "# Snap\n"));
    const maximize = captionButtons(page).nth(1);
    const box = (await maximize.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    // Pointer actions can run while the page's animation frames are paused.
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1_000)));
    await clearRecordedCalls(page);

    // Off by default.
    await page.mouse.move(x, y);
    await page.clock.fastForward(600);
    expect(await recordedCommands(page, "window_snap_layouts")).toHaveLength(0);
    await page.mouse.move(300, 300);

    await page.evaluate(() => window.localStorage.setItem("vault:desktop-snap-hover", "1"));
    await page.mouse.move(x, y);
    await page.clock.fastForward(250);
    expect(await recordedCommands(page, "window_snap_layouts")).toHaveLength(0);
    await page.clock.fastForward(350);
    expect(await recordedCommands(page, "window_snap_layouts")).toHaveLength(1);

    // Leaving early, or clicking, cancels it.
    await page.mouse.move(300, 300);
    await clearRecordedCalls(page);
    await page.mouse.move(x, y);
    await page.clock.fastForward(200);
    await page.mouse.move(300, 300);
    await page.clock.fastForward(600);
    expect(await recordedCommands(page, "window_snap_layouts")).toHaveLength(0);
    await page.mouse.move(x, y);
    await page.mouse.click(x, y);
    await page.clock.fastForward(600);
    expect(await recordedCommands(page, "window_snap_layouts")).toHaveLength(0);
    expect(await recordedCommands(page, "window_toggle_maximize")).toHaveLength(1);
  });

  test("tabs scroll inside their own container; the buttons stay put", async ({ page, baseURL, seedDoc }) => {
    const docs: [string, string][] = [];
    for (let n = 0; n < 9; n++) {
      const title = `overflow tab number ${n}`;
      docs.push([await seedDoc(title, `# ${n}\n`), title]);
    }
    await openWithTabs(page, baseURL!, docs);
    await page.setViewportSize({ width: 900, height: 700 });

    const strip = page.locator("[data-tab-strip]");
    const scroller = strip.locator("[data-tab-scroll]");
    expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const stripBox = (await strip.boundingBox())!;
    const controlsBox = (await strip.locator("[data-window-controls]").boundingBox())!;
    expect(Math.round(controlsBox.x + controlsBox.width)).toBe(Math.round(stripBox.x + stripBox.width));
    expect((await strip.locator(".vault-tab-drag").boundingBox())!.width).toBeGreaterThanOrEqual(48);
  });

  test("Ctrl+W, Ctrl+T, Ctrl+PageDown/PageUp and Ctrl+Shift+T drive the tabs", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("kbd A", "# A\n");
    const b = await seedDoc("kbd B", "# B\n");
    const c = await seedDoc("kbd C", "# C\n");
    await openWithTabs(page, baseURL!, [[a, "kbd A"], [b, "kbd B"], [c, "kbd C"]]);
    await expect(tabLink(page, "kbd A")).toBeVisible();

    // Next / previous in strip order wrap around (order A, B, C; C is active).
    await page.keyboard.press("Control+PageDown");
    await page.waitForURL(`**/docs/${a}`);
    await page.keyboard.press("Control+PageUp");
    await page.waitForURL(`**/docs/${c}`);
    await page.keyboard.press("Control+PageUp");
    await page.waitForURL(`**/docs/${b}`);

    // Ctrl+W closes the active tab (B); the neighbour to the left takes over.
    const before = await tabCloseButtons(page).count();
    await page.keyboard.press("Control+w");
    await expect(tabLink(page, "kbd B")).toHaveCount(0);
    await expect(tabCloseButtons(page)).toHaveCount(before - 1);
    await page.waitForURL(`**/docs/${a}`);
    await editorReady(page);

    // Alt+W keeps working next to Ctrl+W.
    await page.keyboard.press("Alt+w");
    await expect(tabLink(page, "kbd A")).toHaveCount(0);
    await page.waitForURL(`**/docs/${c}`);

    // Ctrl+Shift+T brings back the most recent one (A), then B.
    await page.keyboard.press("Control+Shift+t");
    await expect(tabLink(page, "kbd A")).toBeVisible();
    await page.waitForURL(`**/docs/${a}`);
    await page.keyboard.press("Control+Shift+t");
    await expect(tabLink(page, "kbd B")).toBeVisible();
    await page.waitForURL(`**/docs/${b}`);

    // Ctrl+T opens the new-tab page, like the strip's "+".
    await page.keyboard.press("Control+t");
    await page.waitForURL("**/workspace");
  });

  test("a quick Ctrl+Tab flips between the two most recent tabs", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("mru A", "# A\n");
    const b = await seedDoc("mru B", "# B\n");
    const c = await seedDoc("mru C", "# C\n");
    // Visited A, B, C: most recent first that is C, B, A.
    await openWithTabs(page, baseURL!, [[a, "mru A"], [b, "mru B"], [c, "mru C"]]);

    await page.keyboard.press("Control+Tab");
    await page.waitForURL(`**/docs/${b}`);
    await page.keyboard.press("Control+Tab");
    await page.waitForURL(`**/docs/${c}`);
    await page.keyboard.press("Control+Tab");
    await page.waitForURL(`**/docs/${b}`);
    // A quick press draws no switcher.
    await expect(switcher(page)).toHaveCount(0);

    // Ctrl+Shift+Tab starts from the least recent end (A).
    await page.keyboard.press("Control+Shift+Tab");
    await page.waitForURL(`**/docs/${a}`);
  });

  test("holding Ctrl shows the switcher; Tab moves, releasing switches", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("hold A", "# A\n\nAlpha opening line\n");
    const b = await seedDoc("hold B", "# B\n\nBravo opening line\n");
    const c = await seedDoc("hold C", "# C\n\nCharlie opening line\n");
    await openWithTabs(page, baseURL!, [[a, "hold A"], [b, "hold B"], [c, "hold C"]]);

    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await expect(switcher(page)).toBeVisible();
    // Most recent first, the current tab leading and the previous one highlighted.
    await expect(switcherItems(page)).toHaveCount(3);
    await expect(switcherItems(page).nth(0)).toContainText("hold C");
    await expect(switcherItems(page).nth(0)).toContainText("Current");
    await expect(selectedItem(page)).toContainText("hold B");
    // Each card previews its document's opening as text.
    await expect(switcherItems(page).nth(1)).toContainText("Bravo opening line");
    await expect(switcherItems(page).nth(2)).toContainText("Alpha opening line");

    await page.keyboard.press("Tab");
    await expect(selectedItem(page)).toContainText("hold A");
    await page.keyboard.press("Shift+Tab");
    await expect(selectedItem(page)).toContainText("hold B");
    await page.keyboard.press("ArrowRight");
    await expect(selectedItem(page)).toContainText("hold A");
    // Tab wraps from the last card to the first.
    await page.keyboard.press("Tab");
    await expect(selectedItem(page)).toContainText("hold C");
    await page.keyboard.press("ArrowLeft");
    await expect(selectedItem(page)).toContainText("hold A");

    await page.keyboard.up("Control");
    await page.waitForURL(`**/docs/${a}`);
    await expect(switcher(page)).toHaveCount(0);
  });

  test("Escape and the window losing focus cancel the switcher", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("cancel A", "# A\n");
    const b = await seedDoc("cancel B", "# B\n");
    await openWithTabs(page, baseURL!, [[a, "cancel A"], [b, "cancel B"]]);

    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await expect(switcher(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(switcher(page)).toHaveCount(0);
    await page.keyboard.up("Control");
    await frames(page, 2);
    expect(page.url()).toContain(`/docs/${b}`);

    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await expect(switcher(page)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(switcher(page)).toHaveCount(0);
    await page.keyboard.up("Control");
    await frames(page, 2);
    expect(page.url()).toContain(`/docs/${b}`);
  });

  test("Ctrl+Shift+Tab held starts at the oldest tab; a click on a card switches", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("pick A", "# A\n");
    const b = await seedDoc("pick B", "# B\n");
    const c = await seedDoc("pick C", "# C\n");
    await openWithTabs(page, baseURL!, [[a, "pick A"], [b, "pick B"], [c, "pick C"]]);

    await page.keyboard.down("Control");
    await page.keyboard.press("Shift+Tab");
    await expect(switcher(page)).toBeVisible();
    await expect(selectedItem(page)).toContainText("pick A");

    // Hovering highlights; clicking switches while Ctrl is still down.
    const cardB = switcherItems(page).filter({ hasText: "pick B" });
    await cardB.hover();
    await expect(selectedItem(page)).toContainText("pick B");
    await cardB.click();
    await page.waitForURL(`**/docs/${b}`);
    await expect(switcher(page)).toHaveCount(0);
    await page.keyboard.up("Control");
    await frames(page, 2);
    expect(page.url()).toContain(`/docs/${b}`);
  });

  test("closing a tab drops it from the recent order", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("forget A", "# A\n");
    const b = await seedDoc("forget B", "# B\n");
    const c = await seedDoc("forget C", "# C\n");
    await openWithTabs(page, baseURL!, [[a, "forget A"], [b, "forget B"], [c, "forget C"]]);
    // Close B from the strip while C stays active: the previous tab is now A.
    // Seeded titles carry the suite's "E2E " prefix.
    await page.locator("[data-tab-strip] [aria-label$='forget B'][aria-label^='Close']").click();
    await expect(tabLink(page, "forget B")).toHaveCount(0);
    await page.keyboard.press("Control+Tab");
    await page.waitForURL(`**/docs/${a}`);
  });

  test("Ctrl+Shift+T skips a tab that was opened again by hand", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("manual A", "# A\n");
    const b = await seedDoc("manual B", "# B\n");
    await openWithTabs(page, baseURL!, [[a, "manual A"], [b, "manual B"]]);
    await page.keyboard.press("Control+w"); // closes B, lands on A
    await page.waitForURL(`**/docs/${a}`);
    await expect(tabLink(page, "manual B")).toHaveCount(0);
    // A Files-panel link opens B again and keeps the closed-tab history in this page.
    await page.locator(`aside a[href="/docs/${b}"]`).click();
    await page.waitForURL(`**/docs/${b}`);
    await expect(tabLink(page, "manual B")).toBeVisible();
    const count = await tabCloseButtons(page).count();
    await page.keyboard.press("Control+Shift+t");
    await frames(page, 2);
    expect(await tabCloseButtons(page).count()).toBe(count);
  });

  test("the fallback title bar shows outside the workspace and not inside it", async ({ page, seedDoc }) => {
    await page.goto("/privacy", { waitUntil: "domcontentloaded" });
    const bar = page.locator("[data-fallback-title-bar]");
    await expect(bar).toBeVisible();
    expect(Math.round((await bar.boundingBox())!.height)).toBe(32);
    await expect(bar.locator("[data-window-controls]")).toBeVisible();
    await expect(page.locator("[data-tab-strip]")).toHaveCount(0);

    await openDoc(page, await seedDoc("no fallback", "# Hi\n"));
    await expect(page.locator("[data-fallback-title-bar]")).toBeHidden();
    await expect(page.locator("[data-tab-strip] [data-window-controls]")).toBeVisible();
  });

  test("the browser context menu is suppressed on chrome and kept in the editor", async ({ page, seedDoc }) => {
    await openDoc(page, await seedDoc("ctx", "# Ctx\n\nSome text.\n"));
    const prevented = (selector: string) =>
      page.locator(selector).first().evaluate((el) => {
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      });
    expect(await prevented("[data-tab-strip] .vault-tab-drag")).toBe(true);
    expect(await prevented(".cm-content")).toBe(false);
  });
});

test.describe("desktop shell, signed out", () => {
  test.use({ userAgent: desktopUserAgent, storageState: { cookies: [], origins: [] } });
  test.beforeEach(async ({ context }) => installDesktopShell(context));

  for (const path of ["/login", "/privacy", "/terms", "/this-page-does-not-exist"]) {
    test(`${path}: bar shown, content clear of it, no extra scrollbar at 1280x800`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-fallback-title-bar]")).toBeVisible();
      const geometry = await page.evaluate(() => {
        const bar = document.querySelector("[data-fallback-title-bar]")!.getBoundingClientRect();
        const content = document.querySelector("main, h1")!.getBoundingClientRect();
        return { barBottom: bar.bottom, contentTop: content.top };
      });
      expect(geometry.contentTop).toBeGreaterThanOrEqual(geometry.barBottom);
      if (path === "/login" || path.startsWith("/this-page")) {
        const overflow = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
        expect(overflow).toBeLessThanOrEqual(0);
      }
    });
  }

  test("/login gains no overflow from the bar in a small window", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 360 });
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-fallback-title-bar]")).toBeVisible();
    const withBar = await page.evaluate(() => document.documentElement.scrollHeight);
    const withoutBar = await page.evaluate(() => {
      document.documentElement.removeAttribute("data-desktop");
      return document.documentElement.scrollHeight;
    });
    // The page is taller than 360px either way; the bar must add at most its 32px.
    expect(withBar - withoutBar).toBeLessThanOrEqual(32);
  });
});

test.describe("normal browser", () => {
  test("has no caption buttons or fallback bar, and Alt+W still closes a tab", async ({ page, baseURL, seedDoc }) => {
    const a = await seedDoc("web A", "# A\n");
    const b = await seedDoc("web B", "# B\n");
    await openWithTabs(page, baseURL!, [[a, "web A"], [b, "web B"]]);
    await expect(page.locator("[data-window-controls]").first()).toBeHidden();
    await expect(page.locator("[data-fallback-title-bar]")).toBeHidden();
    await expect(page.locator(".vault-tab-drag")).toBeHidden();

    // The chords browsers reserve have no web default.
    const count = await tabCloseButtons(page).count();
    await page.keyboard.press("Control+Tab");
    await page.keyboard.press("Control+Shift+t");
    await frames(page, 2);
    expect(await tabCloseButtons(page).count()).toBe(count);

    await page.keyboard.press("Alt+w");
    await expect(tabLink(page, "web B")).toHaveCount(0);
    await page.waitForURL(`**/docs/${a}`);
  });

  test("a public page shows no bar", async ({ page }) => {
    await page.goto("/privacy", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-fallback-title-bar]")).toBeHidden();
  });
});
