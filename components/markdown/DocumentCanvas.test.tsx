import { renderToStaticMarkup } from "react-dom/server.node";
import { describe, expect, it } from "vitest";

import { DocumentCanvas } from "./DocumentCanvas";
import { compileSnippet } from "@/lib/snippets/compile";

const DOC = "22222222-2222-2222-2222-222222222222";
const css = compileSnippet(".vault-md-h1 { color: teal }").css;

/**
 * Where the snippet scope lands decides what a snippet can reach (S1 in
 * docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md §4). Read surfaces put it on the
 * canvas around the rendered body; the Live editor puts it on `.cm-content`,
 * so its canvas must carry the stylesheet but not the attribute, or the
 * snippet would match the editor chrome inside the wrapper too.
 */
describe("DocumentCanvas snippet scope", () => {
  it("scopes itself and injects one scoped sheet on read surfaces", () => {
    const html = renderToStaticMarkup(
      <DocumentCanvas documentId={DOC} snippetCss={css}>
        <p>body</p>
      </DocumentCanvas>,
    );
    expect(html).toContain(`data-vault-snippet-scope="${DOC}"`);
    expect(html.match(/<style/g)).toHaveLength(1);
    expect(html).toContain(`data-vault-snippet-for="${DOC}"`);
    expect(html).toContain(`[data-vault-snippet-scope="${DOC}"] .vault-md-h1`);
  });

  it("leaves the attribute to a descendant when asked (the Live editor)", () => {
    const html = renderToStaticMarkup(
      <DocumentCanvas documentId={DOC} snippetCss={css} scopeElement="cm-content">
        <div className="cm-editor" />
      </DocumentCanvas>,
    );
    // Its selectors target the editor's `.cm-content`, lifted over the
    // editor's own decoration styles.
    expect(html).toContain(
      `.cm-content.cm-content.cm-content[data-vault-snippet-scope="${DOC}"] .vault-md-h1`,
    );
    // The wrapper carries no scope; only the sheet's selectors mention it.
    expect(html.startsWith('<div class="vault-document-canvas"><style')).toBe(true);
    expect(html).not.toMatch(/<div[^>]*data-vault-snippet-scope/);
    expect(html.match(/<style/g)).toHaveLength(1);
  });

  it("is a bare wrapper without snippets (Source mode, opted-out viewers)", () => {
    const html = renderToStaticMarkup(
      <DocumentCanvas documentId={DOC} snippetCss={null}>
        <p>body</p>
      </DocumentCanvas>,
    );
    expect(html).not.toContain("data-vault-snippet-scope");
    expect(html).not.toContain("<style");
  });

  it("refuses an unsafe scope value", () => {
    const html = renderToStaticMarkup(
      <DocumentCanvas documentId={'x"] body [y="'} snippetCss={css}>
        <p>body</p>
      </DocumentCanvas>,
    );
    expect(html).not.toContain("<style");
    expect(html).not.toContain("data-vault-snippet-scope");
  });
});
