import { defineConfig, devices } from "@playwright/test";

/**
 * Browser regression suite (`e2e/`), run with `npm run test:e2e` against a
 * running local stack: `npm run dev`, `npm run collab` and the Postgres
 * container. It is not part of `npm test`, which needs none of that.
 *
 * Every worker process makes its own user straight in the database, with a
 * session, and seeds its own documents (titles starting "E2E "); both are
 * removed afterwards (`e2e/support/fixtures.ts`). Nothing signs in through
 * the login page, so tests run in parallel, within a file too, and several
 * runs can share one stack. `E2E_WORKERS` sets the number of workers.
 */
const workers = Number.parseInt(process.env.E2E_WORKERS ?? "", 10);

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  workers: workers > 0 ? workers : 4,
  fullyParallel: true,
  // Long enough for a slow test on a busy machine, short enough that a hang
  // shows up as one. The few tests that need longer say so themselves.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: 0,
  // A stack that went down fails everything: stop instead of waiting it out.
  maxFailures: 25,
  reportSlowTests: { max: 10, threshold: 30_000 },
  reporter: [["list"]],
  globalSetup: "./e2e/support/global-setup.ts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    // Full action traces add ~20% overhead on every passing test; keep failure
    // screenshots + error-context on always, and opt into traces with E2E_TRACE=1.
    trace: process.env.E2E_TRACE ? "retain-on-failure" : "off",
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
