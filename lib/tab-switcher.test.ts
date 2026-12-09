import { describe, expect, it } from "vitest";

import {
  forgetRecent,
  holdModifiersFor,
  holdReleased,
  initialSwitcherIndex,
  recentTabOrder,
  stepSwitcherIndex,
  switcherKeyAction,
  tabPreviewKey,
  tabPreviewLines,
  touchRecent,
} from "@/lib/tab-switcher";

function key(init: Partial<KeyboardEvent> & { key: string }) {
  return {
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  } as KeyboardEvent;
}

const desktop = { forward: "Ctrl-Tab", back: "Ctrl-Shift-Tab", isMac: false };

describe("recent tabs", () => {
  it("moves a touched tab to the front without duplicates", () => {
    expect(touchRecent(["/a", "/b", "/c"], "/c")).toEqual(["/c", "/a", "/b"]);
    expect(touchRecent(["/a", "/b"], "/a")).toEqual(["/a", "/b"]);
    expect(touchRecent([], "/a")).toEqual(["/a"]);
  });

  it("caps the list", () => {
    expect(touchRecent(["/a", "/b", "/c"], "/d", 3)).toEqual(["/d", "/a", "/b"]);
  });

  it("forgets closed tabs", () => {
    expect(forgetRecent(["/a", "/b", "/c"], ["/b", "/x"])).toEqual(["/a", "/c"]);
  });

  it("orders open tabs: active first, then most recent, then unseen in strip order", () => {
    expect(recentTabOrder(["/b", "/c", "/gone", "/a"], ["/a", "/b", "/c", "/d", "/e"], "/c")).toEqual([
      "/c",
      "/b",
      "/a",
      "/d",
      "/e",
    ]);
  });

  it("works without an active tab and with an empty history", () => {
    expect(recentTabOrder([], ["/a", "/b"], null)).toEqual(["/a", "/b"]);
    expect(recentTabOrder(["/b"], ["/a", "/b"], "/not-a-tab")).toEqual(["/b", "/a"]);
  });

  it("flips between the two most recent tabs on repeated quick switches", () => {
    let order = ["/c", "/b", "/a"];
    const open = ["/a", "/b", "/c"];
    const quickSwitch = () => {
      const list = recentTabOrder(order, open, order[0]!);
      const target = list[initialSwitcherIndex(list.length, 1)]!;
      order = touchRecent(order, target);
      return target;
    };
    expect(quickSwitch()).toBe("/b");
    expect(quickSwitch()).toBe("/c");
    expect(quickSwitch()).toBe("/b");
  });
});

describe("switcher selection", () => {
  it("starts on the previous tab going forward and the oldest going back", () => {
    expect(initialSwitcherIndex(4, 1)).toBe(1);
    expect(initialSwitcherIndex(4, -1)).toBe(3);
    expect(initialSwitcherIndex(1, 1)).toBe(0);
    expect(initialSwitcherIndex(0, -1)).toBe(0);
  });

  it("wraps at both ends", () => {
    expect(stepSwitcherIndex(3, 1, 4)).toBe(0);
    expect(stepSwitcherIndex(0, -1, 4)).toBe(3);
    expect(stepSwitcherIndex(1, 1, 4)).toBe(2);
    expect(stepSwitcherIndex(0, 1, 0)).toBe(0);
  });
});

describe("holding the chord", () => {
  it("holds the chord's modifiers, not Shift", () => {
    expect(holdModifiersFor("Ctrl-Tab", false)).toEqual({ ctrl: true, meta: false, alt: false });
    expect(holdModifiersFor("Ctrl-Shift-Tab", false)).toEqual({ ctrl: true, meta: false, alt: false });
    expect(holdModifiersFor("Mod-e", true)).toEqual({ ctrl: false, meta: true, alt: false });
    expect(holdModifiersFor("Alt-q", false)).toEqual({ ctrl: false, meta: false, alt: true });
  });

  it("has nothing to hold for a bare key or no binding", () => {
    expect(holdModifiersFor("F6", false)).toBeNull();
    expect(holdModifiersFor("Shift-F6", false)).toBeNull();
    expect(holdModifiersFor(null, false)).toBeNull();
  });

  it("is released when a held modifier goes up", () => {
    const hold = { ctrl: true, meta: false, alt: false };
    expect(holdReleased({ ctrlKey: true, metaKey: false, altKey: false }, hold)).toBe(false);
    expect(holdReleased({ ctrlKey: false, metaKey: false, altKey: false }, hold)).toBe(true);
  });
});

