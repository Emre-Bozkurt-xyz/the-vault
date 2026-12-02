import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import postgres from "postgres";

/**
 * Desktop app sign-in (docs/04 "Desktop app sign-in", docs/27 §5): the browser
 * consent page, the code exchange the shell performs, and the login page's
 * desktop variant. The default project is signed in as the dev owner; the
 * exchange runs in a fresh, cookie-less request context like the shell's
 * webview, with the `Sec-Fetch-*` headers a native navigation sends. Sessions
 * the exchange creates, and the throwaway "other user", are deleted afterwards.
 */

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(".env.local", "utf8");
  const line = env.split(/\r?\n/).find((entry) => entry.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL is not set and not in .env.local");
  return line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

const signedOut = { cookies: [], origins: [] };
const createdSessions: string[] = [];

test.afterAll(async () => {
  if (createdSessions.length === 0) return;
  const sql = postgres(databaseUrl(), { max: 1, onnotice: () => {} });
  await sql`delete from sessions where session_token in ${sql(createdSessions)}`;
  await sql.end();
});

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function connectUrl(challenge: string, state: string, scheme = "vault-dev") {
  return `/desktop/connect?challenge=${challenge}&state=${state}&scheme=${scheme}`;
}

/** Approves on the consent page and returns the deep link from "Open Vault". */
async function approve(page: Page, challenge: string, state: string) {
  await page.goto(connectUrl(challenge, state), { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: /Sign in to the Vault desktop app as/ })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  const open = page.getByRole("link", { name: "Open Vault" });
  await expect(open).toBeVisible();
  const deepLink = new URL((await open.getAttribute("href")) ?? "");
  expect(deepLink.protocol).toBe("vault-dev:");
  expect(deepLink.host).toBe("auth");
  expect(deepLink.searchParams.get("state")).toBe(state);
  // The code reached the deep link only, never the page's own URL.
  expect(page.url()).not.toContain("code=");
  return deepLink.searchParams.get("code") ?? "";
}

function setCookies(response: APIResponse) {
  return response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === "set-cookie")
    .map((header) => header.value);
}

function expectFailure(response: APIResponse) {
  expect(response.status()).toBe(303);
  expect(response.headers()["location"]).toBe("/login?error=desktop");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(setCookies(response)).toEqual([]);
}

function expectSuccess(response: APIResponse) {
  expect(response.status()).toBe(303);
  expect(response.headers()["location"]).toBe("/workspace");
  const [cookie] = setCookies(response);
  expect(cookie).toMatch(/^authjs\.session-token=[0-9a-f-]{36};/);
  createdSessions.push(cookie!.split(";")[0]!.split("=")[1]!);
  return cookie!;
}

/**
 * What the shell's native webview navigation sends (Chromium/WebView2). The
 * request context adds no `Sec-Fetch-*` headers itself, so tests pass them.
 */
const shellNavigation = {
  "sec-fetch-site": "none",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
};

function exchange(
  context: APIRequestContext,
  code: string,
  verifier: string,
  headers: Record<string, string> = shellNavigation,
) {
  return context.get(
    `/api/desktop/session?code=${encodeURIComponent(code)}&verifier=${encodeURIComponent(verifier)}`,
    { maxRedirects: 0, headers },
  );
}

test("the shell exchanges an approved code for a session, once", async ({ page, playwright, baseURL }) => {
  const { verifier, challenge } = pkce();
  const state = randomBytes(24).toString("base64url");
  const code = await approve(page, challenge, state);

  const shell = await playwright.request.newContext({ baseURL, storageState: signedOut });
  const before = await (await shell.get("/api/auth/session")).json();
  expect(before?.user ?? null).toBeNull();

  const response = await exchange(shell, code, verifier);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  const cookie = expectSuccess(response);
  expect(cookie).toMatch(/;\s*HttpOnly/i);
  expect(cookie).toMatch(/;\s*SameSite=lax/i);
  expect(cookie).toMatch(/;\s*Path=\/(;|$)/);
  expect(cookie).toMatch(/;\s*Expires=/i);

  // The cookie authenticates the follow-up request as the approving user.
  const after = await (await shell.get("/api/auth/session")).json();
  expect(after?.user?.email).toBe("dev.owner@vault.local");

  const replayer = await playwright.request.newContext({ baseURL, storageState: signedOut });
  expectFailure(await exchange(replayer, code, verifier));

  await shell.dispose();
  await replayer.dispose();
});

test("a wrong verifier fails without spending the code", async ({ page, playwright, baseURL }) => {
  const { verifier, challenge } = pkce();
  const code = await approve(page, challenge, randomBytes(24).toString("base64url"));

  const shell = await playwright.request.newContext({ baseURL, storageState: signedOut });
  expectFailure(await exchange(shell, code, pkce().verifier));
  expectFailure(await exchange(shell, code, "not-a-verifier"));
  expectSuccess(await exchange(shell, code, verifier));
  await shell.dispose();
});

