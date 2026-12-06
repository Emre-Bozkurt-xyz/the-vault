import { readFileSync } from "node:fs";

import type { Browser, BrowserContext, Page } from "@playwright/test";
import postgres from "postgres";

import { expect, test } from "./support/fixtures";

/**
 * Live updates (docs/29_LIVE_UPDATES_PLAN.md): an open workspace follows
 * changes made elsewhere without a reload. Each test writes the database the
 * way a server action does, then sends the same `vault_events` notice the
 * server's publish helpers send (`server/workspace-tree-live.ts`), so it covers
 * the listener, audience resolution, the SSE stream, the client bus and the
 * tree cache's fetch by id, end to end.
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

/** What `publishLiveEvent` sends; `users` is the pre-write audience of a revoking write. */
async function notify(topic: string, ids: string[], users?: string[]) {
  await sql`select pg_notify('vault_events', ${JSON.stringify({ t: topic, i: ids, ...(users ? { u: users } : {}) })})`;
}

/** Shows the Files panel, whatever layout the suite's last test left behind. */
async function showFiles(context: BrowserContext) {
  await context.addCookies([
    {
      name: "vault.workspace.layout.v1",
      value: encodeURIComponent(JSON.stringify({ panelMode: "files", leftCollapsed: false })),
      url: "http://localhost:3000",
    },
  ]);
}

/** Opens the dashboard and waits until its live stream is connected. */
async function openWorkspace(page: Page) {
  const stream = page.waitForResponse((response) => response.url().endsWith("/api/events"), {
    timeout: 180_000,
  });
  await page.goto("/dashboard", { waitUntil: "domcontentloaded", timeout: 180_000 });
  expect((await stream).status()).toBe(200);
  // The server starts LISTENing when the first stream subscribes.
  await page.waitForTimeout(1000);
}

const fileRow = (page: Page, id: string) => page.locator(`aside a[href="/docs/${id}"]`);

async function signInCollaborator(browser: Browser) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/login", { timeout: 180_000 });
  await page.getByRole("button", { name: "Dev collaborator" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 180_000 });
  const [row] = await sql<{ id: string }[]>`select id from users where email = 'dev.collaborator@vault.local'`;
  await showFiles(context);
  return { context, page, userId: row.id };
}

test("the file tree follows creates, renames and deletes", async ({ page, seedDoc }) => {
  test.slow();
  await showFiles(page.context());
  await openWorkspace(page);

  const id = await seedDoc("Live tree", "# Live\n");
  await expect(fileRow(page, id)).toHaveCount(0);
  await notify("docs", [id]);
  await expect(fileRow(page, id)).toContainText("E2E Live tree", { timeout: 10_000 });

  await sql`update documents set title = 'E2E Live tree renamed', updated_at = now() where id = ${id}`;
  await notify("docs", [id]);
  await expect(fileRow(page, id)).toContainText("E2E Live tree renamed", { timeout: 10_000 });

  // A hard delete leaves no audience to resolve: the write names its readers.
  const [owner] = await sql<{ owner_id: string }[]>`select owner_id from documents where id = ${id}`;
  await sql`delete from documents where id = ${id}`;
  await notify("docs", [id], [owner.owner_id]);
  await expect(fileRow(page, id)).toHaveCount(0, { timeout: 10_000 });
});

test("sharing and unsharing reach the other user's tree", async ({ browser, seedDoc }) => {
  test.slow();
  const id = await seedDoc("Live share", "# Shared live\n");
  const collaborator = await signInCollaborator(browser);
  try {
    await openWorkspace(collaborator.page);
    await expect(fileRow(collaborator.page, id)).toHaveCount(0);

    await sql`insert into document_permissions (document_id, user_id, role) values (${id}, ${collaborator.userId}, 'viewer')`;
    await notify("docs", [id]);
    await expect(fileRow(collaborator.page, id)).toContainText("E2E Live share", { timeout: 10_000 });

    // Revoking: after the delete the listener no longer counts the
    // collaborator in, so the write passes its audience from before.
    await sql`delete from document_permissions where document_id = ${id} and user_id = ${collaborator.userId}`;
    await notify("docs", [id], [collaborator.userId]);
    await expect(fileRow(collaborator.page, id)).toHaveCount(0, { timeout: 10_000 });
  } finally {
    await sql`delete from document_permissions where document_id = ${id}`;
    await collaborator.context.close();
  }
});

test("a notice for someone else's document reaches no one else", async ({ browser, seedDoc }) => {
  test.slow();
  const id = await seedDoc("Live private", "# Private\n");
  const collaborator = await signInCollaborator(browser);
  try {
    await openWorkspace(collaborator.page);
    const items = collaborator.page.waitForRequest((request) => request.url().includes("/api/workspace/items"), {
      timeout: 3_000,
    });
    await notify("docs", [id]);
    await expect(items).rejects.toThrow();
    await expect(fileRow(collaborator.page, id)).toHaveCount(0);
  } finally {
    await collaborator.context.close();
  }
});
