import { test as base, expect, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { sql } from "./db";
import { createUser, deleteUsers, sessionState, type E2EUser } from "./users";

/**
 * The suite's fixtures and helpers. Every worker process has a user of its
 * own (`owner`), made straight in the database with a session, and every
 * page is signed in as that user; nothing signs in through the login page.
 * So tests in different workers, and different runs on the same stack, never
 * share an account. Rules for specs:
 *
 * - import `test`, `expect` and `sql` from here (or `./snippets`); never
 *   create a Postgres pool, never call `sql.end()`;
 * - never look a user up by email: use `owner` and `collaborator`;
 * - a second signed-in browser is `collaboratorPage`, or a context made with
 *   `sessionState(user, baseURL)`.
 */

export { sql };
export { sessionState, type E2EUser };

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
  /** Turns the Tasks extension on or off for the worker's user; restored afterwards. */
  setTasks: (enabled: boolean) => Promise<void>;
  /**
   * Turns an extension on or off for the worker's user, with these settings;
   * the previous row (or its absence) is restored afterwards.
   */
  setExtension: (extensionId: string, enabled: boolean, settings?: Record<string, unknown>) => Promise<void>;
  /** A page in its own browser context, signed in as `collaborator`; closed afterwards. */
  collaboratorPage: Page;
  /**
   * Reuses this worker's already-synced Live editor page and replaces its
   * buffer with `markdown` in place (~25 ms instead of a full page reload).
   * For pure desktop Live-mode editing tests that stay on one document without
   * custom extension/snippet settings, Undo checks (Yjs UndoManager is shared
   * across resets), or initial-load checks.
   */
  openLive: (markdown: string) => Promise<Page>;
};

type LiveEditorSlot = {
  prepare: (markdown: string) => Promise<Page>;
  currentPage: () => Page | null;
  markDirty: () => void;
};

type WorkerUsers = {
  /** This worker's user: every page is signed in as them, and they own what the fixtures seed. */
  owner: E2EUser;
  /** This worker's second user (name "E2E Collaborator N"), made on first use. Shares nothing until a test grants it. */
  collaborator: E2EUser;
  /** Worker-scoped reusable Live editor page backing `openLive`. */
  _liveEditor: LiveEditorSlot;
};