test("only a browser-initiated navigation may redeem, and refusals don't spend the code", async ({ page, playwright, baseURL }) => {
  const { verifier, challenge } = pkce();
  const code = await approve(page, challenge, randomBytes(24).toString("base64url"));

  const shell = await playwright.request.newContext({ baseURL, storageState: signedOut });
  // No Sec-Fetch-* at all (a non-browser client), or one of them missing.
  expectFailure(await exchange(shell, code, verifier, {}));
  expectFailure(await exchange(shell, code, verifier, { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" }));
  // A link in a Vault document, a lure from another site, a fetch, an iframe.
  expectFailure(await exchange(shell, code, verifier, { ...shellNavigation, "sec-fetch-site": "same-origin" }));
  expectFailure(await exchange(shell, code, verifier, { ...shellNavigation, "sec-fetch-site": "cross-site" }));
  expectFailure(await exchange(shell, code, verifier, { ...shellNavigation, "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }));
  expectFailure(await exchange(shell, code, verifier, { ...shellNavigation, "sec-fetch-dest": "iframe" }));
  // None of that spent it.
  expectSuccess(await exchange(shell, code, verifier));
  await shell.dispose();
});

test("a request signed in as another user is refused, and the code survives", async ({ page, playwright, baseURL }) => {
  const sql = postgres(databaseUrl(), { max: 1, onnotice: () => {} });
  const email = `e2e-desktop-${randomBytes(6).toString("hex")}@vault.local`;
  const [other] = await sql<{ id: string }[]>`
    insert into users (name, email) values ('E2E desktop other user', ${email}) returning id`;
  const otherToken = randomUUID();
  await sql`
    insert into sessions (session_token, user_id, expires)
    values (${otherToken}, ${other!.id}, now() + interval '1 hour')`;

  try {
    const { verifier, challenge } = pkce();
    const code = await approve(page, challenge, randomBytes(24).toString("base64url"));

    const victim = await playwright.request.newContext({
      baseURL,
      storageState: {
        cookies: [
          {
            name: "authjs.session-token",
            value: otherToken,
            domain: new URL(baseURL!).hostname,
            path: "/",
            expires: -1,
            httpOnly: true,
            secure: false,
            sameSite: "Lax",
          },
        ],
        origins: [],
      },
    });
    expect((await (await victim.get("/api/auth/session")).json())?.user?.email).toBe(email);
    expectFailure(await exchange(victim, code, verifier));
    // Still signed in as before: no account swap.
    expect((await (await victim.get("/api/auth/session")).json())?.user?.email).toBe(email);
    await victim.dispose();

    const shell = await playwright.request.newContext({ baseURL, storageState: signedOut });
    expectSuccess(await exchange(shell, code, verifier));
    await shell.dispose();
  } finally {
    await sql`delete from users where id = ${other!.id}`;
    await sql.end();
  }
});

test("a real browser-initiated navigation redeems (Chromium's own Sec-Fetch-* values)", async ({ page, browser }) => {
  const { verifier, challenge } = pkce();
  const code = await approve(page, challenge, randomBytes(24).toString("base64url"));

  // Like the shell's native navigate: a fresh, cookie-less browser context.
  const webview = await browser.newContext({ storageState: signedOut });
  const webviewPage = await webview.newPage();
  await webviewPage.goto(
    `/api/desktop/session?code=${encodeURIComponent(code)}&verifier=${encodeURIComponent(verifier)}`,
    { waitUntil: "domcontentloaded" },
  );
  await webviewPage.waitForURL("**/workspace**");
  const session = (await webview.cookies()).find((cookie) => cookie.name === "authjs.session-token");
  expect(session?.value).toMatch(/^[0-9a-f-]{36}$/);
  createdSessions.push(session!.value);
  await webview.close();
});

test("garbage never mints a session", async ({ playwright, baseURL }) => {
  const shell = await playwright.request.newContext({ baseURL, storageState: signedOut });
  expectFailure(await shell.get("/api/desktop/session", { maxRedirects: 0, headers: shellNavigation }));
  expectFailure(await exchange(shell, `v1.e30.${"A".repeat(43)}`, pkce().verifier));
  await shell.dispose();
});

test("an unknown scheme or a malformed challenge shows only an error", async ({ page }) => {
  const { challenge } = pkce();
  const state = randomBytes(24).toString("base64url");

  await page.goto(connectUrl(challenge, state, "evil"), { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "This link isn't valid" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);
  expect(await page.content()).not.toContain("evil://");

  await page.goto(connectUrl("short", state), { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "This link isn't valid" })).toBeVisible();
});

test.describe("signed out", () => {
  test.use({ storageState: signedOut });

  test("the consent page sends you to log in and back", async ({ page }) => {
    const { challenge } = pkce();
    const state = randomBytes(24).toString("base64url");
    await page.goto(connectUrl(challenge, state), { waitUntil: "domcontentloaded" });
    await page.waitForURL("**/login?**");
    const callbackUrl = new URL(page.url()).searchParams.get("callbackUrl");
    expect(callbackUrl).toBe(connectUrl(challenge, state));
  });

  test("the login page shows browser sign-in only to the desktop app", async ({ browser, page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with your browser" })).toHaveCount(0);

    const userAgent = await page.evaluate(() => navigator.userAgent);
    const desktop = await browser.newContext({
      userAgent: `${userAgent} VaultDesktop/0.1.0`,
      storageState: signedOut,
    });
    const desktopPage = await desktop.newPage();
    await desktopPage.goto("/login?error=desktop", { waitUntil: "domcontentloaded" });
    await expect(desktopPage.getByRole("button", { name: "Sign in with your browser" })).toBeVisible();
    await expect(desktopPage.getByText("Your browser will open to finish signing in.")).toBeVisible();
    await expect(desktopPage.getByText("That sign-in link expired or was already used. Try again.")).toBeVisible();
    await expect(desktopPage.getByRole("button", { name: "Continue with GitHub" })).toHaveCount(0);
    await expect(desktopPage.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
    // Local testing keeps dev login on desktop too.
    await expect(desktopPage.getByRole("button", { name: "Dev owner" })).toBeVisible();
    await desktop.close();
  });
});
