import * as csstree from "css-tree";
import { beforeEach, describe, expect, it } from "vitest";

import {
  clearSnippetCaches,
  compileSnippetCached,
  serveSnippetCss,
  snippetCacheStats,
} from "@/lib/snippets/cache";
import { addLiveClassAliases, liveClassAliases } from "@/lib/snippets/live-aliases";
import { BoundedLru } from "@/lib/snippets/lru";
import { applySnippetScope, snippetScopeAttribute } from "@/lib/snippets/scope";

describe("BoundedLru", () => {
  it("evicts the least recently used entry past the entry cap", () => {
    const lru = new BoundedLru<string>({ maxEntries: 2, maxWeight: 1000, weigh: (v) => v.length });
    lru.set("a", "1");
    lru.set("b", "2");
    expect(lru.get("a")).toBe("1"); // a is now the most recent
    lru.set("c", "3");
    expect(lru.get("b")).toBeUndefined();
    expect(lru.get("a")).toBe("1");
    expect(lru.get("c")).toBe("3");
    expect(lru.size).toBe(2);
  });

  it("evicts by total weight and never caches a value over the whole budget", () => {
    const lru = new BoundedLru<string>({ maxEntries: 100, maxWeight: 10, weigh: (v) => v.length });
    lru.set("a", "xxxx");
    lru.set("b", "yyyy");
    lru.set("c", "zzzz"); // 12 > 10: a goes
    expect(lru.get("a")).toBeUndefined();
    expect(lru.weight).toBe(8);
    lru.set("huge", "x".repeat(11));
    expect(lru.get("huge")).toBeUndefined();
    expect(lru.weight).toBe(8);
  });

  it("replacing a key updates its weight rather than adding to it", () => {
    const lru = new BoundedLru<string>({ maxEntries: 10, maxWeight: 100, weigh: (v) => v.length });
    lru.set("a", "xxxx");
    lru.set("a", "xx");
    expect(lru.weight).toBe(2);
    expect(lru.size).toBe(1);
  });
});

describe("snippet compile cache", () => {
  beforeEach(() => clearSnippetCaches());

  it("compiles a given source once and serves repeats from the cache", () => {
    const source = ".vault-md-h1 { color: teal }";
    const first = compileSnippetCached(source);
    const second = compileSnippetCached(source);
    expect(second).toBe(first);
    expect(first.ok).toBe(true);
    const stats = snippetCacheStats();
    expect(stats.compileMisses).toBe(1);
    expect(stats.compileHits).toBe(1);
    expect(stats.compileEntries).toBe(1);
  });

  it("keys by content: a one-character change is a different entry", () => {
    compileSnippetCached(".vault-md-h1 { color: teal }");
    compileSnippetCached(".vault-md-h1 { color: tan }");
    expect(snippetCacheStats().compileMisses).toBe(2);
  });

  it("caches failures too, with their diagnostics, and keeps them read-only", () => {
    const bad = compileSnippetCached(".a { color: red");
    const again = compileSnippetCached(".a { color: red");
    expect(again).toBe(bad);
    expect(Object.isFrozen(bad)).toBe(true);
    expect(Object.isFrozen(bad.diagnostics)).toBe(true);
  });

  it("stays bounded however many distinct snippets arrive", () => {
    for (let index = 0; index < 260; index += 1) {
      compileSnippetCached(`.vault-md-p { margin-top: ${index}px }`);
    }
    expect(snippetCacheStats().compileEntries).toBeLessThanOrEqual(200);
  });
});

describe("snippet serve cache and Live-mode aliases", () => {
  beforeEach(() => clearSnippetCaches());

  const DOC = "11111111-1111-1111-1111-111111111111";

  it("widens contract classes to their Live-mode counterparts, scope intact", () => {
    const { css } = compileSnippetCached(
      ".vault-md-h1 { color: teal } .vault-md-strong, .vault-md-link:hover { color: tan }",
    );
    const served = applySnippetScope(serveSnippetCss(css), DOC) as string;
    // Headings are real wrapper elements in Live now (docs/35): not widened.
    expect(served).toContain(`[${snippetScopeAttribute}="${DOC}"] .vault-md-h1`);
    expect(served).not.toContain("vault-cm-preview-heading");
    expect(served).toContain(":is(.vault-md-strong,.vault-cm-preview-bold)");
    expect(served).toContain(":is(.vault-md-link,.vault-cm-preview-link):hover");
    // Every selector still starts at the document scope.
    let selectors = 0;
    csstree.walk(csstree.parse(served), {
      visit: "Rule",
      enter(rule) {
        if (rule.prelude.type !== "SelectorList") return;
        rule.prelude.children.forEach((selector) => {
          selectors += 1;
          const first = selector.type === "Selector" ? selector.children.first : null;
          expect(first?.type).toBe("AttributeSelector");
          expect(first && first.type === "AttributeSelector" ? first.name.name : "").toBe(
            snippetScopeAttribute,
          );
        });
      },
    });
    expect(selectors).toBe(3);
  });

  it("leaves class names inside strings and unknown classes alone", () => {
    const { css } = compileSnippetCached('.snip-x::before { content: ".vault-md-h1" }');
    const served = serveSnippetCss(css);
    expect(served).toBe(css);
  });

  it("maps every alias, and the output never contains markup", () => {
    const source = Object.keys(liveClassAliases)
      .map((name) => `.${name} { color: red }`)
      .join("\n");
    const { css, ok } = compileSnippetCached(source);
    expect(ok).toBe(true);
    const served = addLiveClassAliases(css);
    for (const [name, alias] of Object.entries(liveClassAliases)) {
      expect(served).toContain(`:is(.${name},.${alias})`);
    }
    expect(served).not.toMatch(/</);
  });

  it("scopes a served sheet to the Live editor's .cm-content, lifted", () => {
    const { css } = compileSnippetCached(".vault-md-code { background: tan }");
    const served = applySnippetScope(serveSnippetCss(css), DOC, { element: "cm-content" }) as string;
    expect(served).toContain(
      `.cm-content.cm-content.cm-content[${snippetScopeAttribute}="${DOC}"] :is(.vault-md-code,.vault-cm-preview-code)`,
    );
    expect(served).not.toContain("%VAULT_SNIPPET_SCOPE%");
    expect(applySnippetScope(css, 'x"] body [y="', { element: "cm-content" })).toBeNull();
  });

  it("serves a stored sheet from the cache on repeat views", () => {
    const { css } = compileSnippetCached(".vault-md-h2 { color: teal }");
    const first = serveSnippetCss(css);
    const second = serveSnippetCss(css);
    expect(second).toBe(first);
    const stats = snippetCacheStats();
    expect(stats.serveMisses).toBe(1);
    expect(stats.serveHits).toBe(1);
  });

  it("returns unparseable input unchanged", () => {
    expect(addLiveClassAliases("")).toBe("");
    expect(serveSnippetCss("")).toBe("");
  });
});
