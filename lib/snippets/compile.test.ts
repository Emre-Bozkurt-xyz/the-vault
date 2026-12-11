import { describe, expect, it } from "vitest";

import { compileSnippet } from "@/lib/snippets/compile";
import { snippetScopePlaceholder } from "@/lib/snippets/scope";

const SCOPE = `[data-vault-snippet-scope="${snippetScopePlaceholder}"]`;

describe("compileSnippet — scoping", () => {
  it("prefixes every selector with the document scope", () => {
    const { ok, css } = compileSnippet(".vault-md-h1 { color: red }");
    expect(ok).toBe(true);
    expect(css).toContain(`${SCOPE} .vault-md-h1`);
    expect(css).toContain("color: red");
  });

  it("scopes each selector in a list", () => {
    const { css } = compileSnippet(".a, .b { color: red }");
    expect(css).toContain(`${SCOPE} .a`);
    expect(css).toContain(`${SCOPE} .b`);
  });

  it("drops selectors targeting root/html/body", () => {
    expect(compileSnippet(":root { color: red }").css).toBe("");
    expect(compileSnippet("html { color: red }").css).toBe("");
    expect(compileSnippet("body .x { color: red }").css).toBe("");
  });

  it("drops overly deep selectors", () => {
    const deep = Array.from({ length: 12 }, (_, i) => `.c${i}`).join(" ");
    const { css } = compileSnippet(`${deep} { color: red }`);
    expect(css).toBe("");
  });
});

describe("compileSnippet — network blocking", () => {
  it("drops declarations using url()", () => {
    const { css } = compileSnippet(
      ".x { background: url(https://evil.example/beacon); color: red }",
    );
    expect(css).not.toContain("url(");
    expect(css).not.toContain("evil.example");
    expect(css).toContain("color: red");
  });

  it("blocks url() smuggled via escapes", () => {
    const { css } = compileSnippet(".x { background: u\\72 l(https://evil/x) }");
    expect(css).not.toContain("evil");
  });

  it("blocks image-set and element functions", () => {
    expect(
      compileSnippet(".x { background: image-set('a.png' 1x) }").css,
    ).not.toContain("image-set");
    expect(
      compileSnippet(".x { background: element(#a) }").css,
    ).not.toContain("element(");
  });

  it("drops @import and @font-face", () => {
    const { css } = compileSnippet(
      "@import url(evil.css); @font-face { font-family: x; src: url(y.woff) } .a { color: red }",
    );
    expect(css).not.toContain("@import");
    expect(css).not.toContain("@font-face");
    expect(css).toContain("color: red");
  });

  it("allows gradients (no network)", () => {
    const { css } = compileSnippet(
      ".x { background: linear-gradient(red, blue) }",
    );
    expect(css).toContain("linear-gradient");
  });
});

describe("compileSnippet — positioning / escape", () => {
  it("drops position: fixed and sticky, keeps absolute/relative", () => {
    expect(compileSnippet(".x { position: fixed }").css).toBe("");
    expect(compileSnippet(".x { position: sticky }").css).toBe("");
    expect(compileSnippet(".x { position: absolute }").css).toContain(
      "position: absolute",
    );
  });

  it("blocks expression() and javascript:", () => {
    expect(compileSnippet(".x { width: expression(alert(1)) }").css).toBe("");
    expect(
      compileSnippet(".x { background: red; behavior: url(x.htc) }").css,
    ).not.toContain("behavior");
  });
});

describe("compileSnippet — properties", () => {
  it("drops unlisted properties, keeps allowed ones", () => {
    const { css } = compileSnippet(
      ".x { color: red; will-change: transform; contain: strict }",
    );
    expect(css).toContain("color: red");
    expect(css).not.toContain("will-change");
    expect(css).not.toContain("contain");
  });

  it("allows custom property definitions including app theming hooks", () => {
    const { css } = compileSnippet(
      '.callout[data-callout="tip"] { --callout-color: 120, 82, 238; --snip-accent: #f00; color: var(--snip-accent) }',
    );
    expect(css).toContain("--callout-color: 120, 82, 238");
    expect(css).toContain("--snip-accent");
    expect(css).toContain("var(--snip-accent)");
  });

  it("blocks url()/image-set() smuggled inside a custom property value", () => {
    expect(compileSnippet(".x { --c: url(https://evil/x) }").css).not.toContain(
      "url(",
    );
    expect(
      compileSnippet(".x { --c: image-set('a.png' 1x) }").css,
    ).not.toContain("image-set");
    expect(compileSnippet(".x { --c: expression(1) }").css).not.toContain(
      "expression",
    );
  });

  it("passes through a lucide --callout-icon but drops a raw <svg> value", () => {
    // The lucide-<name> form is a safe bare identifier and must survive so
    // snippet authors can swap callout icons (resolved client-side).
    expect(
      compileSnippet('.callout[data-callout="defence"] { --callout-icon: lucide-shield }')
        .css,
    ).toContain("--callout-icon: lucide-shield");
    // Obsidian also accepts a raw <svg> string; our `<`/`>` ban must drop it.
    const svgAttempt = compileSnippet(
      ".callout { --callout-icon: '<svg onload=alert(1)></svg>' }",
    );
    expect(svgAttempt.css).not.toContain("<svg");
    expect(svgAttempt.css).not.toContain("--callout-icon");
  });

  it("preserves !important", () => {
    expect(compileSnippet(".x { color: red !important }").css).toContain(
      "!important",
    );
  });
});

