import type { Code, Root, RootContent } from "mdast";

import { visualFenceKind } from "@/lib/visuals/fence";

/**
 * Marks the fences Vault draws with `data-visual` on their `<code>`, which
 * `MarkdownDocument` turns into a `VisualBlock`. The info string's words after
 * the language don't reach the HTML tree any other way.
 */
export function remarkVisualFences() {
  return (tree: Root) => visit(tree);
}

function visit(node: Root | RootContent) {
  if (node.type === "code") mark(node);
  else if ("children" in node) for (const child of node.children) visit(child);
}

function mark(node: Code) {
  const kind = visualFenceKind([node.lang, node.meta].filter(Boolean).join(" "));
  if (kind) node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataVisual: kind } };
}
