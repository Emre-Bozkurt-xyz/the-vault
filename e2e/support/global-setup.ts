import { chromium, type FullConfig } from "@playwright/test";

import { sql } from "./db";
import { closeConnections, createUser, deleteUsers, sessionState, sweepDeadRuns } from "./users";

/**
 * Before any worker starts: checks the stack is up, removes what a crashed
 * run left behind, and compiles the routes the suite opens. Nobody signs in
 * here: each worker makes its own user (`./users`, `./fixtures`).
 */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL ?? "http://localhost:3000";
  try {
    const response = await fetch(`${baseURL}/api/health`);
    if (!response.ok) throw new Error(`health ${response.status}`);
  } catch (error) {
    throw new Error(
      `The e2e suite needs the local stack at ${baseURL} (npm run dev, npm run collab, Postgres): ${String(error)}`,
    );
  }

  try {
    const removed = await sweepDeadRuns();
    if (removed) console.log(`[e2e] removed ${removed} user(s) left by an earlier run`);
    if (process.env.E2E_WARMUP !== "0") await warmUp(baseURL);
  } finally {
    await closeConnections();
  }
}

/** Pages and the API routes they call; `:doc` is a seeded document. */
const WARM_ROUTES = [
  "/login",
  "/workspace",
  "/dashboard",
  "/dashboard/settings",
  "/docs",
  "/docs/:doc",
  "/tasks",
  "/assets",
  "/snippets",
  "/desktop/capture",
  "/desktop/connect",
  "/privacy",
  "/api/events",
  "/api/workspace/items",
  "/api/content/search?q=e2e",
  "/api/documents/wiki-links",
  "/api/auth/session",
];

const WARM_DOC = `# Warm-up

A paragraph with a [[link]] and **bold**.

- one
- [ ] two

| a | b |
| - | - |
| 1 | 2 |

> [!note] Callout
> Body.

\`\`\`js
const a = 1;
\`\`\`
`;

/**
 * `next dev` compiles a route on its first request, which takes seconds and,
 * with several workers asking for the same uncompiled route at once, long
 * enough to time tests out. So each route is requested once here, signed in,
 * a few at a time, and one document is opened in a real browser so the
 * editor's lazily loaded chunks are compiled too. Costs about a second on a
 * warm server. `E2E_WARMUP=0` skips it.
 */
async function warmUp(baseURL: string) {
  const started = Date.now();
  const user = await createUser("warmup", "E2E Warm-up");
  try {
    const [doc] = await sql<{ id: string }[]>`
      insert into documents (owner_id, title, markdown) values (${user.id}, 'E2E Warm-up', ${WARM_DOC}) returning id`;
    const state = sessionState(user, baseURL);
    const cookie = state.cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");

    const queue = WARM_ROUTES.map((route) => route.replace(":doc", doc.id));
    const visit = async () => {
      for (let route = queue.shift(); route; route = queue.shift()) {
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 170_000);
        try {
          // Headers are enough: the route compiled. (`/api/events` never ends.)
          const response = await fetch(`${baseURL}${route}`, { headers: { cookie }, redirect: "manual", signal: abort.signal });
          await response.body?.cancel().catch(() => undefined);
        } catch (error) {
          console.warn(`[e2e] warm-up of ${route} failed: ${String(error)}`);
        } finally {
          clearTimeout(timer);
        }
      }
    };
    // Concurrency 2 avoids spiking Turbopack worker memory on cold compiles.
    await Promise.all([visit(), visit()]);

    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ baseURL, storageState: state });
      const page = await context.newPage();
      await page.goto(`/docs/${doc.id}`, { waitUntil: "domcontentloaded", timeout: 170_000 });
      await page.waitForSelector('[data-collab="synced"] .cm-content', { timeout: 60_000 });
    } catch (error) {
      console.warn(`[e2e] warm-up could not open a document: ${String(error)}`);
    } finally {
      await browser.close();
    }
  } finally {
    await deleteUsers([user.id]);
  }
  console.log(`[e2e] warm-up took ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
