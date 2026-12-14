import type { Page } from "@playwright/test";

import { expect, frames, test } from "./support/fixtures";
import {
  clearRecordedCalls,
  desktopUserAgent,
  emitShellEvent,
  installDesktopShell,
  recordedCalls,
  recordedCommands,
  setStubUpdate,
} from "./support/desktop";

/**
 * The Windows desktop app's native extras on the web side (plan 27, slices
 * 4-6): the Desktop app settings page, the quick-capture popup page, download
 * toasts and the update prompt. The shell is a stub (e2e/support/desktop.ts).
 */

async function openDesktopSettings(page: Page) {
  await page.goto("/dashboard/settings", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Desktop app" }).click();
  await expect(page.getByRole("heading", { name: "Desktop app" })).toBeVisible();
}

const toggle = (page: Page, name: string) => page.getByRole("switch", { name });

async function openCapture(page: Page) {
  await page.goto("/desktop/capture", { waitUntil: "domcontentloaded" });
  // The server-rendered field can autofocus before the capture effects run.
  await page.waitForFunction(() => {
    const shell = (window as Window & {
      __desktopStub?: { listenerCount(name: string): number };
    }).__desktopStub;
    return shell?.listenerCount("capture-shown");
  });
  const field = page.getByRole("combobox", { name: "Add a task" });
  await expect(field).toBeFocused();
  return field;
}

test.describe("in a normal browser", () => {
  test("there is no Desktop app settings page", async ({ page }) => {
    await page.goto("/dashboard/settings", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "Appearance" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Desktop app" })).toHaveCount(0);
  });
});

test.describe("desktop app settings", () => {
  test.use({ userAgent: desktopUserAgent });

  test("the page is listed and reads the shell's settings", async ({ page, context }) => {
    await installDesktopShell(context);
    await openDesktopSettings(page);
    await expect(toggle(page, "Keep Vault running in the tray")).toHaveAttribute("aria-checked", "true");
    await expect(toggle(page, "Open at login")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByLabel("Ctrl plus Alt plus Space")).toBeVisible();
    await expect(page.getByText("Vault for Windows 0.1.0")).toBeVisible();
    // Once per open (twice under React Strict Mode in dev).
    expect((await recordedCommands(page, "settings_get")).length).toBeGreaterThan(0);
  });

  test("each switch sends its patch and shows the returned value", async ({ page, context }) => {
    await installDesktopShell(context);
    await openDesktopSettings(page);

    const tray = toggle(page, "Keep Vault running in the tray");
    await tray.click();
    await expect(tray).toHaveAttribute("aria-checked", "false");
    const login = toggle(page, "Open at login");
    await login.click();
    await expect(login).toHaveAttribute("aria-checked", "true");

    const patches = (await recordedCalls(page, "settings_set")).map((call) => call.args);
    expect(patches).toEqual([{ patch: { closeToTray: false } }, { patch: { launchAtLogin: true } }]);
  });

  test("the tray's own change arrives as settings-changed", async ({ page, context }) => {
    await installDesktopShell(context);
    await openDesktopSettings(page);
    await emitShellEvent(page, "settings-changed", {
      closeToTray: true,
      launchAtLogin: true,
      captureShortcut: "Ctrl+Alt+Space",
      captureShortcutError: null,
    });
    await expect(toggle(page, "Open at login")).toHaveAttribute("aria-checked", "true");
  });

  test("records a new shortcut, can cancel, and can turn it off", async ({ page, context }) => {
    await installDesktopShell(context);
    await openDesktopSettings(page);

    // Esc cancels without saving; a lone modifier keeps listening.
    await page.getByRole("button", { name: "Change" }).click();
    await expect(page.getByText("Press keys…")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Press keys…")).toHaveCount(0);
    expect(await recordedCalls(page, "settings_set")).toHaveLength(0);

    await page.getByRole("button", { name: "Change" }).click();
    await page.keyboard.press("Control");
    await expect(page.getByText("Press keys…")).toBeVisible();
    await page.keyboard.press("k");
    await expect(page.getByText("Press keys…")).toBeVisible();
    await page.keyboard.press("Control+Alt+k");
    await expect(page.getByLabel("Ctrl plus Alt plus K")).toBeVisible();
    expect((await recordedCalls(page, "settings_set")).map((call) => call.args)).toEqual([
      { patch: { captureShortcut: "Ctrl+Alt+K" } },
    ]);

    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByText("Off", { exact: true })).toBeVisible();
    expect((await recordedCalls(page, "settings_set")).at(-1)?.args).toEqual({
      patch: { captureShortcut: null },
    });
    await expect(page.getByRole("button", { name: "Set shortcut" })).toBeVisible();
  });

  test("a shortcut the shell could not register is explained", async ({ page, context }) => {
    await installDesktopShell(context, undefined, {
      settings: { captureShortcutError: "Ctrl+Alt+Space is already used by another app." },
    });
    await openDesktopSettings(page);
    await expect(page.getByText("Ctrl+Alt+Space is already used by another app.")).toBeVisible();
  });

  test("snap layouts on hover is a local preference", async ({ page, context }) => {
    await installDesktopShell(context);
    await openDesktopSettings(page);
    const snap = toggle(page, "Open snap layouts on hover");
    const stored = () => page.evaluate(() => localStorage.getItem("vault:desktop-snap-hover"));
    expect(await stored()).toBeNull();
    await snap.click();
    await expect(snap).toHaveAttribute("aria-checked", "true");
    expect(await stored()).toBe("1");
    await snap.click();
    await expect(snap).toHaveAttribute("aria-checked", "false");
    expect(await stored()).toBeNull();
    // Purely local: the shell is not involved.
    expect(await recordedCalls(page, "settings_set")).toHaveLength(0);
  });

  test("check for updates shows each outcome", async ({ page, context }) => {
    await installDesktopShell(context);
    await openDesktopSettings(page);
    const check = page.getByRole("button", { name: "Check for updates" });

    await check.click();
    await expect(page.getByText("Checking…")).toBeVisible();
    await expect(page.getByText("Vault is up to date")).toBeVisible();

    await setStubUpdate(page, { available: true, version: "9.9.9" });
    await check.click();
    await expect(page.getByText("Version 9.9.9 is available")).toBeVisible();
    await page.getByRole("button", { name: "Install and restart" }).click();
    await expect.poll(() => recordedCommands(page, "update_install")).toHaveLength(1);

    await setStubUpdate(page, { available: false, version: null, error: "Could not reach the update server." });
    await check.click();
    await expect(page.getByText("Could not reach the update server.")).toBeVisible();
  });

  test("an older shell without settings gets a hint", async ({ page, context }) => {
    await installDesktopShell(context, undefined, { legacySettings: true });
    await openDesktopSettings(page);
    await expect(page.getByText("Update the desktop app to change these settings.")).toBeVisible();
    await expect(toggle(page, "Open at login")).toHaveCount(0);
  });
});

test.describe("quick capture popup", () => {
  test.use({ userAgent: desktopUserAgent, viewport: { width: 680, height: 180 } });

  test("saves a task, hands over to the shell, and has no title bar", async ({
    page,
    context,
    seedDoc,
    storedMarkdown,
    setTasks,
  }) => {
    await setTasks(true);
    const target = await seedDoc("capture target", "# Target\n");
    await installDesktopShell(context);
    const field = await openCapture(page);
    await expect(page.locator(".vault-fallback-titlebar")).toBeHidden();
    await expect(page.locator("[data-window-controls]")).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await field.fill("Buy oat milk friday !high #[[E2E capture target]]");
    await expect(page.getByText("High")).toBeVisible(); // the live chips
    await clearRecordedCalls(page);
    await field.press("Enter");

    await expect.poll(() => recordedCommands(page, "capture_done")).toHaveLength(1);
    await expect.poll(() => storedMarkdown(target)).toContain("Buy oat milk");
  });

  test("Esc closes, and showing the window again clears and refocuses the field", async ({
    page,
    context,
    setTasks,
  }) => {
    await setTasks(true);
    await installDesktopShell(context);
    const field = await openCapture(page);

    await field.fill("half a thought");
    await field.press("Escape");
    await expect.poll(() => recordedCommands(page, "capture_hide")).toHaveLength(1);

    await page.locator("body").click({ position: { x: 5, y: 150 } });
    await emitShellEvent(page, "capture-shown");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("");
  });

  test("a failed save shows inline and keeps the window open", async ({ page, context, setTasks }) => {
    await setTasks(true);
    await installDesktopShell(context);
    const field = await openCapture(page);
    await page.route("**/desktop/capture", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await field.fill("will not save");
    await clearRecordedCalls(page);
    await field.press("Enter");
    await expect(page.locator("[data-capture-window] [role=alert]")).toHaveText("Could not add the task.");
    await expect(field).toHaveValue("will not save");
    expect(await recordedCommands(page, "capture_done")).toHaveLength(0);
  });

  test("with Tasks off it points at Settings and opens the main window", async ({ page, context, setTasks }) => {
    await setTasks(false);
    await installDesktopShell(context);
    await page.goto("/desktop/capture", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Turn on Tasks in Settings to use quick capture")).toBeVisible();
    // The notice is server-rendered too. A click reaches the stub once its handler is ready.
    const openVault = page.getByRole("button", { name: "Open Vault" });
    await expect.poll(async () => {
      await openVault.click();
      return recordedCommands(page, "capture_open_main");
    }).toHaveLength(1);
  });

  test.describe("signed out", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("shows a sign-in notice instead of redirecting", async ({ page, context }) => {
      await installDesktopShell(context);
      const response = await page.goto("/desktop/capture", { waitUntil: "domcontentloaded" });
      expect(new URL(page.url()).pathname).toBe("/desktop/capture");
      expect(response?.status()).toBe(200);
      await expect(page.getByText("Sign in to Vault to capture tasks")).toBeVisible();
      await expect(page.getByRole("button", { name: "Open Vault" })).toBeFocused();
    });
  });
});

test.describe("quick capture in the main window", () => {
  test.use({ userAgent: desktopUserAgent });

  test("capture-saved refreshes the task views", async ({ page, context, setTasks }) => {
    await setTasks(true);
    await installDesktopShell(context);
    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-tab-strip]");
    await page.evaluate(() => {
      const w = window as unknown as { __tasksChanged: number };
      w.__tasksChanged = 0;
      window.addEventListener("vault:tasks-changed", () => (w.__tasksChanged += 1));
    });
    await emitShellEvent(page, "capture-saved");
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __tasksChanged: number }).__tasksChanged))
      .toBe(1);
  });
});

