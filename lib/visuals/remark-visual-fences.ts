import type { Code, Root, RootContent } from "mdast";

import { drawnFence } from "@/lib/extension-host/fences";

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
  const fence = drawnFence([node.lang, node.meta].filter(Boolean).join(" "));
  if (fence) node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataVisual: fence.name } };
}
