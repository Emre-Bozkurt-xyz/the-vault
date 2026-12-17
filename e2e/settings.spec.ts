import { expect, sql, test } from "./support/fixtures";

test("find a settings section, save a theme and return to the workspace", async ({
  page,
  owner,
}) => {
  await page.goto("/workspace");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const modal = page.getByRole("dialog");
  const search = modal.getByRole("searchbox", { name: "Find a section" });
  await expect(modal.getByRole("heading", { name: "Account" })).toBeVisible();
  await search.fill("missing section");
  await expect(modal.getByText("No matching sections.")).toBeVisible();
  await search.fill("appear");
  await search.press("Enter");
  await expect(search).toHaveValue("");
  await expect(
    modal.getByRole("heading", { name: "Appearance" }),
  ).toBeVisible();

  try {
    // The radio itself is visually hidden inside the preview label.
    await modal.getByText("Paper", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
    await expect(modal.getByText("Saved", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await expect(page).toHaveURL(/\/workspace$/);
    await page.goto("/dashboard/settings?page=appearance");
    await expect(modal.getByRole("radio", { name: "Paper" })).toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  } finally {
    // The worker owns this test account and starts without preferences.
    await sql`delete from user_settings where user_id = ${owner.id} and namespace = 'appearance' and key = 'theme'`;
  }
});

test("phone section picker reaches extension settings and resets the scroll position", async ({
  page,
  setTasks,
}) => {
  await setTasks(true);
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto("/dashboard/settings?page=hotkeys");
  const modal = page.getByRole("dialog");
  const picker = modal.getByRole("combobox", { name: "Settings section" });
  await expect(picker).toHaveValue("hotkeys");
  await modal.getByText("Vim mode", { exact: true }).scrollIntoViewIfNeeded();
  await picker.selectOption({ label: "Extensions" });
  await expect(
    modal.getByRole("heading", { name: "Extensions" }),
  ).toBeInViewport();
  const tasks = modal
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "Tasks", exact: true }) });
  await tasks.getByRole("button", { name: "Settings" }).click();
  await expect(
    modal.getByRole("heading", { name: "Tasks", exact: true }),
  ).toBeInViewport();
  await expect(picker).toHaveValue("extension:vault.tasks");
  await picker.selectOption({ label: "Editor" });
  await expect(
    modal.getByRole("switch", { name: "Line numbers" }),
  ).toBeInViewport();
  expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(page.locator('[data-tab-strip] a[href^="/dashboard/settings"]')).toHaveCount(1);
});
