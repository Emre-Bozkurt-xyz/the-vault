import type { Root, RootContent } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { visualVariableNames } from "@/lib/visuals/variables";
import { drawnFence, extensionFences, type DrawnFence } from "@/lib/extension-host/fences";
import { MAX_VISUAL_SOURCE_LENGTH, svgSize, type VisualKind } from "@/lib/visuals/fence";

export type VisualWarning = { line: number; message: string };

/** A drawn fence in a document: core's or an extension's (`lib/extension-host/fences.ts`). */
export type WrittenFence = { line: number; fence: DrawnFence; source: string };

/**
 * What an agent should know about the drawn fences it just wrote, since it
 * can't see them: what won't draw or load, and what a phone will cut off. Text
 * matching, not a parse: the browser decides what runs, this only advises.
 * Fences already in `before` are left out. An extension's fences are checked
 * by the extension, on the server (`extensionFenceWarnings`).
 */
export function visualWarnings(markdown: string, before = ""): VisualWarning[] {
  return newDrawnFences(markdown, before).flatMap(({ line, fence, source }) =>
    fence.owner === null ? messagesFor({ kind: fence.name, source }).map((message) => ({ line, message })) : [],
  );
}

/** The drawn fences in `markdown` that `before` does not already have. */
export function newDrawnFences(markdown: string, before = ""): WrittenFence[] {
  const known = new Set(drawnFences(before).map(fenceKey));
  return drawnFences(markdown).filter((fence) => !known.has(fenceKey(fence)));
}

const fenceKey = ({ fence, source }: WrittenFence) => `${fence.owner ?? ""}\n${fence.name}\n${source}`;

const extensionNames = [...extensionFences.keys()].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const mayHaveDrawnFence = new RegExp(
  `(?:\`{3}|~{3})[^\\S\\n]*(?:svg|html?\\b.*\\brender${extensionNames.map((name) => `|${name}`).join("")})\\b`,
  "i",
);

function drawnFences(markdown: string): WrittenFence[] {
  // Most documents have none: skip the parse.
  if (!mayHaveDrawnFence.test(markdown)) return [];
  const fences: WrittenFence[] = [];
  const visit = (node: Root | RootContent) => {
    if (node.type === "code") {
      const fence = drawnFence([node.lang, node.meta].filter(Boolean).join(" "));
      if (fence) fences.push({ fence, source: node.value, line: node.position?.start.line ?? 1 });
    } else if ("children" in node) {
      for (const child of node.children) visit(child);
    }
  };
  visit(unified().use(remarkParse).parse(markdown));
  return fences;
}

function messagesFor({ kind, source }: { kind: VisualKind; source: string }): string[] {
  if (source.length > MAX_VISUAL_SOURCE_LENGTH) {
    return [`This visual is over ${MAX_VISUAL_SOURCE_LENGTH / 1024} KB, so its source is shown instead of a drawing.`];
  }

  const messages: string[] = [];
  const hasScript = /<script\b|<[^>]+\son[a-z]+\s*=|href\s*=\s*["']?\s*javascript:/i.test(source);

  if (kind === "svg" && !/<svg\b/i.test(source)) messages.push("There is no <svg> element, so nothing is drawn.");
  if (hasScript && kind === "svg") {
    messages.push("Scripts and event handlers in an svg fence are removed. Use an html render fence for anything interactive.");
  }
  if (
    /<(?:script|img|image|use|source|video|audio|iframe|object|embed)\b[^>]*\s(?:src|href|xlink:href|data)\s*=\s*["']?\s*(?!data:|#)[^\s"'>]/i.test(source) ||
    /<link\b[^>]*stylesheet/i.test(source) ||
    /@import|url\(\s*['"]?\s*(?:https?:)?\/\//i.test(source)
  ) {
    messages.push("Nothing is loaded from elsewhere (scripts, libraries, pictures, fonts, stylesheets). Put everything in the block, or embed an uploaded image outside it.");
  }
  if (kind === "svg" && /<svg\b/i.test(source) && !svgSize(source)) {
    messages.push("The <svg> has no viewBox, so it can't scale to the reader's screen. Add one.");
  }
  const unknown = unknownVariables(source);
  if (unknown.length > 0) {
    messages.push(
      `${unknown.join(", ")} ${unknown.length === 1 ? "is not a variable" : "are not variables"} here and the block doesn't define ${unknown.length === 1 ? "it" : "them"}, so what uses ${unknown.length === 1 ? "it" : "them"} has no effect. get_visual_guide lists the variables.`,
    );
  }
  return messages;
}

/** Variables read without a fallback that neither Vault nor the block defines. */
function unknownVariables(source: string) {
  const read = Array.from(source.matchAll(/var\(\s*(--[\w-]+)\s*\)/g), (match) => match[1]);
  // Set in CSS, or by a script: `--x: 1`, `setProperty("--x", …)`.
  const defines = (name: string) => new RegExp(`${name}\\s*(?::|["'\`]\\s*[,\\]])`).test(source);
  return [...new Set(read)].filter((name) => !visualVariableNames.has(name) && !defines(name));
}
