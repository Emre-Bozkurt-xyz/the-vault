import { mkdirSync } from "node:fs";

import { chromium, type FullConfig } from "@playwright/test";

/**
 * Signs in once as the dev owner (`server/dev-auth.ts`) and saves the session
 * for every test. Fails with a clear message when the stack isn't running.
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

  mkdirSync("e2e/.auth", { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${baseURL}/login`, { timeout: 180_000 });
  const devOwner = page.getByRole("button", { name: "Dev owner" });
  if (!(await devOwner.isVisible().catch(() => false))) {
    await browser.close();
    throw new Error("Dev login is off (ENABLE_DEV_LOGIN=false or a production build): the e2e suite signs in with it.");
  }
  await devOwner.click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 180_000 });
  await page.context().storageState({ path: "e2e/.auth/owner.json" });
  await browser.close();
}
