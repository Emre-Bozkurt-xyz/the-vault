import { editorText, expect, selection, test } from "./support/fixtures";

/**
 * Folder templates and the folder picker (docs/31_FOLDER_TEMPLATES_PLAN.md,
 * docs/reference/workspace-ui.md): the picker's popover inside the New
 * document dialog, a document made from a folder's `.template` with its macros
 * filled and the caret at `{{cursor}}`, and the Files panel's "Move to…".
 */

const template = "Back to [[E2E Food]]\n\n# {{title}}\n\n{{cursor}}\n\nMade {{date:YYYY}} in {{folder}}\n";

test("a new document starts from the chosen folder's template, with the caret at {{cursor}}", async ({
  page,
  seedDoc,
  seedFolder,
}) => {
  const food = await seedFolder("Food");
  await seedFolder("Marinades", food);
  await seedDoc(".template", template, { folderId: food, rawTitle: true });

  await page.goto("/workspace", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "New document" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New document" });
  await expect(dialog).toBeVisible();

  // The picker opens above the dialog; fuzzy search finds the subfolder.
  await dialog.getByRole("button", { name: "Folder" }).click();
  const search = page.getByRole("combobox", { name: "Search folders" });
  await expect(search).toBeFocused();
  await search.fill("e2e mar");
  await expect(page.getByRole("option", { name: /E2E Marinades/ })).toBeVisible();
  await search.press("Enter");
  await expect(search).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Folder" })).toContainText("E2E Marinades");

  // Food's template is inherited by Marinades and picked for it.
  await expect(dialog.getByRole("radio", { name: /E2E Food template/ })).toHaveAttribute("aria-checked", "true");

  await dialog.getByRole("textbox", { name: "Title" }).fill("E2E Chimichurri");
  await dialog.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(/\/docs\//, { timeout: 180_000 });
  await page.waitForSelector(".cm-content");

  const head = "Back to [[E2E Food]]\n\n# E2E Chimichurri\n\n";
  const expected = `${head}\n\nMade ${new Date().getFullYear()} in E2E Marinades\n`;
  await expect.poll(() => editorText(page), { timeout: 30_000 }).toBe(expected);
  await expect.poll(async () => (await selection(page)).head, { timeout: 30_000 }).toBe(head.length);
  await expect(page.locator(".cm-content")).toBeFocused();
});

test("Escape in the picker clears the search, then closes only the popover", async ({ page, seedFolder }) => {
  await seedFolder("Food");

  await page.goto("/workspace", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "New document" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New document" });
  await dialog.getByRole("button", { name: "Folder" }).click();
  const search = page.getByRole("combobox", { name: "Search folders" });

  await search.fill("zzzz");
  await expect(page.getByText("No folders match")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(page.getByRole("treeitem", { name: "E2E Food" })).toBeVisible();

  // With nothing typed, Escape closes the popover and leaves the dialog open.
  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(dialog).toBeVisible();
});

test("Move to… files a document through the folder picker", async ({ page, seedDoc, seedFolder, documentFolder }) => {
  const food = await seedFolder("Food");
  const doc = await seedDoc("Mover", "Text.\n");

  await page.goto("/workspace", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: "E2E Mover" }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  const move = page.getByRole("dialog");
  await expect(move.getByRole("heading", { name: /Move .E2E Mover./ })).toBeVisible();
  await expect(move.getByText("Already here.")).toBeVisible();
  await move.getByRole("treeitem", { name: "E2E Food" }).click();
  await expect(move.getByText("Into E2E Food")).toBeVisible();
  await move.getByRole("button", { name: "Move here" }).click();
  await expect(move).toBeHidden();
  await expect.poll(() => documentFolder(doc), { timeout: 15_000 }).toBe(food);
});