describe("keys while the switcher is open", () => {
  it("moves with the chord, Tab and the arrows", () => {
    expect(switcherKeyAction(key({ key: "Tab", code: "Tab", ctrlKey: true }), desktop)).toBe("next");
    expect(switcherKeyAction(key({ key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true }), desktop)).toBe("prev");
    expect(switcherKeyAction(key({ key: "ArrowRight", ctrlKey: true }), desktop)).toBe("next");
    expect(switcherKeyAction(key({ key: "ArrowDown", ctrlKey: true }), desktop)).toBe("next");
    expect(switcherKeyAction(key({ key: "ArrowLeft", ctrlKey: true }), desktop)).toBe("prev");
    expect(switcherKeyAction(key({ key: "ArrowUp", ctrlKey: true }), desktop)).toBe("prev");
  });

  it("follows a rebound chord", () => {
    const custom = { forward: "Alt-q", back: "Alt-Shift-q", isMac: false };
    expect(switcherKeyAction(key({ key: "q", code: "KeyQ", altKey: true }), custom)).toBe("next");
    expect(switcherKeyAction(key({ key: "Q", code: "KeyQ", altKey: true, shiftKey: true }), custom)).toBe("prev");
  });

  it("commits on Enter, cancels on Escape, ignores modifiers, and lets other keys through", () => {
    expect(switcherKeyAction(key({ key: "Enter", ctrlKey: true }), desktop)).toBe("commit");
    expect(switcherKeyAction(key({ key: "Escape", ctrlKey: true }), desktop)).toBe("cancel");
    expect(switcherKeyAction(key({ key: "Shift", ctrlKey: true, shiftKey: true }), desktop)).toBe("ignore");
    expect(switcherKeyAction(key({ key: "w", code: "KeyW", ctrlKey: true }), desktop)).toBe("dismiss");
  });
});

describe("tab previews", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("maps document, guide and public tabs to their wiki keys", () => {
    expect(tabPreviewKey(`/docs/${id}`)).toBe(`doc:${id}`);
    expect(tabPreviewKey(`/docs/${id.toUpperCase()}?mode=read`)).toBe(`doc:${id}`);
    expect(tabPreviewKey("/docs/guides/getting-started")).toBe("guide:getting-started");
    expect(tabPreviewKey("/workspace/public/my-note")).toBe("public:my-note");
  });

  it("has no preview for pages without text", () => {
    for (const href of ["/workspace", "/assets", "/gallery", "/tasks", "/dashboard/settings", "/docs/not-an-id"]) {
      expect(tabPreviewKey(href)).toBeNull();
    }
  });

  it("reads the first lines as plain text", () => {
    const markdown = [
      "---",
      "tags: [a]",
      "---",
      "# Title",
      "",
      "Some **bold** and _soft_ text with a [link](https://example.com).",
      "",
      "## Section",
      "- [ ] a task",
      "- a [[Other note|bullet]] and [[Plain]] and [[doc:" + id + "]]",
      "> quoted `code`",
      "more",
    ].join("\n");
    expect(tabPreviewLines(markdown)).toEqual([
      "Some bold and soft text with a link.",
      "Section",
      "a task",
      "• a bullet and Plain and",
    ]);
  });

  it("skips code fences and returns nothing for an empty document", () => {
    expect(tabPreviewLines("# Title\n\n```js\nconst a = 1;\n```\n", 2)).toEqual(["const a = 1;"]);
    expect(tabPreviewLines("")).toEqual([]);
    expect(tabPreviewLines(null)).toEqual([]);
  });
});
