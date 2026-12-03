/**
 * Shared constants for CSS snippet scoping. The compiler rewrites every snippet
 * selector to be a descendant of `[data-vault-snippet-scope="<token>"]`, using
 * the placeholder token below. At render time the placeholder is replaced with
 * the concrete document id, which is also set as the attribute value on the
 * document canvas — so a snippet can only ever match inside its own document.
 */

export const snippetScopeAttribute = "data-vault-snippet-scope";

/** Placeholder used in stored compiled CSS; substituted per render. */
export const snippetScopePlaceholder = "%VAULT_SNIPPET_SCOPE%";

export const snippetScopeSelector = `[${snippetScopeAttribute}="${snippetScopePlaceholder}"]`;

/** A concrete scope value must be a plain document id (uuid-ish, safe chars). */
export function isValidSnippetScope(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

/**
 * Substitute the placeholder in compiled CSS with a concrete, validated scope
 * value. Returns null if the scope value is unsafe (never inject user text).
 */
export function applySnippetScope(
  compiledCss: string,
  scope: string,
  options: { element?: SnippetScopeElement } = {},
): string | null {
  if (!isValidSnippetScope(scope)) {
    return null;
  }

  const scoped = options.element
    ? compiledCss
        .split(snippetScopeSelector)
        .join(`${snippetScopeElements[options.element]}[${snippetScopeAttribute}="${scope}"]`)
    : compiledCss;

  return scoped.split(snippetScopePlaceholder).join(scope);
}

/**
 * Where a surface puts the scope attribute, when it is not the canvas itself.
 * `cm-content`: the Live editor scopes CodeMirror's `.cm-content`. The class
 * is repeated to lift every snippet rule by three classes there, over the
 * editor's own Live decoration styles (theme rules up to four classes deep,
 * e.g. inline code's frame), so a snippet looks in Live as it does on the read
 * surfaces, where app styles are shallow. Constants only: no user text.
 */
const snippetScopeElements = {
  "cm-content": ".cm-content.cm-content.cm-content",
} as const;

export type SnippetScopeElement = keyof typeof snippetScopeElements;
