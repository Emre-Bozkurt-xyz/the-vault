import { readFileSync } from "node:fs";

import type { Browser, Page } from "@playwright/test";
import postgres from "postgres";

import { editorText, expect, openDoc, test } from "./support/fixtures";

/**
 * Collaboration hardening (docs/28_COLLAB_HARDENING_PLAN.md) with two real
 * users on one document: the dev owner (the suite's session) and the dev
 * collaborator (signed in here, in its own browser context).
 *
 * - Removing the collaborator's access ends their live session within
 *   seconds: their editor turns read-only with a notice, they drop out of the
 *   owner's presence list, and nothing they type afterwards reaches the owner.
 * - A hidden page (tray, minimized, background tab) steps out of presence after
 *   the grace period and comes back as soon as it is visible again.
 */

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const line = readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL is not set and not in .env.local");
  return line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

const sql = postgres(databaseUrl(), { max: 2, onnotice: () => {} });

test.afterAll(async () => {
  await sql.end({ timeout: 5 });
});

/** A page signed in as the dev collaborator, and that user's id. */
async function signInCollaborator(browser: Browser) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/login", { timeout: 180_000 });
  await page.getByRole("button", { name: "Dev collaborator" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 180_000 });
  const [row] = await sql<{ id: string }[]>`select id from users where email = 'dev.collaborator@vault.local'`;
  return { context, page, userId: row.id };
}

const presence = (page: Page) => page.getByLabel("2 people in this document");

test("removing a collaborator ends their live session", async ({ page, browser, seedDoc }) => {
  test.slow();
  const id = await seedDoc("Collab access", "# Shared\n\nStart\n");
  const collaborator = await signInCollaborator(browser);
  try {
    await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaborator.userId}, 'editor')`;

    await openDoc(page, id);
    await openDoc(collaborator.page, id);
    await expect(presence(page)).toBeVisible();

    // Live editing works both ways before the change.
    await collaborator.page.locator(".cm-content").click();
    await collaborator.page.keyboard.press("Control+End");
    await collaborator.page.keyboard.type(" from collaborator");
    await expect(page.locator(".cm-content")).toContainText("from collaborator");

    // What removeCollaboratorAction does: delete the grant, then tell the
    // collaboration server (server/collab-access-events.ts).
    await sql`delete from document_permissions where document_id = ${id} and user_id = ${collaborator.userId}`;
    await sql`select pg_notify('vault_collab_access', ${JSON.stringify({ d: id })})`;

    // The editor's banner (a toast says the same).
    await expect(
      collaborator.page.getByRole("alert").filter({ hasText: "The editor is read-only now" }),
    ).toContainText("edit access to this document was removed", { timeout: 10_000 });
    await expect(collaborator.page.locator(".cm-content")).toHaveAttribute("contenteditable", "false");
    await expect(presence(page)).toBeHidden({ timeout: 10_000 });

    // Typing after the cut-off reaches no one.
    await collaborator.page.locator(".cm-content").click();
    await collaborator.page.keyboard.type(" too late");
    await page.waitForTimeout(2000);
    await expect(page.locator(".cm-content")).not.toContainText("too late");
  } finally {
    await collaborator.context.close();
  }
});

test("a hidden page steps out of presence and comes back when visible", async ({ page, browser, seedDoc }) => {
  test.slow();
  const id = await seedDoc("Collab presence", "# Presence\n");
  const collaborator = await signInCollaborator(browser);
  try {
    await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaborator.userId}, 'editor')`;
    await openDoc(page, id);
    await openDoc(collaborator.page, id);
    await expect(presence(page)).toBeVisible();

    const setVisibility = (state: "hidden" | "visible") =>
      collaborator.page.evaluate((value) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);

    // Hidden (the desktop app in the tray): gone right after the 30 s grace period.
    await setVisibility("hidden");
    await page.waitForTimeout(5_000);
    await expect(presence(page)).toBeVisible();
    // Within the grace period plus a little: not the 30 s staleness timeout on top.
    await expect(presence(page)).toBeHidden({ timeout: 30_000 });

    // Back in front: present again straight away.
    await setVisibility("visible");
    await expect(presence(page)).toBeVisible({ timeout: 10_000 });
  } finally {
    await collaborator.context.close();
  }
});