export const test = base.extend<Seeding, WorkerUsers>({
  // Playwright fixtures are `({ … }, provide)`: the empty pattern is its contract.
  owner: [
    async ({}, provide, workerInfo) => {
      const user = await createUser("owner", `E2E Owner ${workerInfo.parallelIndex + 1}`);
      await provide(user);
      await deleteUsers([user.id]);
    },
    { scope: "worker" },
  ],
  collaborator: [
    async ({}, provide, workerInfo) => {
      const user = await createUser("collaborator", `E2E Collaborator ${workerInfo.parallelIndex + 1}`);
      await provide(user);
      await deleteUsers([user.id]);
    },
    { scope: "worker" },
  ],
  _liveEditor: [
    async ({ browser, owner }, provide, workerInfo) => {
      const baseURL = workerInfo.project.use.baseURL ?? "http://localhost:3000";
      const viewport = workerInfo.project.use.viewport ?? { width: 1440, height: 900 };
      const state: {
        context: BrowserContext | null;
        page: Page | null;
        docId: string | null;
        dirty: boolean;
      } = { context: null, page: null, docId: null, dirty: true };

      const slot: LiveEditorSlot = {
        currentPage: () => state.page,
        markDirty: () => {
          state.dirty = true;
        },
        prepare: async (markdown: string) => {
          if (!state.docId) {
            const [row] = await sql<{ id: string }[]>`
              insert into documents (owner_id, title, markdown)
              values (${owner.id}, 'E2E Live scratch', '')
              returning id`;
            state.docId = row.id;
          }
          if (state.dirty && state.context) {
            // Discard the whole context after a failure so stuck modifier keys,
            // route interceptors or resized viewports never leak to the next test.
            await state.context.close().catch(() => undefined);
            state.context = null;
            state.page = null;
          }
          if (!state.context || !state.page || state.page.isClosed()) {
            const { hasTouch, isMobile, userAgent } = workerInfo.project.use;
            state.context = await browser.newContext({
              baseURL,
              viewport,
              hasTouch,
              isMobile,
              userAgent,
              storageState: sessionState(owner, baseURL),
              permissions: ["clipboard-read", "clipboard-write"],
            });
            state.page = await state.context.newPage();
            state.dirty = true;
          }
          const page = state.page;
          const synced =
            !state.dirty &&
            page.url().includes(`/docs/${state.docId}`) &&
            (await page.locator('[data-collab="synced"] .cm-content').count()) > 0;
          if (!synced) {
            await openDoc(page, state.docId);
            state.dirty = false;
          }
          // Reset Chromium's 500 ms multi-click sequence so back-to-back tests
          // clicking the same coordinates never synthesize `event.detail >= 2`,
          // then park the pointer away from the editor and dismiss menus/dialogs.
          await page.mouse.click(viewport.width - 2, viewport.height - 2);
          await page.mouse.move(0, 0);
          if ((await page.locator('.cm-tooltip, [role="dialog"]').count()) > 0) {
            await page.keyboard.press("Escape");
          }
          // Clear through an empty buffer first so `liveRevealField` drops every
          // reveal point, then load `markdown` with the caret at 0.
          await page.evaluate((nextMarkdown) => {
            const content = document.querySelector(".cm-content") as
              | (HTMLElement & {
                  cmTile?: {
                    root?: {
                      view?: {
                        state: { doc: { length: number } };
                        dispatch(spec: unknown): void;
                        requestMeasure?: () => void;
                      };
                    };
                  };
                })
              | null;
            const view = content?.cmTile?.root?.view;
            if (!view) throw new Error("CodeMirror view not ready for openLive");
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: "" },
              selection: { anchor: 0 },
            });
            view.dispatch({
              changes: { from: 0, to: 0, insert: nextMarkdown },
              selection: { anchor: 0 },
            });
            for (const scroller of document.querySelectorAll("main, .cm-scroller")) {
              scroller.scrollTop = 0;
            }
          }, markdown);
          // Wait for React block-widget roots (`createRoot`) to paint and for
          // CodeMirror's height map (`lineBlockAt`) to match their DOM rects.
          // The first time a worker renders a new block source, `knownBlockHeight`
          // starts at 0 and CodeMirror can keep the empty-container height until
          // a fresh widget is mounted with the now-cached height.
          const heightMapOk = await page.evaluate(
            () =>
              new Promise<boolean>((resolve) => {
                type ViewMeasure = {
                  documentTop: number;
                  posAtDOM(node: Node): number;
                  lineBlockAt(pos: number): { top: number; bottom: number };
                  requestMeasure?: () => void;
                };
                const content = document.querySelector(".cm-content") as
                  | (HTMLElement & { cmTile?: { root?: { view?: ViewMeasure } } })
                  | null;
                let last = "";
                let stable = 0;
                let tries = 0;
                const check = () => {
                  const view = content?.cmTile?.root?.view;
                  const blocks = [...document.querySelectorAll("[data-live-block]")];
                  const painted = blocks.every((block) => block.childElementCount > 0 && block.getBoundingClientRect().height > 0);
                  const rect = content?.getBoundingClientRect();
                  const key = `${Math.round(rect?.height ?? 0)}:${blocks.map((b) => Math.round(b.getBoundingClientRect().height)).join(",")}`;
                  if (painted && key === last) {
                    stable += 1;
                    if (stable >= 2) {
                      const matches =
                        !view ||
                        blocks.every((block) => {
                          try {
                            const lb = view.lineBlockAt(view.posAtDOM(block));
                            return Math.abs(block.getBoundingClientRect().bottom - view.documentTop - lb.bottom) < 5;
                          } catch {
                            return false;
                          }
                        });
                      return resolve(matches);
                    }
                  } else {
                    stable = 0;
                    last = key;
                    view?.requestMeasure?.();
                  }
                  if (++tries >= 25) return resolve(false);
                  requestAnimationFrame(check);
                };
                requestAnimationFrame(check);
              }),
          );
          if (!heightMapOk) {
            await page.evaluate((nextMarkdown) => {
              const content = document.querySelector(".cm-content") as
                | (HTMLElement & {
                    cmTile?: {
                      root?: {
                        view?: { state: { doc: { length: number } }; dispatch(spec: unknown): void };
                      };
                    };
                  })
                | null;
              const view = content?.cmTile?.root?.view;
              if (!view) return;
              view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "" }, selection: { anchor: 0 } });
              view.dispatch({ changes: { from: 0, to: 0, insert: nextMarkdown }, selection: { anchor: 0 } });
              for (const scroller of document.querySelectorAll("main, .cm-scroller")) scroller.scrollTop = 0;
            }, markdown);
            await frames(page, 2);
          }
          return page;
        },
      };

      await provide(slot);
      if (state.context) await state.context.close().catch(() => undefined);
      if (state.docId) await sql`delete from documents where id = ${state.docId}`.catch(() => undefined);
    },
    { scope: "worker" },
  ],
  openLive: async ({ _liveEditor }, provide, testInfo) => {
    let used = false;
    await provide(async (markdown) => {
      used = true;
      return _liveEditor.prepare(markdown);
    });
    if (used && testInfo.status !== testInfo.expectedStatus) {
      const page = _liveEditor.currentPage();
      if (page && !page.isClosed()) {
        const body = await page.screenshot({ timeout: 5_000 }).catch(() => null);
        if (body) await testInfo.attach("screenshot", { body, contentType: "image/png" });
      }
      _liveEditor.markDirty();
    }
  },
  // Signed in as the worker's user. `test.use({ storageState: … })` still
  // overrides it (the signed-out blocks).
  storageState: async ({ owner, baseURL }, provide) => {
    await provide(sessionState(owner, baseURL));
  },
  collaboratorPage: async ({ browser, collaborator, baseURL }, provide) => {
    const context = await browser.newContext({ storageState: sessionState(collaborator, baseURL) });
    await provide(await context.newPage());
    await context.close();
  },
  seedDoc: async ({ owner }, provide) => {
    const created: string[] = [];
    await provide(async (title, markdown, options = {}) => {
      const [row] = await sql<{ id: string }[]>`
        insert into documents (owner_id, title, markdown, folder_id)
        values (${owner.id}, ${options.rawTitle ? title : `E2E ${title}`}, ${markdown}, ${options.folderId ?? null})
        returning id`;
      created.push(row.id);
      return row.id;
    });
    if (created.length) await sql`delete from documents where id in ${sql(created)}`;
  },
  seedFolder: async ({ owner }, provide) => {
    const created: string[] = [];
    await provide(async (name, parentId) => {
      const [row] = await sql<{ id: string }[]>`
        insert into folders (owner_id, name, parent_id) values (${owner.id}, ${`E2E ${name}`}, ${parentId ?? null}) returning id`;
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
  setTasks: async ({ owner }, provide) => {
    const [before] = await sql<{ enabled: boolean }[]>`
      select enabled from user_extension_settings where user_id = ${owner.id} and extension_id = 'vault.tasks'`;
    await provide(async (enabled) => {
      await sql`
        insert into user_extension_settings (user_id, extension_id, enabled)
        values (${owner.id}, 'vault.tasks', ${enabled})
        on conflict (user_id, extension_id) do update set enabled = ${enabled}`;
    });
    if (before) {
      await sql`update user_extension_settings set enabled = ${before.enabled}
        where user_id = ${owner.id} and extension_id = 'vault.tasks'`;
    } else {
      await sql`delete from user_extension_settings where user_id = ${owner.id} and extension_id = 'vault.tasks'`;
    }
  },
  setExtension: async ({ owner }, provide) => {
    const saved = new Map<string, { enabled: boolean; settings: Record<string, unknown> } | null>();
    await provide(async (extensionId, enabled, settings = {}) => {
      if (!saved.has(extensionId)) {
        const [before] = await sql<{ enabled: boolean; settings: Record<string, unknown> }[]>`
          select enabled, settings from user_extension_settings where user_id = ${owner.id} and extension_id = ${extensionId}`;
        saved.set(extensionId, before ?? null);
      }
      await sql`
        insert into user_extension_settings (user_id, extension_id, enabled, settings)
        values (${owner.id}, ${extensionId}, ${enabled}, ${sql.json(settings as never)})
        on conflict (user_id, extension_id) do update set enabled = ${enabled}, settings = ${sql.json(settings as never)}`;
    });
    for (const [extensionId, before] of saved) {
      if (before) {
        await sql`update user_extension_settings set enabled = ${before.enabled}, settings = ${sql.json(before.settings as never)}
          where user_id = ${owner.id} and extension_id = ${extensionId}`;
      } else {
        await sql`delete from user_extension_settings where user_id = ${owner.id} and extension_id = ${extensionId}`;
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

/**
 * Opens `path` and waits until the page's live stream is connected. The
 * stream answers only once the server is LISTENing (`liveEventsListening`),
 * so a notice sent after this reaches the page.
 */
export async function gotoLive(page: Page, path: string) {
  const stream = page.waitForResponse((response) => response.url().endsWith("/api/events"));
  await page.goto(path, { waitUntil: "domcontentloaded" });
  expect((await stream).status()).toBe(200);
}

/**
 * Waits until the open document's editor is the final one: `ready` is on the
 * page, the room has synced (`data-collab` on the editor's wrapper, which
 * also proves the editor hydrated) and the collaborative editor that replaces
 * the local one has drawn `ready` again. A page with no editor (a viewer's
 * Read page) only waits for `ready`. Call it after `page.reload()`.
 */
export async function editorReady(page: Page, ready = ".cm-content") {
  await page.waitForSelector(ready);
  await expect(
    page.locator('[data-collab]:not([data-collab="synced"]):not([data-collab="off"])'),
    "The document's room never synced: is `npm run collab` running?",
  ).toHaveCount(0, { timeout: 30_000 });
  await page.waitForSelector(ready);
}

/** Opens a document and waits for its editor (or `ready`, e.g. a board's cards) to be final; see `editorReady`. */
export async function openDoc(page: Page, id: string, ready = ".cm-content") {
  await page.goto(`/docs/${id}`, { waitUntil: "domcontentloaded" });
  await editorReady(page, ready);
}

/** Presses Enter on the open completion menu once it shows `expected` selected and accepts keys. */
export async function acceptCompletion(page: Page, expected: string | RegExp) {
  // A menu whose source is still answering is "disabled": Enter would fall
  // through to a newline.
  const menu = page.locator(".cm-tooltip-autocomplete:not(.cm-tooltip-autocomplete-disabled)");
  await expect(menu.locator("li[aria-selected]")).toContainText(expected);
  // CodeMirror ignores Enter for 75 ms after the menu opens (`interactionDelay`),
  // and nothing on the page shows when that has passed.
  await page.waitForTimeout(80);
  await page.keyboard.press("Enter");
}

/** Resolves after `count` animation frames of the page: "the page has drawn what it was going to". */
export function frames(page: Page, count = 2) {
  return page.evaluate(
    (total) =>
      new Promise<void>((done) => {
        const step = (left: number) => (left > 0 ? requestAnimationFrame(() => step(left - 1)) : done());
        step(total);
      }),
    count,
  );
}

/** Resolves when every animation and transition on the element and inside it has finished (a sheet that slid in). */
export function settled(target: Locator) {
  return target.evaluate(async (element) => {
    await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)));
  });
}

/** The element's bounding box once it is the same on two consecutive reads (after a scroll or a re-measure). */
export async function stableBox(target: Locator) {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await target.boundingBox());
        const same = now !== "null" && now === last;
        last = now;
        return same;
      },
      { intervals: [16, 16, 32, 50] },
    )
    .toBe(true);
  return (await target.boundingBox())!;
}

/** Resolves when every started `<img>` on the page (skipping unloaded `loading="lazy"` off-screen ones) has finished loading. */
export async function allImagesDecoded(page: Page) {
  await page.waitForFunction(() => [...document.images].every((image) => !image.currentSrc || image.complete));
}

/** Opens the command palette with Ctrl+K, pressed again until the shortcut's handler exists (hydration). */
export async function openPalette(page: Page) {
  const input = page.getByPlaceholder("Search docs, assets, guides");
  await expect(async () => {
    if (!(await input.isVisible())) await page.keyboard.press("Control+k");
    await expect(input).toBeFocused({ timeout: 500 });
  }).toPass();
  return input;
}

/** `expect.poll` for stored Markdown, polled faster than the default: `await stored(() => storedMarkdown(id)).toContain("x")`. */
export function stored(read: () => Promise<string>) {
  return expect.poll(read, { timeout: 15_000, intervals: [100, 100, 200, 250] });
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
