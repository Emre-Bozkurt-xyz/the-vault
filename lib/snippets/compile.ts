import * as csstree from "css-tree";
import type {
  CssNode,
  Declaration,
  List,
  Rule,
  Atrule,
  Selector,
  SelectorList,
} from "css-tree";

import { SNIPPET_LIMITS } from "@/lib/config/snippet-limits";
import { snippetScopeSelector } from "@/lib/snippets/scope";
import { isKnownSnippetVariable } from "@/lib/snippets/variables";

/**
 * Server-only CSS snippet compiler. Parses author CSS, drops anything unsafe,
 * scope-prefixes every selector, renames keyframes, and re-serializes from the
 * AST (never echoes source bytes). The output uses the scope placeholder from
 * lib/snippets/scope.ts and is the ONLY thing served to viewers.
 *
 * Safety model (see docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md §4):
 *  - no network: url()/image-set()/element()/@import/@font-face all removed
 *  - no escape: every selector prefixed under the document scope; :root/html/
 *    body rejected; position:fixed/sticky removed
 *  - no script: only declarative CSS survives; output rejects `<`/`>`
 *  - the root: `:scope` styles the scope element itself (the containment box),
 *    so it takes only inheritable typography, colour, background and
 *    variables (docs/34_SNIPPET_AUTHORING_PLAN.md)
 *
 * Severities: `error` fails the snippet, `warning` means something was
 * dropped, `info` means it was kept but will not apply everywhere (Read-only
 * selectors, unknown variables). Only errors change `ok`.
 */

export type SnippetDiagnostic = {
  severity: "error" | "warning" | "info";
  message: string;
  line?: number;
  column?: number;
};

export type SnippetCompileResult = {
  ok: boolean;
  css: string;
  diagnostics: SnippetDiagnostic[];
};

const allowedAtRules = new Set([
  "media",
  "supports",
  "container",
  "keyframes",
  "layer",
]);

const blockedValueFunctions = new Set([
  "url",
  "src",
  "image",
  "image-set",
  "-webkit-image-set",
  "cross-fade",
  "-webkit-cross-fade",
  "element",
  "-moz-element",
  "expression",
  "paint",
  "-webkit-canvas",
]);