test("undo takes back only your own edits, never a collaborator's", async ({ page, browser, seedDoc, storedMarkdown }) => {
  test.slow();
  const id = await seedDoc("Collab undo", "# Undo\n\nFirst paragraph.\n\nTail.\n");
  const collaborator = await signInCollaborator(browser);
  try {
    await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaborator.userId}, 'editor')`;
    await openDoc(page, id);
    await openDoc(collaborator.page, id);
    await expect(presence(page)).toBeVisible();

    // The owner types at the end; then the collaborator types in another paragraph.
    await page.locator(".cm-line", { hasText: "Tail." }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" OWNER");
    // Document text: remote cursor labels sit inside the rendered text.
    await expect.poll(() => editorText(collaborator.page)).toContain("Tail. OWNER");
    await collaborator.page.locator(".cm-line", { hasText: "First paragraph." }).click();
    await collaborator.page.keyboard.press("Home");
    await collaborator.page.keyboard.type("REMOTE ");
    await expect.poll(() => editorText(page)).toContain("REMOTE First paragraph.");

    // Ctrl+Z on the owner's side removes the owner's text, not the collaborator's.
    await page.keyboard.press("Control+z");
    await expect.poll(() => editorText(page)).not.toContain("OWNER");
    expect(await editorText(page)).toContain("REMOTE First paragraph.");
    await expect.poll(() => editorText(collaborator.page)).not.toContain("OWNER");

    // And redo brings it back: Ctrl+Shift+Z, sent as a real keyboard does (an
    // uppercase Z; "Control+Shift+z" would send a lowercase z, read as Ctrl+Z).
    await page.keyboard.press("Control+Shift+KeyZ");
    await expect.poll(() => editorText(page)).toContain("Tail. OWNER");
    await expect.poll(() => storedMarkdown(id), { timeout: 15_000 }).toContain("REMOTE First paragraph.");
    await expect.poll(() => storedMarkdown(id), { timeout: 15_000 }).toContain("Tail. OWNER");
  } finally {
    await collaborator.context.close();
  }
});

test("a collaborator inside a rendered table shows on the table", async ({ page, browser, seedDoc }) => {
  test.slow();
  const id = await seedDoc(
    "Collab table cursor",
    "# Table\n\nIntro.\n\n| Name | Value |\n| ---- | ----- |\n| a    | 1     |\n\nOutro.\n",
  );
  const collaborator = await signInCollaborator(browser);
  try {
    await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaborator.userId}, 'editor')`;
    await openDoc(page, id);
    await openDoc(collaborator.page, id);
    await expect(presence(page)).toBeVisible();
    const table = page.locator(".cm-content [data-live-block=table]");
    await expect(table).not.toHaveClass(/vault-cm-remote-presence/);

    // The collaborator opens the table's source and types in a cell.
    const cell = collaborator.page.locator(".cm-content [data-live-block=table] td", { hasText: "1" }).first();
    const box = (await cell.boundingBox())!;
    await collaborator.page.mouse.dblclick(box.x + 18, box.y + box.height / 2);
    await collaborator.page.keyboard.type("2");
    await expect.poll(() => editorText(page)).toContain("12");

    // The owner still sees the table rendered, ringed and named.
    await expect(table).toHaveClass(/vault-cm-remote-presence/);
    await expect(table).toHaveAttribute("data-remote-name", /collaborator/i);

    // Leaving the table clears it.
    await collaborator.page.locator(".cm-line", { hasText: "Outro." }).click();
    await expect(table).not.toHaveClass(/vault-cm-remote-presence/);
  } finally {
    await collaborator.context.close();
  }
});