describe("compileSnippet — at-rules", () => {
  it("keeps @media and scopes its inner rules", () => {
    const { css } = compileSnippet(
      "@media (min-width: 600px) { .x { color: red } }",
    );
    expect(css).toMatch(/@media \(min-width:\s?600px\)/);
    expect(css).toContain(`${SCOPE} .x`);
  });
});

describe("compileSnippet — keyframes", () => {
  it("renames keyframes and rewrites animation-name references", () => {
    const { css } = compileSnippet(
      "@keyframes spin { from { opacity: 0 } to { opacity: 1 } } .x { animation-name: spin }",
    );
    expect(css).not.toMatch(/@keyframes spin\b/);
    expect(css).toMatch(/@keyframes snip-[a-z0-9]+-spin/);
    expect(css).toMatch(/animation-name: snip-[a-z0-9]+-spin/);
  });

  it("drops animation referencing an unknown (app) keyframe name", () => {
    const { css } = compileSnippet(".x { animation-name: vault-fade-up }");
    expect(css).not.toContain("vault-fade-up");
  });

  it("appends a reduced-motion reset when motion is used", () => {
    const { css } = compileSnippet(
      ".x { transition: opacity 0.3s ease }",
    );
    expect(css).toContain("prefers-reduced-motion: reduce");
  });
});

describe("compileSnippet — limits & safety", () => {
  it("errors on oversize input", () => {
    const big = ".x { color: red }\n".repeat(4000);
    const { ok, diagnostics } = compileSnippet(big);
    expect(ok).toBe(false);
    expect(diagnostics.some((d) => /too large/i.test(d.message))).toBe(true);
  });

  it("never emits markup", () => {
    const { css } = compileSnippet('.x::before { content: "</style><b>" }');
    expect(css).not.toContain("<");
    expect(css).not.toContain(">");
  });

  it("allows `>` (child combinators, media ranges), which cannot break out of a style element", () => {
    const child = compileSnippet(".vault-md-blockquote > .vault-md-p { color: red }");
    expect(child.ok).toBe(true);
    expect(child.css).toContain(">");
    const range = compileSnippet("@media (width > 600px) { .vault-md-h1 { color: red } }");
    expect(range.ok).toBe(true);
    expect(range.css).toMatch(/width\s*>\s*600px/);
  });

  it("recompiles idempotently for allowed CSS", () => {
    const src = ".vault-md-h1 { color: red }";
    expect(compileSnippet(src).css).toEqual(compileSnippet(src).css);
  });
});