// Property allowlist (kebab-case). The value scanner is the real safety net for
// url()/functions, so image-bearing properties are permitted here and cleaned
// by value. Perf/containment escape hatches are intentionally excluded.
const allowedProperties = new Set([
  // typography
  "color",
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "font-variant-numeric",
  "font-variant-caps",
  "font-feature-settings",
  "font-stretch",
  "font-kerning",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-align",
  "text-align-last",
  "text-decoration",
  "text-decoration-line",
  "text-decoration-color",
  "text-decoration-style",
  "text-decoration-thickness",
  "text-underline-offset",
  "text-transform",
  "text-indent",
  "text-shadow",
  "text-overflow",
  "text-wrap",
  "white-space",
  "word-break",
  "overflow-wrap",
  "word-wrap",
  "hyphens",
  "writing-mode",
  "direction",
  "unicode-bidi",
  "tab-size",
  "vertical-align",
  "list-style",
  "list-style-type",
  "list-style-position",
  "quotes",
  "content",
  "counter-reset",
  "counter-increment",
  "counter-set",
  "-webkit-text-fill-color",
  "-webkit-text-stroke",
  "-webkit-text-stroke-color",
  "-webkit-text-stroke-width",
  "-webkit-background-clip",
  "-webkit-box-orient",
  "-webkit-line-clamp",
  // color / background
  "background",
  "background-color",
  "background-image",
  "background-position",
  "background-position-x",
  "background-position-y",
  "background-size",
  "background-repeat",
  "background-clip",
  "background-origin",
  "background-attachment",
  "background-blend-mode",
  "mix-blend-mode",
  "opacity",
  "color-scheme",
  "accent-color",
  "caret-color",
  // box model
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-block",
  "margin-block-start",
  "margin-block-end",
  "margin-inline",
  "margin-inline-start",
  "margin-inline-end",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "padding-block",
  "padding-block-start",
  "padding-block-end",
  "padding-inline",
  "padding-inline-start",
  "padding-inline-end",
  "border",
  "border-width",
  "border-style",
  "border-color",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-style",
  "border-right-style",
  "border-bottom-style",
  "border-left-style",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-block",
  "border-inline",
  "border-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
  "border-collapse",
  "border-spacing",
  "outline",
  "outline-width",
  "outline-style",
  "outline-color",
  "outline-offset",
  "box-shadow",
  "box-sizing",
  "width",
  "height",
  "min-width",
  "min-height",
  "max-width",
  "max-height",
  "inline-size",
  "block-size",
  "min-inline-size",
  "max-inline-size",
  "min-block-size",
  "max-block-size",
  "aspect-ratio",
  "gap",
  "row-gap",
  "column-gap",
  // layout
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "inset",
  "inset-block",
  "inset-inline",
  "float",
  "clear",
  "z-index",
  "overflow",
  "overflow-x",
  "overflow-y",
  "overflow-wrap",
  "visibility",
  "object-fit",
  "object-position",
  "order",
  "flex",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "flex-direction",
  "flex-flow",
  "flex-wrap",
  "justify-content",
  "justify-items",
  "justify-self",
  "align-content",
  "align-items",
  "align-self",
  "place-content",
  "place-items",
  "place-self",
  "grid",
  "grid-template",
  "grid-template-columns",
  "grid-template-rows",
  "grid-template-areas",
  "grid-auto-columns",
  "grid-auto-rows",
  "grid-auto-flow",
  "grid-column",
  "grid-row",
  "grid-area",
  "grid-column-start",
  "grid-column-end",
  "grid-row-start",
  "grid-row-end",
  "columns",
  "column-count",
  "column-width",
  "column-gap",
  "column-rule",
  "column-span",
  // effects / motion
  "transform",
  "transform-origin",
  "transform-style",
  "perspective",
  "perspective-origin",
  "backface-visibility",
  "transition",
  "transition-property",
  "transition-duration",
  "transition-timing-function",
  "transition-delay",
  "animation",
  "animation-name",
  "animation-duration",
  "animation-timing-function",
  "animation-delay",
  "animation-iteration-count",
  "animation-direction",
  "animation-fill-mode",
  "animation-play-state",
  "filter",
  "backdrop-filter",
  "-webkit-backdrop-filter",
  "clip-path",
  "cursor",
  "pointer-events",
  "user-select",
  "scroll-behavior",
  "resize",
  "isolation",
]);

/**
 * What a `:scope` rule may set on the document root. The root is the
 * containment box (`app/styles/snippets.css`, in a lower layer than snippet
 * CSS), and in Live it is CodeMirror's `.cm-content`, so layout, position,
 * containment, overflow and box properties stay off it; inheritable text
 * styling, colours, backgrounds and variables are what a document-wide theme
 * needs.
 */
const rootAllowedProperties = new Set([
  "color",
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "font-variant-numeric",
  "font-variant-caps",
  "font-feature-settings",
  "font-stretch",
  "font-kerning",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-align",
  "text-transform",
  "text-shadow",
  "text-underline-offset",
  "text-decoration-color",
  "text-decoration-thickness",
  "hyphens",
  "quotes",
  "list-style-type",
  "accent-color",
  "caret-color",
  "background",
  "background-color",
  "background-image",
  "background-position",
  "background-size",
  "background-repeat",
]);

/**
 * `:theme(<name>)` at the start of a selector: a condition on the page root,
 * which the app's theme provider marks (`components/theme-provider.tsx`:
 * `.dark` for every dark scheme, `data-theme` for the chosen theme). It is only
 * ever an ancestor condition; the rule still styles inside the scope.
 */
