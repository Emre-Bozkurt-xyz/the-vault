import type { Page } from "@playwright/test";

import { openDoc } from "./fixtures";

/** A board document with each kind of card the board draws. */
export const BOARD_MD = `---
view: board
---

# Expedition sprint

## Ideas

- [ ] Sanity drain is too punishing #design :priority[high]
  Players quit around minute 12.
  - [ ] Pull telemetry
  - [x] Ask playtesters
- [ ] Skill tree per lantern type #design
- [ ] Ambient sound pass #audio :priority[low]

## Doing

- [/] Lantern flicker shader #art :priority[medium]
  ![Globe](/globe.svg)
  - [x] Noise texture
  - [x] Falloff curve
  - [ ] Mobile fallback
- [/] Fix save corruption on quit #bug :priority[high]

## Review

- [ ] Boss intro cutscene #art

## Done

- [x] Title screen music #audio
- [x] Controller remapping #ux
`;

/** Opens a board document and waits for its cards and its (hidden) editor's room; see `openDoc`. */
export async function openBoard(page: Page, id: string) {
  await openDoc(page, id, "[data-board-card]");
}

export const lane = (page: Page, name: string) => page.locator(`[data-board-column][aria-label="${name}"]`);
export const card = (page: Page, text: string) => page.locator("[data-board-card]", { hasText: text }).first();
export const focusedLabel = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null);
