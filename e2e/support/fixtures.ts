import { readFileSync } from "node:fs";

import { test as base, expect, type Page } from "@playwright/test";
import postgres from "postgres";

/** `.env.local` (or the environment) for the local database. */
function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(".env.local", "utf8");
  const line = env.split(/\r?\n/).find((entry) => entry.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL is not set and not in .env.local");
  return line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

const sql = postgres(databaseUrl(), { max: 2, onnotice: () => {} });

async function devOwnerId() {
  const [row] = await sql<{ id: string }[]>`select id from users where email = 'dev.owner@vault.local' limit 1`;
  if (!row) throw new Error("No dev owner yet: the global setup signs in with dev login, which creates it.");
  return row.id;
}

type Seeding = {
  /**
   * A new document for this test (title prefixed "E2E "), removed afterwards.
   * `folderId` files it in a seeded folder; `rawTitle` keeps the title as given
   * (a folder's `.template`).
   */
  seedDoc: (title: string, markdown: string, options?: { folderId?: string; rawTitle?: boolean }) => Promise<string>;
  /**
   * A new folder for this test (name prefixed "E2E "), removed afterwards with
   * its subfolders and every document filed in them.
   */
  seedFolder: (name: string, parentId?: string) => Promise<string>;
  /** The folder a document is filed in now; null at the root. */
  documentFolder: (id: string) => Promise<string | null>;
  /** The document's stored Markdown (what the collab server last saved). */
  storedMarkdown: (id: string) => Promise<string>;
  /** Turns the Tasks extension on or off for the dev owner; restored afterwards. */
  setTasks: (enabled: boolean) => Promise<void>;
  /**
   * Turns an extension on or off for the dev owner, with these settings;
   * the previous row (or its absence) is restored afterwards.
   */
  setExtension: (extensionId: string, enabled: boolean, settings?: Record<string, unknown>) => Promise<void>;
};

export const test = base.extend<Seeding>({
  // Playwright fixtures are `({ … }, provide)`: the empty pattern is its contract.
  seedDoc: async ({}, provide) => {
    const created: string[] = [];
    const owner = await devOwnerId();
    await provide(async (title, markdown, options = {}) => {
      const [row] = await sql<{ id: string }[]>`
        insert into documents (owner_id, title, markdown, folder_id)
        values (${owner}, ${options.rawTitle ? title : `E2E ${title}`}, ${markdown}, ${options.folderId ?? null})
        returning id`;
      created.push(row.id);
      return row.id;
    });
    if (created.length) await sql`delete from documents where id in ${sql(created)}`;
  },
  seedFolder: async ({}, provide) => {
    const created: string[] = [];
    const owner = await devOwnerId();
    await provide(async (name, parentId) => {
      const [row] = await sql<{ id: string }[]>`
        insert into folders (owner_id, name, parent_id) values (${owner}, ${`E2E ${name}`}, ${parentId ?? null}) returning id`;
      created.push(row.id);
      return row.id;
    });
    if (created.length) {
      // Documents the test made through the UI in these folders go with them.
      await sql`delete from documents where folder_id in ${sql(created)}`;
      await sql`delete from folders where id in ${sql(created)}`;
    }
  },
  documentFolder: async ({}, provide) => {
    await provide(async (id) => {
      const [row] = await sql<{ folderId: string | null }[]>`select folder_id as "folderId" from documents where id = ${id}`;
      return row?.folderId ?? null;
    });
  },
  setTasks: async ({}, provide) => {
    const owner = await devOwnerId();
    const [before] = await sql<{ enabled: boolean }[]>`
      select enabled from user_extension_settings where user_id = ${owner} and extension_id = 'vault.tasks'`;
    await provide(async (enabled) => {
      await sql`
        insert into user_extension_settings (user_id, extension_id, enabled)
        values (${owner}, 'vault.tasks', ${enabled})
        on conflict (user_id, extension_id) do update set enabled = ${enabled}`;
    });
    if (before) {
      await sql`update user_extension_settings set enabled = ${before.enabled}
        where user_id = ${owner} and extension_id = 'vault.tasks'`;
    } else {
      await sql`delete from user_extension_settings where user_id = ${owner} and extension_id = 'vault.tasks'`;
    }
  },
  setExtension: async ({}, provide) => {
    const owner = await devOwnerId();
    const saved = new Map<string, { enabled: boolean; settings: Record<string, unknown> } | null>();
    await provide(async (extensionId, enabled, settings = {}) => {
      if (!saved.has(extensionId)) {
        const [before] = await sql<{ enabled: boolean; settings: Record<string, unknown> }[]>`
          select enabled, settings from user_extension_settings where user_id = ${owner} and extension_id = ${extensionId}`;
        saved.set(extensionId, before ?? null);
      }
      await sql`
        insert into user_extension_settings (user_id, extension_id, enabled, settings)
        values (${owner}, ${extensionId}, ${enabled}, ${sql.json(settings as never)})
        on conflict (user_id, extension_id) do update set enabled = ${enabled}, settings = ${sql.json(settings as never)}`;
    });
    for (const [extensionId, before] of saved) {
      if (before) {
        await sql`update user_extension_settings set enabled = ${before.enabled}, settings = ${sql.json(before.settings as never)}
          where user_id = ${owner} and extension_id = ${extensionId}`;
      } else {
        await sql`delete from user_extension_settings where user_id = ${owner} and extension_id = ${extensionId}`;
      }
    }
  },
  storedMarkdown: async ({}, provide) => {
    await provide(async (id) => {
      const [row] = await sql<{ markdown: string }[]>`select markdown from documents where id = ${id}`;
      return row?.markdown ?? "";
    });
  },
});

export { expect };

/**
 * Sends a live notice as the server's publish helpers do (`publishLiveEvent`,
 * docs/29_LIVE_UPDATES_PLAN.md): for a test that wrote the database directly.
 */
export async function notifyLive(topic: string, ids: string[], users?: string[]) {
  await sql`select pg_notify('vault_events', ${JSON.stringify({ t: topic, i: ids, ...(users ? { u: users } : {}) })})`;
}

/** Opens `path` and waits until the page's live stream is connected. */
export async function gotoLive(page: Page, path: string) {
  const stream = page.waitForResponse((response) => response.url().endsWith("/api/events"), {
    timeout: 180_000,
  });
  await page.goto(path, { waitUntil: "domcontentloaded", timeout: 180_000 });
  expect((await stream).status()).toBe(200);
  // The server starts LISTENing when the first stream subscribes.
  await page.waitForTimeout(1000);
}

/** Opens a document and waits for its editor (or board) to be ready. */
export async function openDoc(page: Page, id: string, ready = ".cm-content") {
  await page.goto(`/docs/${id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(ready);
  // The collaborative editor replaces the local one once the room syncs.
  await page.waitForTimeout(1000);
}

/** CodeMirror's own document text. */
export function editorText(page: Page) {
  return page.evaluate(() => {
    const content = document.querySelector(".cm-content") as (HTMLElement & { cmTile?: { root?: { view?: { state: { doc: { toString(): string } } } } } }) | null;
    return content?.cmTile?.root?.view?.state.doc.toString() ?? "";
  });
}

type ViewLike = {
  focus(): void;
  dispatch(spec: unknown): void;
  state: { selection: { main: { anchor: number; head: number; from: number; to: number } }; sliceDoc(from: number, to: number): string };
};
type WithView = HTMLElement & { cmTile: { root: { view: ViewLike } } };

export function selection(page: Page) {
  return page.evaluate(() => {
    const { anchor, head, from, to } = (document.querySelector(".cm-content") as WithView).cmTile.root.view.state.selection.main;
    return { anchor, head, from, to };
  });
}

export function selectedText(page: Page) {
  return page.evaluate(() => {
    const state = (document.querySelector(".cm-content") as WithView).cmTile.root.view.state;
    return state.sliceDoc(state.selection.main.from, state.selection.main.to);
  });
}

/** Puts the caret (or a selection) at document offsets and focuses the editor. */
export function setCaret(page: Page, anchor: number, head = anchor) {
  return page.evaluate(
    ([a, h]) => {
      const view = (document.querySelector(".cm-content") as WithView).cmTile.root.view;
      view.focus();
      view.dispatch({ selection: { anchor: a, head: h }, scrollIntoView: true });
    },
    [anchor, head],
  );
}

/** The document's line containing `needle`. */
export async function lineWith(page: Page, needle: string) {
  return (await editorText(page)).split("\n").find((line) => line.includes(needle)) ?? null;
}
