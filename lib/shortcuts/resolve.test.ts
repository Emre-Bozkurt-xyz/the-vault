import { describe, expect, it } from "vitest";

import {
  bindingFromKeyboardEvent,
  canonicalizeBinding,
  formatBindingForDisplay,
  matchesBinding,
} from "@/lib/shortcuts/binding";
import { defaultBindingFor, getShortcut, shortcuts } from "@/lib/shortcuts/registry";
import { aliasBindings, findConflicts, resolveKeybindings } from "@/lib/shortcuts/resolve";

function key(init: Partial<KeyboardEvent> & { key: string; code?: string }) {
  return {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    code: "",
    ...init,
  } as KeyboardEvent;
}

describe("resolveKeybindings, web", () => {
  const web = resolveKeybindings({});
  it("keeps the browser-safe defaults", () => {
    expect(web["global.closeTab"]).toBe("Alt-w");
    expect(web["global.commandPalette"]).toBe("Mod-k");
  });
  it("has no default for the tab chords browsers reserve", () => {
    for (const id of [
      "global.newTab",
      "global.switchRecentTab",
      "global.switchRecentTabBack",
      "global.nextTab",
      "global.prevTab",
      "global.reopenClosedTab",
    ]) {
      expect(web[id]).toBeNull();
    }
  });
  it("lets a user assign a chord to a no-default action", () => {
    expect(resolveKeybindings({ "global.newTab": "Alt-t" })["global.newTab"]).toBe("Alt-t");
  });
});

describe("resolveKeybindings, desktop", () => {
  const desktop = resolveKeybindings({}, "desktop");
  it("uses the desktop defaults", () => {
    expect(desktop["global.closeTab"]).toBe("Mod-w");
    expect(desktop["global.newTab"]).toBe("Mod-t");
    expect(desktop["global.switchRecentTab"]).toBe("Ctrl-Tab");
    expect(desktop["global.switchRecentTabBack"]).toBe("Ctrl-Shift-Tab");
    expect(desktop["global.nextTab"]).toBe("Ctrl-PageDown");
    expect(desktop["global.prevTab"]).toBe("Ctrl-PageUp");
    expect(desktop["global.reopenClosedTab"]).toBe("Mod-Shift-t");
  });
  it("falls back to the web default where no desktop one is declared", () => {
    expect(desktop["global.commandPalette"]).toBe("Mod-k");
    expect(desktop["editor.bold"]).toBe("Mod-b");
  });
  it("lets overrides win, including a disabled (null) one", () => {
    const resolved = resolveKeybindings(
      { "global.closeTab": "Alt-q", "global.newTab": null },
      "desktop",
    );
    expect(resolved["global.closeTab"]).toBe("Alt-q");
    expect(resolved["global.newTab"]).toBeNull();
  });
  it("has no conflicts out of the box, on either platform", () => {
    expect(findConflicts(desktop).size).toBe(0);
    expect(findConflicts(resolveKeybindings({})).size).toBe(0);
  });
  it("ignores null bindings when detecting conflicts", () => {
    expect(
      findConflicts({ a: null, b: null, c: "Mod-k", d: "Mod-k" }),
    ).toEqual(new Set(["c", "d"]));
  });
  it("detects a user chord colliding with a desktop default", () => {
    const conflicts = findConflicts(resolveKeybindings({ "global.commandPalette": "Mod-t" }, "desktop"));
    expect(conflicts).toEqual(new Set(["global.commandPalette", "global.newTab"]));
  });
});

describe("aliasBindings", () => {
  it("keeps Alt+W alive on the desktop while Close tab is at its default", () => {
    const resolved = resolveKeybindings({}, "desktop");
    expect(aliasBindings("global.closeTab", resolved, "desktop")).toEqual(["Alt-w"]);
  });
  it("drops the alias once the user rebinds, and on the web", () => {
    const rebound = resolveKeybindings({ "global.closeTab": "Alt-q" }, "desktop");
    expect(aliasBindings("global.closeTab", rebound, "desktop")).toEqual([]);
    expect(aliasBindings("global.closeTab", resolveKeybindings({}), "web")).toEqual([]);
    expect(aliasBindings("global.newTab", resolveKeybindings({}, "desktop"), "desktop")).toEqual([]);
  });
});

