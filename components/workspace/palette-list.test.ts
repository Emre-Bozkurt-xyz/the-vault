import { describe, expect, it } from "vitest";

import { orderByGroup, pointerMoved } from "./palette-list";

describe("orderByGroup", () => {
  const items = [
    { id: "new", group: "Create" },
    { id: "home", group: "Go to" },
    { id: "add-task", group: "Tasks" },
    { id: "gallery", group: "Go to" },
    { id: "theme", group: "Appearance" },
    { id: "admin", group: "Go to" },
  ];

  it("keeps a group together, in order of first appearance", () => {
    expect(orderByGroup(items, (item) => item.group).map((item) => item.id)).toEqual([
      "new",
      "home",
      "gallery",
      "admin",
      "add-task",
      "theme",
    ]);
  });

  it("returns nothing for nothing", () => {
    expect(orderByGroup([], () => "")).toEqual([]);
  });
});

describe("pointerMoved", () => {
  it("is false for a first sighting and for the same spot", () => {
    expect(pointerMoved(null, { x: 10, y: 20 })).toBe(false);
    expect(pointerMoved({ x: 10, y: 20 }, { x: 10, y: 20 })).toBe(false);
  });

  it("is true once either coordinate changes", () => {
    expect(pointerMoved({ x: 10, y: 20 }, { x: 11, y: 20 })).toBe(true);
    expect(pointerMoved({ x: 10, y: 20 }, { x: 10, y: 19 })).toBe(true);
  });
});