export const snippetThemeConditions: Readonly<Record<string, string>> = {
  dark: "html.dark",
  light: "html:not(.dark)",
  midnight: 'html[data-theme="midnight"]',
  graphite: 'html[data-theme="graphite"]',
  paper: 'html[data-theme="paper"]',
};

/** Contract classes drawn as one Live line each (`lib/snippets/live-aliases.ts`). */
const lineLevelClasses = new Set([
  "vault-md-h1",
  "vault-md-h2",
  "vault-md-h3",
  "vault-md-h4",
  "vault-md-h5",
  "vault-md-h6",
  "vault-md-p",
  "vault-md-li",
  "vault-md-blockquote",
  "vault-md-hr",
]);

/** Contract classes Live mode never draws (list items are lines there). */
const readOnlyClasses = new Set(["vault-md-ul", "vault-md-ol"]);

const animationKeywords = new Set([
  "none",
  "initial",
  "inherit",
  "unset",
  "revert",
  "revert-layer",
  "linear",
  "ease",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "step-start",
  "step-end",
  "infinite",
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
  "forwards",
  "backwards",
  "both",
  "running",
  "paused",
]);

type Ctx = {
  diagnostics: SnippetDiagnostic[];
  ruleCount: number;
  keyframeRenames: Map<string, string>;
  usesMotion: boolean;
  keyframePrefix: string;
  aborted: boolean;
  /** Custom properties the snippet sets, and the ones it reads (first use). */
  definedVariables: Set<string>;
  usedVariables: Map<string, CssNode>;
  infoMessages: Set<string>;
};

/** A kept-but-limited note; each message once per snippet. */
function info(ctx: Ctx, message: string, node?: CssNode) {
  if (ctx.infoMessages.has(message)) {
    return;
  }
  ctx.infoMessages.add(message);
  const loc = node?.loc?.start;
  ctx.diagnostics.push({
    severity: "info",
    message,
    line: loc?.line,
    column: loc?.column,
  });
}

function warn(ctx: Ctx, message: string, node?: CssNode) {
  const loc = node?.loc?.start;
  ctx.diagnostics.push({
    severity: "warning",
    message,
    line: loc?.line,
    column: loc?.column,
  });
}

function error(ctx: Ctx, message: string, node?: CssNode) {
  const loc = node?.loc?.start;
  ctx.diagnostics.push({
    severity: "error",
    message,
    line: loc?.line,
    column: loc?.column,
  });
}

function listToArray<T extends CssNode>(list: List<T> | null | undefined): T[] {
  return list ? list.toArray() : [];
}

