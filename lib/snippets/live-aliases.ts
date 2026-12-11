import * as csstree from "css-tree";

/**
 * Live-mode parity for CSS snippets (docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md
 * §7.4). The editor's Live mode draws headings, emphasis, inline code, links,
 * quotes and list items as CodeMirror decorations with their own `vault-cm-*`
 * classes, not the published `vault-md-*` contract classes, and it cannot take
 * the contract classes itself: the app styles those globally, so a heading line
 * would pick up the read view's margins and sizes. Plain paragraph lines carry
 * `vault-cm-preview-paragraph` for this alone (2026-12-11, docs/34); a
 * paragraph over several source lines is several Live lines.
 *
 * Instead, the served sheet widens each contract class to also match its Live
 * counterpart: `.vault-md-h1` becomes `:is(.vault-md-h1, .vault-cm-preview-heading-1)`.
 * Specificity is unchanged (`:is()` takes its most specific argument, one
 * class either way), the scope prefix is untouched, and the Live classes exist
 * only inside the editor's scoped `.cm-content`, so read surfaces render
 * exactly as before. Blocks that Live mode renders through `MarkdownDocument`
 * (callouts, tables, embeds, math) already carry the contract classes.
 *
 * Exported for the guide and tests; keep it in step with the decorations in
 * `components/markdown/MarkdownEditor.tsx` and `docs/CSS_CONTRACT.md`.
 */
export const liveClassAliases: Readonly<Record<string, string>> = {
  "vault-md-h1": "vault-cm-preview-heading-1",
  "vault-md-h2": "vault-cm-preview-heading-2",
  "vault-md-h3": "vault-cm-preview-heading-3",
  "vault-md-h4": "vault-cm-preview-heading-4",
  "vault-md-h5": "vault-cm-preview-heading-5",
  "vault-md-h6": "vault-cm-preview-heading-6",
  "vault-md-p": "vault-cm-preview-paragraph",
  "vault-md-strong": "vault-cm-preview-bold",
  "vault-md-em": "vault-cm-preview-italic",
  "vault-md-code": "vault-cm-preview-code",
  "vault-md-link": "vault-cm-preview-link",
  "vault-md-wiki-link": "vault-cm-preview-wiki-link",
  "vault-md-blockquote": "vault-cm-preview-quote",
  "vault-md-li": "vault-cm-preview-list",
  "vault-md-hr": "vault-cm-preview-hr",
};

/**
 * Rewrites compiled (already sanitized and scope-prefixed) snippet CSS so its
 * contract-class selectors also match the Live editor's equivalents. Works on
 * the AST, so a class name inside a string (`content: ".vault-md-h1"`) is left
 * alone. Returns the input unchanged if it cannot be parsed, or if the output
 * would break the compiler's no-markup guarantee.
 */
export function addLiveClassAliases(compiledCss: string): string {
  if (!compiledCss || !compiledCss.includes("vault-md-")) {
    return compiledCss;
  }

  let ast: csstree.CssNode;
  try {
    ast = csstree.parse(compiledCss);
  } catch {
    return compiledCss;
  }

  let changed = false;
  csstree.walk(ast, {
    visit: "ClassSelector",
    enter(node, item, list) {
      const alias = Object.hasOwn(liveClassAliases, node.name)
        ? liveClassAliases[node.name]
        : undefined;
      if (!alias || !item || !list) {
        return;
      }
      const selector = csstree.parse(`:is(.${node.name}, .${alias})`, {
        context: "selector",
      }) as csstree.Selector;
      const replacement = selector.children.first;
      if (!replacement) {
        return;
      }
      list.replace(item, list.createItem(replacement));
      changed = true;
    },
  });

  if (!changed) {
    return compiledCss;
  }

  const out = csstree.generate(ast);
  if (out.includes("<")) {
    return compiledCss;
  }
  return out;
}
