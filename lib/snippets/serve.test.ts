import { describe, expect, it } from "vitest";

import { compileSnippet } from "@/lib/snippets/compile";
import { addLiveClassAliases } from "@/lib/snippets/live-aliases";
import {
  applySnippetScope,
  snippetScopeAttribute,
} from "@/lib/snippets/scope";

/**
 * End-to-end guarantee of the serve path an attacker would hit:
 * author CSS -> compile -> scope substitution (what DocumentCanvas injects).
 * Proves the served stylesheet is inert and confined to one document.
 */
function serve(source: string, documentId: string) {
  const { css } = compileSnippet(source);
  return applySnippetScope(css, documentId);
}

const DOC = "11111111-1111-1111-1111-111111111111";

describe("snippet serve path", () => {
  it("scopes every rule to the target document and drops escape attempts", () => {
    const attack = `
      /* try to cover the whole app */
      body { background: red }
      :root { --x: 1 }
      .overlay { position: fixed; inset: 0; background: url(https://evil/x); z-index: 99999 }
      html .spoof { content: "sign in" }
      .vault-md-h1 { color: teal }
    `;

    const served = serve(attack, DOC);
    expect(served).not.toBeNull();
    const css = served as string;

    // Only the legitimate rule survives, and it is scoped to this document.
    expect(css).toContain(`[${snippetScopeAttribute}="${DOC}"] .vault-md-h1`);
    expect(css).toContain("color: teal");

    // No escape vectors remain anywhere in the served output.
    expect(css).not.toContain("position: fixed");
    expect(css).not.toContain("url(");
    expect(css).not.toContain("evil");
    expect(css).not.toMatch(/(^|\s|,)body\s*\{/);
    expect(css).not.toMatch(/(^|\s|,):root/);
    expect(css).not.toMatch(/(^|\s|,)html\s/);

    // The scope placeholder is fully substituted (no leftover tokens).
    expect(css).not.toContain("%VAULT_SNIPPET_SCOPE%");
  });

  it("refuses to substitute an unsafe scope value", () => {
    const { css } = compileSnippet(".vault-md-h1 { color: red }");
    expect(applySnippetScope(css, 'x"] , body [y="')).toBeNull();
  });

  it("produces an empty serve when nothing survives compilation", () => {
    expect(serve("body { color: red }", DOC)).toBe("");
  });

  it("puts a :scope rule on the Live editor's content element, theme condition outside", () => {
    const { css } = compileSnippet(":scope { color: #3b2a20 } :theme(dark) :scope { color: #ecdccb } .vault-md-p { margin: 0 }");
    const served = applySnippetScope(addLiveClassAliases(css), DOC, { element: "cm-content" }) as string;
    // Compare without the formatting (the alias pass reserializes only when it widens something).
    const live = served.replace(/\s*([{}:;])\s*/g, "$1");
    const scoped = `.cm-content.cm-content.cm-content[${snippetScopeAttribute}="${DOC}"]`;
    expect(live.startsWith(`${scoped}{color:#3b2a20}`)).toBe(true);
    expect(live).toContain(`html.dark ${scoped}{color:#ecdccb}`);
    // Paragraphs are real wrapper elements in Live (docs/35): served as written.
    expect(live).toContain(`${scoped} .vault-md-p{margin:0}`);
  });
});