describe("compileSnippet — the document root (:scope)", () => {
  it("styles the scope element itself and mirrors line-height into the document variable", () => {
    const { ok, css, diagnostics } = compileSnippet(
      ":scope { font-family: Georgia, serif; color: #3b2a20; line-height: 1.8; --snip-accent: #b5562f }",
    );
    expect(ok).toBe(true);
    expect(diagnostics).toEqual([]);
    expect(css).toBe(
      `${SCOPE} { font-family: Georgia,serif; color: #3b2a20; line-height: 1.8; --vault-doc-line-height: 1.8; --snip-accent: #b5562f }`,
    );
    expect(css).not.toContain(":scope");
  });

  it("keeps the containment box safe: layout, position and containment stay off the root", () => {
    const { css, diagnostics } = compileSnippet(
      ":scope { isolation: auto; position: absolute; z-index: 9; margin: -50px; display: contents; overflow: visible; width: 200vw; color: red }",
    );
    expect(css).toBe(`${SCOPE} { color: red }`);
    expect(diagnostics.filter((d) => d.severity === "warning")).toHaveLength(7);
    expect(diagnostics[0].message).toMatch(/on :scope/);
  });

  it("chains from the root with a space or a child combinator", () => {
    expect(compileSnippet(":scope .vault-md-p { color: red }").css).toBe(`${SCOPE} .vault-md-p { color: red }`);
    const child = compileSnippet(":scope > .x { color: red }");
    expect(child.css).toBe(`${SCOPE}>.x { color: red }`);
    expect(child.diagnostics.map((d) => d.severity)).toEqual(["info"]);
  });

  it("splits a list naming the root and blocks, so only the root is narrowed", () => {
    const { css } = compileSnippet(":scope, .vault-md-p { color: red; margin: 0 }");
    expect(css).toBe(`${SCOPE} { color: red }\n${SCOPE} .vault-md-p { color: red; margin: 0 }`);
  });

  it("drops :scope anywhere but the start (it would mean :root)", () => {
    for (const source of [".a :scope { color: red }", ":scope:hover { color: red }", ":is(:scope) .x { color: red }"]) {
      const { css, diagnostics } = compileSnippet(source);
      expect(css).toBe("");
      expect(diagnostics[0].severity).toBe("warning");
    }
  });
});

describe("compileSnippet — theme conditions", () => {
  it("prefixes a condition on the page root, outside the scope", () => {
    expect(compileSnippet(":theme(dark) :scope { color: #ecdccb }").css).toBe(`html.dark ${SCOPE} { color: #ecdccb }`);
    expect(compileSnippet(":theme(light) .vault-md-h1 { color: #3b2a20 }").css).toBe(
      `html:not(.dark) ${SCOPE} .vault-md-h1 { color: #3b2a20 }`,
    );
    expect(compileSnippet(":theme(paper) .x { color: red }").css).toBe(`html[data-theme="paper"] ${SCOPE} .x { color: red }`);
  });

  it("refuses unknown themes and misplaced conditions", () => {
    expect(compileSnippet(":theme(neon) .x { color: red }").css).toBe("");
    expect(compileSnippet(":theme(dark).x { color: red }").css).toBe("");
    expect(compileSnippet(".x :theme(dark) { color: red }").css).toBe("");
  });

  it("lets light-dark() through", () => {
    expect(compileSnippet(".vault-md-p { color: light-dark(#3b2a20, #ecdccb) }").ok).toBe(true);
  });
});

describe("compileSnippet — notes on what Live mode cannot show", () => {
  const notes = (source: string) =>
    compileSnippet(source).diagnostics.filter((d) => d.severity === "info").map((d) => d.message);

  it("notes list containers, nested line blocks and sibling combinators, and keeps them", () => {
    expect(notes(".vault-md-ul { padding-left: 2rem }")[0]).toMatch(/Read mode.*vault-md-ul/);
    expect(notes(".vault-md-blockquote .vault-md-p { color: red }")[0]).toMatch(/Read mode/);
    expect(notes(".vault-md-h1 + .vault-md-p { margin: 0 }")[0]).toMatch(/blank lines/);
    expect(compileSnippet(".vault-md-ul { padding-left: 2rem }").css).not.toBe("");
  });

  it("notes vertical margins on Live lines, once", () => {
    const messages = notes(".vault-md-h2 { margin-top: 2em } .vault-md-p { margin: 0 0 1em }");
    expect(messages).toEqual([expect.stringMatching(/Vertical margins.*Read mode only/)]);
    expect(notes(".vault-md-h2 { margin-inline: 2em; padding-top: 1em }")).toEqual([]);
    expect(notes(".vault-md-h2 .vault-md-em { margin-top: 1em }")).toEqual([]);
  });

  it("stays quiet for selectors that work in both", () => {
    expect(notes(".vault-md-li .vault-md-strong { color: red }")).toEqual([]);
    expect(notes(".vault-md-p, .vault-md-h2 { color: red }")).toEqual([]);
    expect(notes(".callout .vault-md-p { color: red }")).toEqual([]);
  });

  it("notes variables that are neither Vault's nor set in the snippet, once each", () => {
    const messages = notes(
      ".a { --snip-accent: red; color: var(--snip-accent); border-color: var(--snip-acent); background: var(--snip-acent) } .b { color: var(--foreground); --x: var(--callout-color) }",
    );
    expect(messages).toEqual([expect.stringMatching(/var\(--snip-acent\)/)]);
  });
});
