import { BOARD_MD, card, focusedLabel, lane, openBoard } from "./support/board";
import { editorText, expect, lineWith, test } from "./support/fixtures";

/** The board feel pass (2026-11-30): quick add, filter, keys, rename, lanes. */
test.describe("boards", () => {
  test("quick add previews and writes #tag, !priority and @date", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("board quick add", BOARD_MD));
    await lane(page, "Ideas").getByRole("button", { name: "Add card" }).click();
    await page.keyboard.type("Fix save bug #ui !high @fri");
    const preview = lane(page, "Ideas").locator(".vault-board-quick");
    await expect(preview).toContainText("#ui");
    await expect(preview).toContainText(/high/i);
    await page.keyboard.press("Enter");
    await expect.poll(() => lineWith(page, "Fix save bug")).toMatch(/^- \[ \] Fix save bug #ui :due\[\d{4}-\d{2}-\d{2}\] :priority\[high\]$/);
    await expect(lane(page, "Ideas").locator("[data-board-card]", { hasText: "Fix save bug" })).toHaveCount(1);
    // The field stays open for the next card.
    await expect(page.locator(".vault-board-add-input")).toBeFocused();
  });

  test("the filter dims what doesn't match; / focuses it; tag chips toggle it", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("board filter", BOARD_MD));
    await page.mouse.click(700, 650);
    await page.keyboard.press("/");
    await expect(page.locator("[data-board-filter]")).toBeFocused();
    await page.keyboard.type("#design");
    await expect(page.locator("[data-board-card]:not(.is-dimmed)")).toHaveCount(2);
    await expect(lane(page, "Ideas").locator(".vault-board-count")).toHaveText("2/3");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-board-card].is-dimmed")).toHaveCount(0);

    await card(page, "Ambient sound").locator("button.vault-board-chip").click();
    await expect(page.locator("[data-board-filter]")).toHaveValue("#audio");
    await card(page, "Ambient sound").locator("button.vault-board-chip").click();
    await expect(page.locator("[data-board-filter]")).toHaveValue("");
  });

  test("arrows move focus; Shift+arrows move the card and keep it focused", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("board keys", BOARD_MD));
    await card(page, "Sanity drain").focus();
    await page.keyboard.press("ArrowDown");
    expect(await focusedLabel(page)).toBe("Skill tree per lantern type");
    await page.keyboard.press("Shift+ArrowRight");
    await expect(lane(page, "Doing").locator("[data-board-card]", { hasText: "Skill tree" })).toHaveCount(1);
    await expect.poll(() => focusedLabel(page)).toBe("Skill tree per lantern type");
    await page.keyboard.press("Shift+ArrowUp");
    await expect
      .poll(() => lane(page, "Doing").locator("[data-board-card]").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))))
      .toEqual(["Skill tree per lantern type", "Lantern flicker shader", "Fix save corruption on quit"]);
  });

  test("R renames in place and keeps the card's tags and fields", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("board rename", BOARD_MD));
    await card(page, "Sanity drain").focus();
    await page.keyboard.press("r");
    const input = page.locator(".vault-board-card-title-input");
    await expect(input).toBeFocused();
    await input.fill("Sanity drain needs tuning");
    await input.press("Enter");
    await expect.poll(() => lineWith(page, "needs tuning")).toBe("- [ ] Sanity drain needs tuning #design :priority[high]");
    await expect.poll(() => focusedLabel(page)).toBe("Sanity drain needs tuning");
  });

  test("W finishes a card with a flourish; subtasks tick on the card", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("board finish", BOARD_MD));
    const skill = card(page, "Skill tree");
    await skill.hover();
    await expect.poll(() => skill.evaluate((el) => el.matches(":hover"))).toBe(true);
    await page.keyboard.press("w");
    await expect(page.locator("[data-board-card].is-celebrating")).toHaveCount(1);
    await expect.poll(() => lineWith(page, "Skill tree")).toMatch(/^- \[x\]/);

    const lantern = card(page, "Lantern flicker");
    await lantern.locator(".vault-board-subtask-toggle").click();
    await expect(lantern.locator(".vault-board-subtasks li")).toHaveCount(3);
    await lantern.locator(".vault-board-subtasks input").nth(2).check();
    await expect.poll(() => editorText(page)).toContain("  - [x] Mobile fallback");
    await expect(lantern.locator("img.vault-board-cover")).toHaveCount(1);
  });

  test("a collapsed lane stays collapsed after a reload", async ({ page, seedDoc }) => {
    const id = await seedDoc("board collapse", BOARD_MD);
    await openBoard(page, id);
    await lane(page, "Done").hover();
    await lane(page, "Done").locator(".vault-board-collapse").click();
    await expect(page.locator(".vault-board-lane.is-collapsed")).toHaveCount(1);
    await openBoard(page, id);
    await expect(page.locator(".vault-board-lane.is-collapsed")).toHaveCount(1);
    await page.locator(".vault-board-lane-expand").click();
    await expect(page.locator(".vault-board-lane.is-collapsed")).toHaveCount(0);
  });

  test("the card sheet edits words and tags separately", async ({ page, seedDoc }) => {
    await openBoard(page, await seedDoc("board sheet", BOARD_MD));
    await card(page, "Skill tree").click();
    await expect(page.getByLabel("Card title")).toHaveValue("Skill tree per lantern type");
    await page.getByLabel("New tag").fill("progression");
    await page.getByLabel("New tag").press("Enter");
    await expect.poll(() => lineWith(page, "Skill tree")).toBe("- [ ] Skill tree per lantern type #design #progression");
  });
});