describe("registry", () => {
  it("has unique ids and parses every default", () => {
    expect(new Set(shortcuts.map((s) => s.id)).size).toBe(shortcuts.length);
    for (const def of shortcuts) {
      for (const platform of ["web", "desktop"] as const) {
        const chord = defaultBindingFor(def, platform);
        if (chord !== null) expect(canonicalizeBinding(chord), def.id).not.toBeNull();
      }
    }
  });
  it("only declares aliases for actions whose desktop default differs", () => {
    expect(getShortcut("global.closeTab")?.desktopAliases).toEqual(["Alt-w"]);
  });
});

describe("tab chords", () => {
  it("Ctrl-Tab parses and matches only Ctrl+Tab", () => {
    expect(canonicalizeBinding("Ctrl-Tab")).toBe("Ctrl-Tab");
    expect(matchesBinding(key({ key: "Tab", code: "Tab", ctrlKey: true }), "Ctrl-Tab", false)).toBe(true);
    expect(matchesBinding(key({ key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true }), "Ctrl-Tab", false)).toBe(false);
    expect(matchesBinding(key({ key: "Tab", code: "Tab" }), "Ctrl-Tab", false)).toBe(false);
  });
  it("Ctrl-Shift-Tab matches Ctrl+Shift+Tab", () => {
    expect(matchesBinding(key({ key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true }), "Ctrl-Shift-Tab", false)).toBe(true);
    expect(matchesBinding(key({ key: "Tab", code: "Tab", ctrlKey: true }), "Ctrl-Shift-Tab", false)).toBe(false);
  });
  it("Mod-Shift-t matches the shifted letter by physical key", () => {
    const event = key({ key: "T", code: "KeyT", ctrlKey: true, shiftKey: true });
    expect(matchesBinding(event, "Mod-Shift-t", false)).toBe(true);
    expect(matchesBinding(key({ key: "t", code: "KeyT", ctrlKey: true }), "Mod-Shift-t", false)).toBe(false);
  });
  it("Mod-w and Mod-t match Ctrl on Windows and Cmd on a Mac", () => {
    expect(matchesBinding(key({ key: "w", code: "KeyW", ctrlKey: true }), "Mod-w", false)).toBe(true);
    expect(matchesBinding(key({ key: "t", code: "KeyT", metaKey: true }), "Mod-t", true)).toBe(true);
    expect(matchesBinding(key({ key: "w", code: "KeyW", altKey: true }), "Mod-w", false)).toBe(false);
  });
  it("Ctrl-PageDown matches Ctrl+PageDown only", () => {
    expect(matchesBinding(key({ key: "PageDown", code: "PageDown", ctrlKey: true }), "Ctrl-PageDown", false)).toBe(true);
    expect(matchesBinding(key({ key: "PageDown", code: "PageDown" }), "Ctrl-PageDown", false)).toBe(false);
    expect(matchesBinding(key({ key: "PageUp", code: "PageUp", ctrlKey: true }), "Ctrl-PageUp", false)).toBe(true);
  });
  it("captures Ctrl+Tab as a chord the matcher accepts", () => {
    const event = key({ key: "Tab", code: "Tab", ctrlKey: true });
    const captured = bindingFromKeyboardEvent(event);
    expect(captured).toBe("Mod-Tab");
    expect(matchesBinding(event, captured!, false)).toBe(true);
  });
  it("displays them readably", () => {
    expect(formatBindingForDisplay("Ctrl-Tab", false)).toBe("Ctrl+Tab");
    expect(formatBindingForDisplay("Ctrl-Shift-Tab", false)).toBe("Ctrl+Shift+Tab");
    expect(formatBindingForDisplay("Mod-Shift-t", false)).toBe("Ctrl+Shift+T");
  });
});
