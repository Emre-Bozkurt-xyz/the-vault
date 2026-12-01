import { defineConfig, devices } from "@playwright/test";

/**
 * Browser regression suite (`e2e/`), run with `npm run test:e2e` against a
 * running local stack: `npm run dev`, `npm run collab` and the Postgres
 * container, with dev login enabled (the default outside production). It is
 * not part of `npm test`, which needs none of that.
 *
 * Tests seed their own documents straight into the local database (titles
 * starting "E2E ") and remove them afterwards. One worker: the documents
 * share a dev user, a collaboration server and a dev server that compiles
 * routes on first use.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  workers: 1,
  fullyParallel: false,
  // The first visit to a route compiles it in the dev server.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/support/global-setup.ts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    storageState: "e2e/.auth/owner.json",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      testIgnore: "**/*.phone.spec.ts",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "phone",
      testMatch: "**/*.phone.spec.ts",
      use: { ...devices["Pixel 7"] },
    },
  ],
});
