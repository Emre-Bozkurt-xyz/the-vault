import type { BrowserContext, Page } from "@playwright/test";

import { expect, gotoLive, notifyLive, sql, test } from "./support/fixtures";

/**
 * Live updates (docs/29_LIVE_UPDATES_PLAN.md): an open workspace follows
 * changes made elsewhere without a reload. Each test writes the database the
 * way a server action does, then sends the same `vault_events` notice the
 * server's publish helpers send (`server/workspace-tree-live.ts`), so it covers
 * the listener, audience resolution, the SSE stream, the client bus and the
 * tree cache's fetch by id, end to end. The second user is the worker's
 * collaborator (`collaboratorPage`).
 */

/** Shows the Files panel, whatever layout the context would otherwise open with. */
async function showFiles(context: BrowserContext, baseURL: string | undefined) {
  await context.addCookies([
    {
      name: "vault.workspace.layout.v1",
      value: encodeURIComponent(JSON.stringify({ panelMode: "files", leftCollapsed: false })),
      url: baseURL ?? "http://localhost:3000",
    },
  ]);
}

/** Opens the dashboard with the Files panel and waits until its live stream is connected. */
async function openWorkspace(page: Page, baseURL: string | undefined) {
  await showFiles(page.context(), baseURL);
  await gotoLive(page, "/dashboard");
}

const fileRow = (page: Page, id: string) => page.locator(`aside a[href="/docs/${id}"]`);

test("the file tree follows creates, renames and deletes", async ({ page, baseURL, owner, seedDoc }) => {
  await openWorkspace(page, baseURL);

  const id = await seedDoc("Live tree", "# Live\n");
  await expect(fileRow(page, id)).toHaveCount(0);
  await notifyLive("docs", [id]);
  await expect(fileRow(page, id)).toContainText("E2E Live tree", { timeout: 10_000 });

  await sql`update documents set title = 'E2E Live tree renamed', updated_at = now() where id = ${id}`;
  await notifyLive("docs", [id]);
  await expect(fileRow(page, id)).toContainText("E2E Live tree renamed", { timeout: 10_000 });

  // A hard delete leaves no audience to resolve: the write names its readers.
  await sql`delete from documents where id = ${id}`;
  await notifyLive("docs", [id], [owner.id]);
  await expect(fileRow(page, id)).toHaveCount(0, { timeout: 10_000 });
});

test("sharing and unsharing reach the other user's tree", async ({ baseURL, collaborator, collaboratorPage, seedDoc }) => {
  const id = await seedDoc("Live share", "# Shared live\n");
  await openWorkspace(collaboratorPage, baseURL);
  await expect(fileRow(collaboratorPage, id)).toHaveCount(0);

  // The grant goes with the document when the test ends.
  await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaborator.id}, 'viewer')`;
  await notifyLive("docs", [id]);
  await expect(fileRow(collaboratorPage, id)).toContainText("E2E Live share", { timeout: 10_000 });

  // Revoking: after the delete the listener no longer counts the
  // collaborator in, so the write passes its audience from before.
  await sql`delete from document_permissions where document_id = ${id} and user_id = ${collaborator.id}`;
  await notifyLive("docs", [id], [collaborator.id]);
  await expect(fileRow(collaboratorPage, id)).toHaveCount(0, { timeout: 10_000 });
});

test("a notice for someone else's document reaches no one else", async ({ baseURL, collaboratorPage, seedDoc }) => {
  const id = await seedDoc("Live private", "# Private\n");
  await openWorkspace(collaboratorPage, baseURL);
  // A negative: long enough for the client's 250 ms burst window and the
  // refetch it would start.
  const items = collaboratorPage.waitForRequest((request) => request.url().includes("/api/workspace/items"), {
    timeout: 1_500,
  });
  await notifyLive("docs", [id]);
  await expect(items).rejects.toThrow();
  await expect(fileRow(collaboratorPage, id)).toHaveCount(0);
});
