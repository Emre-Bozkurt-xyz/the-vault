import type { Page } from "@playwright/test";

import { editorText, expect, openDoc, sql, stored, test } from "./support/fixtures";

/**
 * Collaboration hardening (docs/28_COLLAB_HARDENING_PLAN.md) with two real
 * users on one document: the worker's user (the suite's session) and the
 * worker's collaborator (`collaboratorPage`, in its own browser context).
 *
 * - Removing the collaborator's access ends their live session within
 *   seconds: their editor turns read-only with a notice, they drop out of the
 *   owner's presence list, and nothing they type afterwards reaches the owner.
 * - A hidden page (tray, minimized, background tab) steps out of presence after
 *   the grace period and comes back as soon as it is visible again.
 */

const presence = (page: Page) => page.getByLabel("2 people in this document");

/** Grants the collaborator edit access and opens the document on both sides. */
async function openTogether(page: Page, collaboratorPage: Page, id: string, collaboratorId: string) {
  await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaboratorId}, 'editor')`;
  await Promise.all([openDoc(page, id), openDoc(collaboratorPage, id)]);
  await expect(presence(page)).toBeVisible();
}

test("removing a collaborator ends their live session", async ({ page, collaborator, collaboratorPage, seedDoc }) => {
  const id = await seedDoc("Collab access", "# Shared\n\nStart\n");
  await openTogether(page, collaboratorPage, id, collaborator.id);

  // Live editing works both ways before the change.
  await collaboratorPage.locator(".cm-content").click();
  await collaboratorPage.keyboard.press("Control+End");
  await collaboratorPage.keyboard.type(" from collaborator");
  await expect(page.locator(".cm-content")).toContainText("from collaborator");

  // What removeCollaboratorAction does: delete the grant, then tell the
  // collaboration server (server/collab-access-events.ts).
  await sql`delete from document_permissions where document_id = ${id} and user_id = ${collaborator.id}`;
  await sql`select pg_notify('vault_collab_access', ${JSON.stringify({ d: id })})`;

  // The editor's banner (a toast says the same).
  await expect(
    collaboratorPage.getByRole("alert").filter({ hasText: "The editor is read-only now" }),
  ).toContainText("edit access to this document was removed", { timeout: 10_000 });
  await expect(collaboratorPage.locator(".cm-content")).toHaveAttribute("contenteditable", "false");
  await expect(presence(page)).toBeHidden({ timeout: 10_000 });

  // Typing after the cut-off reaches no one. The socket is closed and the
  // editor read-only by now, so this only has to outlast a round trip.
  await collaboratorPage.locator(".cm-content").click();
  await collaboratorPage.keyboard.type(" too late");
  await page.waitForTimeout(500);
  await expect(page.locator(".cm-content")).not.toContainText("too late");
});

test("a hidden page steps out of presence and comes back when visible", async ({
  page,
  collaborator,
  collaboratorPage,
  seedDoc,
}) => {
  // Sits through the real 30 s grace period (`PRESENCE_HIDDEN_GRACE_MS`).
  test.setTimeout(120_000);
  const id = await seedDoc("Collab presence", "# Presence\n");
  await openTogether(page, collaboratorPage, id, collaborator.id);

  const setVisibility = (state: "hidden" | "visible") =>
    collaboratorPage.evaluate((value) => {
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
});

test("undo takes back only your own edits, never a collaborator's", async ({
  page,
  collaborator,
  collaboratorPage,
  seedDoc,
  storedMarkdown,
}) => {
  const id = await seedDoc("Collab undo", "# Undo\n\nFirst paragraph.\n\nTail.\n");
  await openTogether(page, collaboratorPage, id, collaborator.id);

  // The owner types at the end; then the collaborator types in another paragraph.
  await page.locator(".cm-line", { hasText: "Tail." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" OWNER");
  // Document text: remote cursor labels sit inside the rendered text.
  await expect.poll(() => editorText(collaboratorPage)).toContain("Tail. OWNER");
  await collaboratorPage.locator(".cm-line", { hasText: "First paragraph." }).click();
  await collaboratorPage.keyboard.press("Home");
  await collaboratorPage.keyboard.type("REMOTE ");
  await expect.poll(() => editorText(page)).toContain("REMOTE First paragraph.");

  // Ctrl+Z on the owner's side removes the owner's text, not the collaborator's.
  await page.keyboard.press("Control+z");
  await expect.poll(() => editorText(page)).not.toContain("OWNER");
  expect(await editorText(page)).toContain("REMOTE First paragraph.");
  await expect.poll(() => editorText(collaboratorPage)).not.toContain("OWNER");

  // And redo brings it back: Ctrl+Shift+Z, sent as a real keyboard does (an
  // uppercase Z; "Control+Shift+z" would send a lowercase z, read as Ctrl+Z).
  await page.keyboard.press("Control+Shift+KeyZ");
  await expect.poll(() => editorText(page)).toContain("Tail. OWNER");
  await stored(() => storedMarkdown(id)).toContain("REMOTE First paragraph.");
  await stored(() => storedMarkdown(id)).toContain("Tail. OWNER");
});

test("a collaborator inside a rendered table shows on the table", async ({
  page,
  collaborator,
  collaboratorPage,
  seedDoc,
}) => {
  const id = await seedDoc(
    "Collab table cursor",
    "# Table\n\nIntro.\n\n| Name | Value |\n| ---- | ----- |\n| a    | 1     |\n\nOutro.\n",
  );
  await openTogether(page, collaboratorPage, id, collaborator.id);
  const table = page.locator(".cm-content [data-live-block=table]");
  await expect(table).not.toHaveClass(/vault-cm-remote-presence/);

  // The collaborator opens the table's source and types in a cell.
  const cell = collaboratorPage.locator(".cm-content [data-live-block=table] td", { hasText: "1" }).first();
  const box = (await cell.boundingBox())!;
  await collaboratorPage.mouse.dblclick(box.x + 18, box.y + box.height / 2);
  await collaboratorPage.keyboard.type("2");
  await expect.poll(() => editorText(page)).toContain("12");

  // The owner still sees the table rendered, ringed and named.
  await expect(table).toHaveClass(/vault-cm-remote-presence/);
  await expect(table).toHaveAttribute("data-remote-name", /collaborator/i);

  // Leaving the table clears it.
  await collaboratorPage.locator(".cm-line", { hasText: "Outro." }).click();
  await expect(table).not.toHaveClass(/vault-cm-remote-presence/);
});