// Resource-loading / dangerous function names, matched by identifier so escapes
// and Raw custom-property values are covered even when the AST doesn't classify
// them as typed nodes.
const blockedFunctionPattern =
  /(?:^|[^\w-])(url|src|image|image-set|-webkit-image-set|cross-fade|-webkit-cross-fade|element|-moz-element|expression|paint|-webkit-canvas)\s*\(/i;

/** Validate a value node subtree: no url()/blocked functions/`<`/`>`. */
function valueIsSafe(value: CssNode, property: string): boolean {
  const isCustomProperty = property.startsWith("--");
  let safe = true;

  csstree.walk(value, (node) => {
    if (node.type === "Url") {
      safe = false;
    } else if (node.type === "Function") {
      if (blockedValueFunctions.has(node.name.toLowerCase())) {
        safe = false;
      }
    }
  });

  if (!safe) {
    return false;
  }

  const serialized = csstree.generate(value);

  // Only `<` can open a `</style>` breakout; `>` (child combinators, media
  // ranges) is harmless inside a style element.
  if (serialized.includes("<")) {
    return false;
  }

  // Defense-in-depth against escape-smuggled tokens the AST didn't classify.
  if (/expression\s*\(|javascript:|-moz-binding|behavior\s*:/i.test(serialized)) {
    return false;
  }

  // Custom-property values are parsed as Raw (unwalked), so the AST scan above
  // cannot see url()/image-set() inside them — string-scan as a fallback.
  if (isCustomProperty && blockedFunctionPattern.test(serialized)) {
    return false;
  }

  // position: fixed | sticky can escape the document body region.
  if (property === "position" && /\b(fixed|sticky)\b/i.test(serialized)) {
    return false;
  }

  return true;
}

function rewriteAnimationNames(value: CssNode, ctx: Ctx): boolean {
  // Rename identifiers that reference this snippet's own keyframes; reject the
  // declaration if it references an unknown (possibly app) keyframe name.
  let ok = true;

  csstree.walk(value, (node) => {
    if (node.type !== "Identifier") {
      return;
    }

    const name = node.name;
    const lower = name.toLowerCase();

    if (ctx.keyframeRenames.has(name)) {
      node.name = ctx.keyframeRenames.get(name) as string;
      return;
    }

    if (animationKeywords.has(lower)) {
      return;
    }

    // Timing functions like cubic-bezier are Function nodes, not identifiers.
    // A bare identifier that isn't a keyword or our keyframe is an unknown
    // (potentially app) animation name — reject to prevent hijacking.
    ok = false;
  });

  return ok;
}

const varReferencePattern = /var\(\s*(--[A-Za-z0-9_-]+)/g;

function recordVariables(property: string, value: string, decl: Declaration, ctx: Ctx) {
  if (property.startsWith("--")) {
    ctx.definedVariables.add(decl.property);
  }
  for (const match of value.matchAll(varReferencePattern)) {
    if (!ctx.usedVariables.has(match[1])) {
      ctx.usedVariables.set(match[1], decl);
    }
  }
}

function processDeclaration(
  decl: Declaration,
  ctx: Ctx,
  options: { root?: boolean } = {},
): string | null {
  const property = decl.property.toLowerCase();

  if (options.root && !property.startsWith("--") && !rootAllowedProperties.has(property)) {
    warn(
      ctx,
      `Dropped "${decl.property}" on :scope (the document root takes only typography, colours, backgrounds and variables; style its blocks instead)`,
      decl,
    );
    return null;
  }

  // Custom-property definitions (--foo) are allowed — including app theming
  // hooks like --callout-color — because a variable is inert until read by an
  // allowlisted property; the value is still scanned below.
  if (!property.startsWith("--") && !allowedProperties.has(property)) {
    warn(ctx, `Dropped declaration "${decl.property}" (property not allowed)`, decl);
    return null;
  }

  if (!valueIsSafe(decl.value, property)) {
    warn(ctx, `Dropped "${decl.property}" (value not allowed)`, decl);
    return null;
  }

  if (property === "animation" || property === "animation-name") {
    if (!rewriteAnimationNames(decl.value, ctx)) {
      warn(ctx, `Dropped "${decl.property}" (unknown animation name)`, decl);
      return null;
    }
  }

  if (property === "transition" || property.startsWith("transition") || property.startsWith("animation")) {
    ctx.usesMotion = true;
  }

  const value = csstree.generate(decl.value).trim();
  recordVariables(property, value, decl, ctx);
  const important = decl.important ? " !important" : "";
  const out = `${decl.property}: ${value}${important}`;

  // Read paragraphs and list items, and Live lines, set their own line height
  // from this variable (app/styles/components.css, MarkdownEditor's theme), so
  // a root line height reaches them as it would by inheritance.
  if (options.root && property === "line-height") {
    return `${out}; --vault-doc-line-height: ${value}${important}`;
  }

  return out;
}

function processDeclarationBlock(
  block: CssNode | null,
  ctx: Ctx,
  options: { root?: boolean } = {},
): string {
  const parts: string[] = [];

  for (const child of listToArray((block as { children?: List<CssNode> })?.children)) {
    if (child.type === "Declaration") {
      const out = processDeclaration(child, ctx, options);
      if (out) {
        parts.push(out);
      }
    } else if (child.type === "Rule") {
      // Nested style rules are not supported in V1 (scoping correctness).
      warn(ctx, "Dropped nested rule (not supported)", child);
    }
    // Atrules nested in a declaration block are dropped silently.
  }

  return parts.join("; ");
}

function selectorIsSafe(selector: Selector, ctx: Ctx): boolean {
  let safe = true;
  let combinatorCount = 0;

  csstree.walk(selector, (node) => {
    if (node.type === "Combinator") {
      combinatorCount += 1;
    } else if (node.type === "TypeSelector") {
      const name = node.name.toLowerCase();
      if (name === "html" || name === "body") {
        safe = false;
      }
    } else if (node.type === "PseudoClassSelector") {
      const name = node.name.toLowerCase();
      if (name === "root" || name === "host" || name === "host-context") {
        safe = false;
      }
    }
  });

  if (!safe) {
    warn(ctx, "Dropped selector (targets root/html/body)", selector);
    return false;
  }

  if (combinatorCount + 1 > SNIPPET_LIMITS.maxSelectorDepth) {
    warn(ctx, "Dropped selector (too complex)", selector);
    return false;
  }

  return true;
}

function isPseudo(node: CssNode | undefined, name: string): boolean {
  return node?.type === "PseudoClassSelector" && node.name.toLowerCase() === name;
}

function selectorOf(nodes: CssNode[]): Selector {
  return { type: "Selector", children: new csstree.List<CssNode>().fromArray(nodes) } as Selector;
}

/**
 * Notes, never drops, for selectors that cannot match the same way in Live
 * mode, where each heading, paragraph, list item and quote is its own line
 * and lists have no container.
 */
function noteReadOnlySelector(nodes: CssNode[], text: string, ctx: Ctx, at: CssNode) {
  const compounds: { classes: string[]; combinator: string | null }[] = [
    { classes: [], combinator: null },
  ];

  for (const node of nodes) {
    if (node.type === "Combinator") {
      compounds.push({ classes: [], combinator: node.name });
    } else {
      csstree.walk(node, (inner) => {
        if (inner.type === "ClassSelector") {
          compounds[compounds.length - 1].classes.push(inner.name);
        }
      });
    }
  }

  const isLine = (classes: string[]) => classes.some((name) => lineLevelClasses.has(name));

  for (let index = 0; index < compounds.length; index += 1) {
    const compound = compounds[index];
    const readOnly = compound.classes.find((name) => readOnlyClasses.has(name));
    if (readOnly) {
      info(
        ctx,
        `"${text}" applies in Read mode and on shared pages only: Live has no .${readOnly} (each item is a line), so style .vault-md-li for both`,
        at,
      );
    }

    const previous = compounds[index - 1];
    if (!previous || !isLine(previous.classes) || !isLine(compound.classes)) {
      continue;
    }
    if (compound.combinator === " " || compound.combinator === ">") {
      info(
        ctx,
        `"${text}" applies in Read mode and on shared pages only: in Live each block is its own line, never inside another`,
        at,
      );
    } else if (compound.combinator === "+" || compound.combinator === "~") {
      info(
        ctx,
        `"${text}" may not match in Live mode, where the blank lines between blocks are lines too`,
        at,
      );
    }
  }
}

type ScopedSelector = { text: string; root: boolean; lineSubject: boolean };

const verticalMarginProperties = new Set([
  "margin",
  "margin-top",
  "margin-bottom",
  "margin-block",
  "margin-block-start",
  "margin-block-end",
]);

/** Whether the selector's subject (its last compound) is a Live line class. */
function subjectIsLine(nodes: CssNode[]): boolean {
  let lastCombinator = -1;
  nodes.forEach((node, index) => {
    if (node.type === "Combinator") lastCombinator = index;
  });
  return nodes
    .slice(lastCombinator + 1)
    .some((node) => node.type === "ClassSelector" && lineLevelClasses.has(node.name));
}

/**
 * Scopes one selector under the document. Handles the two author forms that
 * start a selector, `:theme(<name>)` (a condition on the page root) and
 * `:scope` (the scope element itself, or the start of the chain), and drops
 * either anywhere else: in a plain stylesheet `:scope` would mean `:root`.
 */
function scopeSelector(selector: Selector, ctx: Ctx): ScopedSelector | null {
  const nodes = listToArray((selector as { children?: List<CssNode> }).children);
  let index = 0;
  let condition = "";

  if (isPseudo(nodes[0], "theme")) {
    const theme = csstree
      .generate(selectorOf(listToArray((nodes[0] as { children?: List<CssNode> }).children)))
      .trim()
      .toLowerCase();
    const resolved = Object.hasOwn(snippetThemeConditions, theme)
      ? snippetThemeConditions[theme]
      : undefined;
    if (!resolved) {
      warn(
        ctx,
        `Dropped selector (unknown theme "${theme}"; use ${Object.keys(snippetThemeConditions).join(", ")})`,
        selector,
      );
      return null;
    }
    const next = nodes[1];
    if (!next || next.type !== "Combinator" || next.name !== " ") {
      warn(ctx, "Dropped selector (:theme() goes first, then a space and the rest, e.g. `:theme(dark) :scope`)", selector);
      return null;
    }
    condition = `${resolved} `;
    index = 2;
  }

  let root = false;
  let chained = false;

  if (isPseudo(nodes[index], "scope") && !(nodes[index] as { children?: unknown }).children) {
    const after = nodes[index + 1];
    if (!after) {
      root = true;
    } else if (after.type === "Combinator") {
      chained = true;
      if (after.name === ">") {
        info(
          ctx,
          "`:scope >` matches different elements in Read (the rendered document) and Live (its lines); use `:scope` and a space",
          selector,
        );
      }
    } else {
      warn(ctx, "Dropped selector (:scope stands alone at the start, e.g. `:scope { … }` or `:scope .vault-md-p`)", selector);
      return null;
    }
    index += 1;
  }

  const rest = selectorOf(nodes.slice(index));
  let misplaced = false;
  csstree.walk(rest, (node) => {
    if (isPseudo(node, "scope") || isPseudo(node, "theme")) {
      misplaced = true;
    }
  });
  if (misplaced) {
    warn(ctx, "Dropped selector (:scope and :theme() only work at the start of a selector)", selector);
    return null;
  }

  if (root) {
    return { text: `${condition}${snippetScopeSelector}`, root: true, lineSubject: false };
  }

  if (!selectorIsSafe(rest, ctx)) {
    return null;
  }

  const restText = csstree.generate(rest);
  noteReadOnlySelector(nodes.slice(index), csstree.generate(selector), ctx, selector);

  return {
    text: chained
      ? `${condition}${snippetScopeSelector}${restText}`
      : `${condition}${snippetScopeSelector} ${restText}`,
    root: false,
    lineSubject: subjectIsLine(nodes.slice(index)),
  };
}

function scopeSelectorList(list: SelectorList, ctx: Ctx): ScopedSelector[] {
  const scoped: ScopedSelector[] = [];

  for (const selector of listToArray<Selector>(
    (list as { children?: List<Selector> }).children,
  )) {
    if (selector.type !== "Selector") {
      continue;
    }
    const out = scopeSelector(selector, ctx);
    if (out) {
      scoped.push(out);
    }
  }

  return scoped;
}

function processRule(rule: Rule, ctx: Ctx): string | null {
  ctx.ruleCount += 1;
  if (ctx.ruleCount > SNIPPET_LIMITS.maxRules) {
    error(ctx, `Too many rules (max ${SNIPPET_LIMITS.maxRules})`, rule);
    ctx.aborted = true;
    return null;
  }

  const prelude = rule.prelude;
  if (!prelude || prelude.type !== "SelectorList") {
    return null;
  }

  const scoped = scopeSelectorList(prelude, ctx);
  const rootSelectors = scoped.filter((entry) => entry.root).map((entry) => entry.text);
  const blockSelectors = scoped.filter((entry) => !entry.root).map((entry) => entry.text);
  const out: string[] = [];

  // A list that names the root and blocks (`:scope, .x`) becomes two rules,
  // so the root keeps its narrower allowlist.
  if (rootSelectors.length > 0) {
    const body = processDeclarationBlock(rule.block, ctx, { root: true });
    if (body) {
      out.push(`${rootSelectors.join(", ")} { ${body} }`);
    }
  }
  if (blockSelectors.length > 0) {
    if (scoped.some((entry) => entry.lineSubject)) {
      const margin = listToArray((rule.block as { children?: List<CssNode> })?.children).find(
        (child): child is Declaration =>
          child.type === "Declaration" && verticalMarginProperties.has(child.property.toLowerCase()),
      );
      if (margin) {
        info(
          ctx,
          `Vertical margins on headings, paragraphs, list items and quotes apply in Read mode only: Live ignores them so the caret stays where you click (use padding, or rely on the blank lines between blocks)`,
          margin,
        );
      }
    }
    const body = processDeclarationBlock(rule.block, ctx);
    if (body) {
      out.push(`${blockSelectors.join(", ")} { ${body} }`);
    }
  }

  return out.length > 0 ? out.join("\n") : null;
}

function processKeyframes(atrule: Atrule, ctx: Ctx): string | null {
  const originalName =
    atrule.prelude && atrule.prelude.type === "AtrulePrelude"
      ? csstree.generate(atrule.prelude).trim()
      : "";

  if (!originalName) {
    return null;
  }

  const newName = ctx.keyframeRenames.get(originalName);
  if (!newName) {
    return null;
  }

  const frames: string[] = [];
  for (const frame of listToArray((atrule.block as { children?: List<CssNode> })?.children)) {
    if (frame.type !== "Rule") {
      continue;
    }
    const selectorText = frame.prelude
      ? csstree.generate(frame.prelude)
      : "";
    const body = processDeclarationBlock(frame.block, ctx);
    if (selectorText && body) {
      frames.push(`${selectorText} { ${body} }`);
    }
  }

  if (frames.length === 0) {
    return null;
  }

  return `@keyframes ${newName} { ${frames.join(" ")} }`;
}

function processAtrule(atrule: Atrule, ctx: Ctx): string | null {
  const name = atrule.name.toLowerCase();

  if (!allowedAtRules.has(name)) {
    warn(ctx, `Dropped @${atrule.name} (at-rule not allowed)`, atrule);
    return null;
  }

  if (name === "keyframes") {
    return processKeyframes(atrule, ctx);
  }

  // media / supports / container / layer: keep prelude, recurse into block.
  const prelude = atrule.prelude ? csstree.generate(atrule.prelude) : "";

  if (!atrule.block) {
    // e.g. `@layer a, b;` statement — harmless, but drop for simplicity.
    return null;
  }

  const inner = processNodeList((atrule.block as { children?: List<CssNode> }).children, ctx);
  if (!inner || ctx.aborted) {
    return null;
  }

  const head = prelude ? `@${atrule.name} ${prelude}` : `@${atrule.name}`;
  return `${head} { ${inner} }`;
}

function processNodeList(
  list: List<CssNode> | undefined,
  ctx: Ctx,
): string {
  const parts: string[] = [];

  for (const node of listToArray(list)) {
    if (ctx.aborted) {
      break;
    }
    if (node.type === "Rule") {
      const out = processRule(node, ctx);
      if (out) {
        parts.push(out);
      }
    } else if (node.type === "Atrule") {
      const out = processAtrule(node, ctx);
      if (out) {
        parts.push(out);
      }
    }
    // Raw, Comment, and anything else are dropped.
  }

  return parts.join("\n");
}

function collectKeyframeNames(ast: CssNode, ctx: Ctx) {
  csstree.walk(ast, (node) => {
    if (node.type === "Atrule" && node.name.toLowerCase() === "keyframes") {
      const name =
        node.prelude && node.prelude.type === "AtrulePrelude"
          ? csstree.generate(node.prelude).trim()
          : "";
      if (name && !ctx.keyframeRenames.has(name)) {
        ctx.keyframeRenames.set(name, `snip-${ctx.keyframePrefix}-${name}`);
      }
    }
  });
}

function randomPrefix(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36)).join("").slice(0, 8);
}

export function compileSnippet(source: string): SnippetCompileResult {
  const diagnostics: SnippetDiagnostic[] = [];

  const bytes = new TextEncoder().encode(source).length;
  if (bytes > SNIPPET_LIMITS.maxSourceBytes) {
    return {
      ok: false,
      css: "",
      diagnostics: [
        {
          severity: "error",
          message: `Snippet too large (${bytes} bytes; max ${SNIPPET_LIMITS.maxSourceBytes})`,
        },
      ],
    };
  }

  let ast: CssNode;
  try {
    ast = csstree.parse(source, {
      positions: true,
      onParseError(err) {
        diagnostics.push({
          severity: "error",
          message: err.message,
          line: (err as { line?: number }).line,
          column: (err as { column?: number }).column,
        });
      },
    });
  } catch (err) {
    return {
      ok: false,
      css: "",
      diagnostics: [
        {
          severity: "error",
          message: err instanceof Error ? err.message : "Failed to parse CSS",
        },
      ],
    };
  }

  if (ast.type !== "StyleSheet") {
    return {
      ok: false,
      css: "",
      diagnostics: [{ severity: "error", message: "Invalid stylesheet" }],
    };
  }

  const ctx: Ctx = {
    diagnostics,
    ruleCount: 0,
    keyframeRenames: new Map(),
    usesMotion: false,
    keyframePrefix: randomPrefix(),
    aborted: false,
    definedVariables: new Set(),
    usedVariables: new Map(),
    infoMessages: new Set(),
  };

  collectKeyframeNames(ast, ctx);

  let css = processNodeList(
    (ast as { children?: List<CssNode> }).children,
    ctx,
  );

  for (const [name, node] of ctx.usedVariables) {
    if (!ctx.definedVariables.has(name) && !isKnownSnippetVariable(name)) {
      info(
        ctx,
        `var(${name}) is neither a Vault variable nor set in this snippet, so it falls back (check the name)`,
        node,
      );
    }
  }

  if (ctx.usesMotion && css) {
    // Honor prefers-reduced-motion regardless of snippet content (invariant S6).
    css += `\n@media (prefers-reduced-motion: reduce) { ${snippetScopeSelector} *, ${snippetScopeSelector} *::before, ${snippetScopeSelector} *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; } }`;
  }

  const bytesOut = new TextEncoder().encode(css).length;
  if (bytesOut > SNIPPET_LIMITS.maxCompiledBytes) {
    error(ctx, `Compiled output too large (${bytesOut} bytes)`);
  }

  // Final belt-and-braces: compiled output must never contain markup. Only
  // `<` can start a `</style>` breakout, so `>` (`.a > .b`, `(width > 600px)`)
  // is allowed.
  if (css.includes("<")) {
    return {
      ok: false,
      css: "",
      diagnostics: [
        ...diagnostics,
        { severity: "error", message: "Compiled output contained markup" },
      ],
    };
  }

  const ok = !diagnostics.some((d) => d.severity === "error");

  return { ok, css: ok ? css : "", diagnostics };
}
