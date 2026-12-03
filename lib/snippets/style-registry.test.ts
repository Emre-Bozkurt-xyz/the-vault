import { describe, expect, it } from "vitest";

import { createSnippetStyleRegistry, snippetStyleKey } from "@/lib/snippets/style-registry";

describe("snippet style dedupe registry", () => {
  it("lets only the first instance of a document's sheet render it", () => {
    const registry = createSnippetStyleRegistry();
    const key = snippetStyleKey("doc-1", "[x] .a { color: red }");
    registry.join(key, "editor");
    registry.join(key, "preview");
    expect(registry.holds(key, "editor")).toBe(true);
    expect(registry.holds(key, "preview")).toBe(false);
    expect(registry.count(key)).toBe(2);
  });

  it("hands the element to the next instance when the holder leaves", () => {
    const registry = createSnippetStyleRegistry();
    const key = snippetStyleKey("doc-1", "css");
    const heard: boolean[] = [];
    registry.join(key, "a");
    registry.join(key, "b");
    const stop = registry.subscribe(() => heard.push(registry.holds(key, "b")));
    registry.leave(key, "a");
    expect(registry.holds(key, "b")).toBe(true);
    expect(heard).toEqual([true]);
    stop();
    registry.leave(key, "b");
    expect(registry.count()).toBe(0);
    expect(heard).toEqual([true]);
  });

  it("keeps different documents and different sheets apart", () => {
    const registry = createSnippetStyleRegistry();
    const one = snippetStyleKey("doc-1", "css");
    const other = snippetStyleKey("doc-2", "css");
    const edited = snippetStyleKey("doc-1", "css2");
    expect(new Set([one, other, edited]).size).toBe(3);
    registry.join(one, "a");
    registry.join(other, "b");
    registry.join(edited, "c");
    expect(registry.holds(one, "a") && registry.holds(other, "b") && registry.holds(edited, "c")).toBe(true);
  });

  it("joining twice does not queue an instance behind itself", () => {
    const registry = createSnippetStyleRegistry();
    registry.join("k", "a");
    registry.join("k", "a");
    expect(registry.count("k")).toBe(1);
  });
});
