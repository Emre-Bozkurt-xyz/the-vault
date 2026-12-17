import { randomBytes } from "node:crypto";

import { expect, sessionState, sql, test } from "./support/fixtures";
import { createUser, deleteUsers } from "./support/users";

test("first-time sign-in finishes onboarding and lands in the workspace without error", async ({
  browser,
  baseURL,
}) => {
  const user = await createUser("onboarding", "New Member");
  await sql`
    update users
    set username = null, profile_completed_at = null
    where id = ${user.id}
  `;

  const context = await browser.newContext({
    storageState: sessionState(user, baseURL),
  });
  const page = await context.newPage();

  const pageErrors: Error[] = [];
  let submitRedirectHeader: string | undefined;
  let submitLocationHeader: string | undefined;

  page.on("pageerror", (error) => pageErrors.push(error));
  page.on("response", (response) => {
    if (
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/onboarding"
    ) {
      const headers = response.headers();
      submitRedirectHeader = headers["x-action-redirect"];
      submitLocationHeader = headers["location"];
    }
  });

  try {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(
      page.getByRole("heading", { name: "Choose how people find you" }),
    ).toBeVisible();

    const handle = `onb_${randomBytes(4).toString("hex")}`;
    await page.locator('input[name="username"]').fill(handle);
    await page.locator('input[name="nickname"]').fill("First Timer");
    await page.getByRole("button", { name: "Continue to Vault" }).click();

    await expect(page).toHaveURL(/\/workspace$/);
    await expect(
      page.getByRole("heading", { name: /Hello, First Timer/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Something failed" }),
    ).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(submitRedirectHeader).toBe("/workspace;push");
    expect(submitLocationHeader).toBeUndefined();
  } finally {
    await context.close();
    await deleteUsers([user.id]);
  }
});
