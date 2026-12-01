import { BOARD_MD, card, lane, openBoard } from "./support/board";
import { expect, lineWith, test } from "./support/fixtures";

/** Boards on a phone (touch, 412 px): filter, quick add, on-card subtasks. */
test.describe("boards on a phone", () => {
  test("the filter opens from its icon and dims cards", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("phone filter", BOARD_MD));
    await page.locator(".vault-board-filter").tap();
    await expect(page.locator("[data-board-filter]")).toBeFocused();
    await page.keyboard.type("#design");
    await expect(page.locator("[data-board-card]:not(.is-dimmed)")).toHaveCount(2);
  });

  test("quick add works with the phone keyboard", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("phone quick add", BOARD_MD));
    await lane(page, "Ideas").getByRole("button", { name: "Add card" }).tap();
    await page.keyboard.type("Tune fog #art !low @tomorrow");
    await expect(lane(page, "Ideas").locator(".vault-board-quick")).toContainText("Tomorrow");
    await page.keyboard.press("Enter");
    await expect.poll(() => lineWith(page, "Tune fog")).toMatch(/^- \[ \] Tune fog #art :due\[\d{4}-\d{2}-\d{2}\] :priority\[low\]$/);
  });

  test("tapping a subtask ring opens the list without opening the card", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("phone subtasks", BOARD_MD));
    const sanity = card(page, "Sanity drain");
    await sanity.locator(".vault-board-subtask-toggle").tap();
    await expect(sanity.locator(".vault-board-subtasks li")).toHaveCount(2);
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  });
});
