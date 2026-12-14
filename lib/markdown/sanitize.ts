import { defaultSchema, type Schema } from "hast-util-sanitize";

import { sanitizeClassList } from "@/lib/html-class";
import { sanitizeInlineStyle } from "@/lib/html-style";

/**
 * HTML sanitize schema for rendered document content. This is the app's primary
 * content security boundary: user-authored raw HTML (from markdown) is
 * restricted to this tag/attribute allowlist. The `className` and inline
 * `style` attributes are additionally filtered by `rehypeSanitizeContent`
 * (below), which must run AFTER `rehype-sanitize`.
 */
export const safeHtmlSchema: Schema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "article",
    "aside",
    "section",
    "header",
    "footer",
    "main",
    "nav",
    "figure",
    "figcaption",
    "details",
    "summary",
    "mark",
    "small",
    "sub",
    "sup",
    "kbd",
    "samp",
    "var",
    "abbr",
    "address",
    "dl",
    "dt",
    "dd",
    "time",
    "div",
    "span",
    "br",
    "img",
    "iframe",
    // Emitted by `remarkTasks` for `:due[…]` / `:done[…]` on a task item and
    // mapped to a date chip. Carries only its kind and a date value, which the
    // component re-validates; an authored copy can only display a date.
    "vault-task-date",
    "vault-task-priority",
    "vault-task-repeat",
    // `remarkTasks`: done/total over a task's direct subtasks. Two numbers.
    "vault-task-progress",
    // Emitted by `remarkInlineDirectives` for each claimed inline directive
    // (e.g. `:calc[…]`), and mapped to `ExtensionInlineHost` by react-markdown.
    // It must survive sanitization to reach that mapping, so it is allowed as a
    // tag — but it carries no content of its own, only the key below.
    "vault-extension-inline",
  ],
  attributes: {
    ...defaultSchema.attributes,
    "*": [
      ...(defaultSchema.attributes?.["*"] ?? []),
      "id",
      "title",
      "className",
      "style",
      "aria-label",
      "aria-describedby",
      "aria-hidden",
      "role",
    ],
    a: [
      ...(defaultSchema.attributes?.a ?? []),
      "href",
      "title",
      "target",
      "rel",
    ],
    abbr: [...(defaultSchema.attributes?.abbr ?? []), "title"],
    img: [
      ...(defaultSchema.attributes?.img ?? []),
      "src",
      "alt",
      "title",
      "width",
      "height",
      "loading",
    ],
    iframe: [
      "src",
      "title",
      "width",
      "height",
      "allow",
      "allowFullScreen",
      "allowfullscreen",
      "frameBorder",
      "frameborder",
      "loading",
      "referrerPolicy",
      "referrerpolicy",
      "sandbox",
      "style",
    ],
    input: [
      ...(defaultSchema.attributes?.input ?? []),
      "type",
      "checked",
      "disabled",
    ],
    time: [...(defaultSchema.attributes?.time ?? []), "dateTime"],
    // `remarkVisualFences`: the name of a fence to draw, looked up before use.
    // Authored, it does what the fence does.
    code: [...(defaultSchema.attributes?.code ?? []), "data-visual", "dataVisual"],
    // Scoped to the directive element rather than added to `"*"`: the key is
    // only meaningful on this tag, and widening the wildcard would let any
    // authored element carry it. Worst case for authored raw HTML is
    // re-displaying an occurrence already in the *same* document — the lookup
    // is built per render, so it reaches no private or cross-document data.
    "vault-task-repeat": ["data-value", "dataValue"],
    "vault-task-priority": ["data-value", "dataValue"],
    "vault-task-date": ["data-kind", "dataKind", "data-value", "dataValue"],
    "vault-task-progress": ["data-done", "dataDone", "data-total", "dataTotal"],
    // `[/]` and `[-]` task items (`remarkTasks`). Scoped to `li` for the same
    // reason as the calc key: it styles a checkbox and means nothing elsewhere.
    li: [...(defaultSchema.attributes?.li ?? []), "data-task-status", "dataTaskStatus"],
    // An unresolved `[[link]]`'s target, so the editor can create that
    // document when it's clicked (`transformWikiLinks`). Plain text.
    span: [...(defaultSchema.attributes?.span ?? []), "data-wiki-target", "dataWikiTarget"],
    "vault-extension-inline": ["data-extension-key", "dataExtensionKey"],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto"],
    src: ["http", "https"],
  },
  clobberPrefix: "vault-user-content-",
};

type HastNode = {
  type?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

function visitHastNode(node: HastNode, visitor: (node: HastNode) => void) {
  if (node.type === "element") {
    visitor(node);
  }

  for (const child of node.children ?? []) {
    visitHastNode(child, visitor);
  }
}

/**
 * Post-sanitize pass that filters the surviving `style` and `className`
 * attributes down to their respective allowlists. Must run AFTER
 * `rehype-sanitize` so it operates on the already tag/attribute-filtered tree.
 */
export function rehypeSanitizeContent() {
  return function transform(tree: HastNode) {
    visitHastNode(tree, (node) => {
      const style = sanitizeInlineStyle(node.properties?.style);

      if (style) {
        node.properties = { ...node.properties, style };
      } else if (node.properties && "style" in node.properties) {
        delete node.properties.style;
      }

      if (node.properties && "className" in node.properties) {
        const className = sanitizeClassList(node.properties.className);

        if (className) {
          node.properties.className = className;
        } else {
          delete node.properties.className;
        }
      }
    });
  };
}
