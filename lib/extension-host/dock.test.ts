import { describe, expect, it } from "vitest";

import { keyboardInsetOf } from "@/lib/viewport-insets";

import { isDockable, pickDock } from "./dock";

const view = { top: 0, bottom: 800 };

describe("the extension dock", () => {
  it("is offered while enough of the block is on screen", () => {
    expect(isDockable({ top: 100, bottom: 2000 }, view)).toBe(true);
    expect(isDockable({ top: -1500, bottom: 300 }, view)).toBe(true);
    // Only the top edge peeks in above the dock zone, or it has scrolled past.
    expect(isDockable({ top: 760, bottom: 2000 }, view)).toBe(false);
    expect(isDockable({ top: -2000, bottom: 20 }, view)).toBe(false);
    expect(isDockable({ top: 900, bottom: 1200 }, view)).toBe(false);
  });

  it("shows one dock: the block nearest the middle of the screen", () => {
    const candidates = [
      { id: 1, band: { top: -900, bottom: 250 }, focused: false },
      { id: 2, band: { top: 300, bottom: 1400 }, focused: false },
    ];
    expect(pickDock(candidates, view)).toBe(2);
    expect(pickDock([{ ...candidates[0], band: { top: -500, bottom: 450 } }, candidates[1]], view)).toBe(1);
  });

  it("keeps the dock being typed in, and shows none when no block is on screen", () => {
    expect(
      pickDock(
        [
          { id: 1, band: { top: -2000, bottom: -10 }, focused: true },
          { id: 2, band: { top: 0, bottom: 800 }, focused: false },
        ],
        view,
      ),
    ).toBe(1);
    expect(pickDock([{ id: 3, band: { top: 900, bottom: 1500 }, focused: false }], view)).toBeNull();
    expect(pickDock([], view)).toBeNull();
  });
});

describe("the keyboard inset", () => {
  it("is what the visual viewport leaves uncovered at the bottom", () => {
    expect(keyboardInsetOf(915, { height: 915, offsetTop: 0, scale: 1 })).toBe(0);
    expect(keyboardInsetOf(915, { height: 560, offsetTop: 0, scale: 1 })).toBe(355);
    // iOS scrolls the visual viewport down when the keyboard opens.
    expect(keyboardInsetOf(915, { height: 560, offsetTop: 100, scale: 1 })).toBe(255);
  });

  it("ignores pinch zoom, tiny differences and a missing API", () => {
    expect(keyboardInsetOf(915, { height: 400, offsetTop: 0, scale: 2 })).toBe(0);
    expect(keyboardInsetOf(915, { height: 900, offsetTop: 0, scale: 1 })).toBe(0);
    expect(keyboardInsetOf(915, null)).toBe(0);
  });
});