test.describe("download toasts", () => {
  test.use({ userAgent: desktopUserAgent });
  test.beforeEach(async ({ context }) => installDesktopShell(context));

  const toast = (page: Page) => page.locator("[data-workspace-toast]");

  test("one file: saved toast with Show in folder", async ({ page }) => {
    await page.goto("/workspace", { waitUntil: "domcontentloaded" });
    await emitShellEvent(page, "download-finished", { id: "d1", fileName: "report.pdf", success: true });
    await expect(toast(page)).toContainText("Saved to Downloads: report.pdf");
    await toast(page).getByRole("button", { name: "Show in folder" }).click();
    expect((await recordedCalls(page, "download_reveal")).map((call) => call.args)).toEqual([{ id: "d1" }]);
  });

  test("several in a burst make one toast with a count, revealing the latest", async ({ page }) => {
    await page.goto("/workspace", { waitUntil: "domcontentloaded" });
    for (const id of ["a", "b", "c"]) {
      await emitShellEvent(page, "download-finished", { id, fileName: `${id}.png`, success: true });
    }
    await expect(toast(page)).toContainText("3 files saved to Downloads");
    await expect(page.locator("[data-workspace-toast]")).toHaveCount(1);
    await toast(page).getByRole("button", { name: "Show in folder" }).click();
    expect((await recordedCalls(page, "download_reveal")).map((call) => call.args)).toEqual([{ id: "c" }]);
  });

  test("a failure reads as an error", async ({ page }) => {
    await page.goto("/workspace", { waitUntil: "domcontentloaded" });
    await emitShellEvent(page, "download-finished", { id: "x", fileName: "big.zip", success: false });
    await expect(toast(page)).toContainText("Couldn't download big.zip");
    await expect(toast(page).getByRole("button", { name: "Show in folder" })).toHaveCount(0);
  });

  test("pages outside the workspace toast too", async ({ page }) => {
    await page.goto("/docs", { waitUntil: "domcontentloaded" });
    await emitShellEvent(page, "download-finished", { id: "p1", fileName: "guide.pdf", success: true });
    await expect(toast(page)).toContainText("Saved to Downloads: guide.pdf");
  });
});

test.describe("update prompt", () => {
  test.use({ userAgent: desktopUserAgent });

  test("update-available shows one toast with Install and restart", async ({ page, context }) => {
    await installDesktopShell(context);
    await page.goto("/workspace", { waitUntil: "domcontentloaded" });
    await emitShellEvent(page, "update-available", { version: "0.2.0" });
    const toast = page.locator("[data-workspace-toast]");
    await expect(toast).toContainText("Vault 0.2.0 is available");
    await toast.getByRole("button", { name: "Dismiss" }).click();
    await expect(toast).toHaveCount(0);

    // At most once per run.
    await emitShellEvent(page, "update-available", { version: "0.2.0" });
    await frames(page, 2);
    await expect(toast).toHaveCount(0);

    await page.evaluate(() => sessionStorage.clear());
    await page.reload({ waitUntil: "domcontentloaded" });
    await emitShellEvent(page, "update-available", { version: "0.2.0" });
    await toast.getByRole("button", { name: "Install and restart" }).click();
    await expect.poll(() => recordedCommands(page, "update_install")).toHaveLength(1);
  });
});
