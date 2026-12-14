import type { Root, RootContent } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { MAX_VISUAL_SOURCE_LENGTH, svgSize, visualFenceKind, type VisualKind } from "@/lib/visuals/fence";

export type VisualWarning = { line: number; message: string };

/**
 * What an agent should know about the drawn fences it just wrote, since it
 * can't see them: what won't draw or load, and what a phone will cut off. Text
 * matching, not a parse: the browser decides what runs, this only advises.
 * Fences already in `before` are left out.
 */
export function visualWarnings(markdown: string, before = ""): VisualWarning[] {
  const known = new Set(visualFences(before).map(fenceKey));
  return visualFences(markdown)
    .filter((fence) => !known.has(fenceKey(fence)))
    .flatMap((fence) => messagesFor(fence).map((message) => ({ line: fence.line, message })));
}

type VisualFence = { line: number; kind: VisualKind; source: string };

const fenceKey = (fence: VisualFence) => `${fence.kind}\n${fence.source}`;

function visualFences(markdown: string): VisualFence[] {
  // Most documents have none: skip the parse.
  if (!/(?:`{3}|~{3})[^\S\n]*(?:svg|html?\b.*\brender)\b/i.test(markdown)) return [];
  const fences: VisualFence[] = [];
  const visit = (node: Root | RootContent) => {
    if (node.type === "code") {
      const kind = visualFenceKind([node.lang, node.meta].filter(Boolean).join(" "));
      if (kind) fences.push({ kind, source: node.value, line: node.position?.start.line ?? 1 });
    } else if ("children" in node) {
      for (const child of node.children) visit(child);
    }
  };
  visit(unified().use(remarkParse).parse(markdown));
  return fences;
}

function messagesFor({ kind, source }: VisualFence): string[] {
  if (source.length > MAX_VISUAL_SOURCE_LENGTH) {
    return [`This visual is over ${MAX_VISUAL_SOURCE_LENGTH / 1024} KB, so its source is shown instead of a drawing.`];
  }

  const messages: string[] = [];
  const hasScript = /<script\b|<[^>]+\son[a-z]+\s*=|href\s*=\s*["']?\s*javascript:/i.test(source);

  if (kind === "svg" && !/<svg\b/i.test(source)) messages.push("There is no <svg> element, so nothing is drawn.");
  if (hasScript) {
    messages.push(
      kind === "html"
        ? "It has a script or an event handler. Vault doesn't run scripts, so readers see the source. Draw the finished result with HTML, CSS and SVG instead."
        : "Scripts and event handlers in an SVG are removed.",
    );
  }
  if (
    /<(?:img|image|use|source|video|audio|iframe|object|embed)\b[^>]*\s(?:src|href|xlink:href|data)\s*=\s*["']?\s*(?!data:|#)[^\s"'>]/i.test(source) ||
    /<link\b[^>]*stylesheet/i.test(source) ||
    /@import|url\(\s*['"]?\s*(?:https?:)?\/\//i.test(source)
  ) {
    messages.push("Nothing is loaded from elsewhere (pictures, fonts, stylesheets). Put everything in the block, or embed an uploaded image outside it.");
  }
  if (kind === "svg" && /<svg\b/i.test(source) && !svgSize(source)) {
    messages.push("The <svg> has no viewBox, so it can't scale to the reader's screen. Add one.");
  }
  return messages;
}
