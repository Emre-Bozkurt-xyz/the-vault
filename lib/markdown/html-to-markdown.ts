import type { Element, ElementContent, Root, RootContent } from "hast";
import { fromHtmlIsomorphic } from "hast-util-from-html-isomorphic";

/**
 * Clipboard HTML (a web page, Google Docs, Word) to Vault Markdown, for the
 * editor's paste handler (`components/markdown/paste-html.ts`).
 *
 * The HTML is parsed into a syntax tree, never rendered: in the browser that is
 * `DOMParser` (an inert document: no scripts run, no images load), under Node
 * parse5. The tree is walked once into a small block/run model and printed
 * with Vault's conventions (`-` bullets, `**bold**`, `*italic*`, fenced code,
 * GFM tables). Inline formatting is tracked as marks on text runs rather than
 * nested elements, so Google Docs' span soup (`font-weight:700` on every span)
 * merges back into one `**…**`.
 *
 * Returns null whenever the plain-text paste should win: the HTML adds nothing
 * over its text (only paragraphs and line breaks), it came from a code editor
 * (VS Code's `vscode-editor-data`, a CodeMirror DOM, or text that is all
 * monospace), or it is empty after cleaning.
 */

export type HtmlPaste = {
  /** The Markdown to insert, without leading or trailing blank lines. */
  markdown: string;
  /** False when it is one paragraph, which can go inline in a line of text. */
  block: boolean;
  /** True when it holds text, not just images (wins over a clipboard image file). */
  hasText: boolean;
};

/** Clipboards this large paste as plain text rather than being parsed. */
const MAX_HTML_LENGTH = 4_000_000;

export function htmlClipboardToMarkdown(
  html: string,
  types: readonly string[] = [],
): HtmlPaste | null {
  if (!html.trim() || html.length > MAX_HTML_LENGTH) return null;
  // VS Code (and other Monaco editors) mark their copies; their HTML is
  // syntax-highlighted code that belongs in the document as typed.
  if (types.includes("vscode-editor-data")) return null;

  const tree = fromHtmlIsomorphic(html);
  const body = findBody(tree);
  if (fromCodeEditor(body)) return null;
  if (isAllMonospace(body)) return null;

  const blocks = collectBlocks(body.children, rootContext);
  if (!blocks.length || addsNothing(blocks)) return null;

  const markdown = printBlocks(blocks).trim();
  if (!markdown) return null;
  return {
    markdown,
    block: !(blocks.length === 1 && blocks[0].type === "paragraph"),
    hasText: blocks.some(blockHasText),
  };
}

// ---------------------------------------------------------------------------
// Model

type Marks = {
  readonly strong: boolean;
  readonly emphasis: boolean;
  readonly strike: boolean;
  readonly code: boolean;
  readonly link: string | null;
};

type Run =
  | { kind: "text"; value: string; marks: Marks }
  | { kind: "image"; url: string; alt: string; marks: Marks }
  | { kind: "break" };

type Align = "left" | "center" | "right" | null;

type Block =
  | { type: "paragraph"; runs: Run[] }
  | { type: "heading"; depth: number; runs: Run[] }
  | { type: "code"; lang: string; value: string }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "blockquote"; children: Block[] }
  | { type: "table"; align: Align[]; rows: Run[][][] }
  | { type: "rule" };

type ListItem = { checked: boolean | null; children: Block[] };

type Context = {
  marks: Marks;
  /** A code language named by an ancestor (GitHub's `highlight-source-js`). */
  langHint: string;
};

const noMarks: Marks = { strong: false, emphasis: false, strike: false, code: false, link: null };
const rootContext: Context = { marks: noMarks, langHint: "" };

/** Accumulates a container's blocks, with the paragraph being built in `runs`. */
class Collector {
  blocks: Block[] = [];
  runs: Run[] = [];

  flush() {
    for (const runs of splitParagraphs(this.runs)) {
      this.blocks.push({ type: "paragraph", runs });
    }
    this.runs = [];
  }

  block(block: Block) {
    this.flush();
    this.blocks.push(block);
  }
}

// ---------------------------------------------------------------------------
// Tree helpers

const DROPPED = new Set([
  "applet", "area", "audio", "base", "button", "canvas", "datalist", "embed",
  "frame", "frameset", "head", "iframe", "input", "link", "map", "math",
  "meta", "noscript", "object", "option", "param", "script", "select", "slot",
  "source", "style", "svg", "template", "textarea", "title", "track", "video",
]);

const BLOCK_CONTAINERS = new Set([
  "address", "article", "aside", "body", "caption", "center", "dd", "details",
  "dialog", "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure",
  "footer", "form", "header", "hgroup", "html", "legend", "li", "main", "menu",
  "nav", "p", "search", "section", "summary", "tbody", "td", "tfoot", "th",
  "thead", "tr",
]);

const BLOCK_TAGS = new Set([
  ...BLOCK_CONTAINERS,
  "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "ol", "pre", "table", "ul",
]);

const MONOSPACE_FONT =
  /\b(monospace|consolas|courier|menlo|monaco|fira (?:code|mono)|source code pro|jetbrains mono|sf mono|cascadia|roboto mono|ubuntu mono|dejavu sans mono|liberation mono|lucida console|droid sans mono|ibm plex mono|inconsolata)\b/i;

const CODE_TAGS = new Set(["code", "kbd", "pre", "samp", "tt"]);

function tagOf(node: Element) {
  return node.tagName.toLowerCase();
}

function findBody(tree: Root): Root | Element {
  const html = tree.children.find(
    (child): child is Element => child.type === "element" && tagOf(child) === "html",
  );
  const body = html?.children.find(
    (child): child is Element => child.type === "element" && tagOf(child) === "body",
  );
  return body ?? html ?? tree;
}

function classes(node: Element): string[] {
  const value = node.properties.className;
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" ? value.split(/\s+/) : [];
}

function stringProp(node: Element, name: string): string {
  const value = node.properties[name];
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.join(" ");
  return "";
}

/** Inline CSS as a map; a repeated property keeps its last value, as CSS does. */
function styleOf(node: Element): Map<string, string> {
  const styles = new Map<string, string>();
  for (const declaration of stringProp(node, "style").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().toLowerCase().replace(/\s*!important$/, "");
    if (name) styles.set(name, value);
  }
  return styles;
}

function isHidden(node: Element, style: Map<string, string>) {
  return node.properties.hidden === true || style.get("display") === "none";
}

type Node = RootContent | ElementContent;

function isElement(node: Node): node is Element {
  return node.type === "element";
}

// ---------------------------------------------------------------------------
// Rejections

/** HTML copied out of a CodeMirror (Vault's own editor included) or Monaco DOM. */
function fromCodeEditor(body: Root | Element) {
  let found = false;
  const visit = (nodes: Node[]) => {
    for (const node of nodes) {
      if (found || !isElement(node)) continue;
      if (classes(node).some((name) => /^(cm-(line|content|editor)|view-lines?|monaco-editor)$/.test(name))) {
        found = true;
        return;
      }
      visit(node.children);
    }
  };
  visit(body.children);
  return found;
}

/**
 * True when every visible character is code: inside `<pre>`/`<code>` or set in
 * a monospace font (the nearest declared `font-family` wins). That is what a
 * code editor or terminal puts on the clipboard, and it belongs in the
 * document verbatim.
 */
function isAllMonospace(body: Root | Element) {
  let sawText = false;
  let sawProse = false;
  // `inCode`: inside `<pre>`/`<code>`, whatever fonts nest further in.
  const visit = (nodes: Node[], mono: boolean, inCode: boolean) => {
    for (const node of nodes) {
      if (sawProse) return;
      if (node.type === "text") {
        if (node.value.trim()) {
          sawText = true;
          if (!mono) sawProse = true;
        }
        continue;
      }
      if (!isElement(node)) continue;
      const tag = tagOf(node);
      if (DROPPED.has(tag)) continue;
      const style = styleOf(node);
      if (isHidden(node, style)) continue;
      const childInCode = inCode || CODE_TAGS.has(tag);
      const family = style.get("font-family");
      const childMono = childInCode || (family ? MONOSPACE_FONT.test(family) : mono);
      visit(node.children, childMono, childInCode);
    }
  };
  visit(body.children, false, false);
  return sawText && !sawProse;
}

function addsNothing(blocks: Block[]) {
  return blocks.every(
    (block) =>
      block.type === "paragraph" &&
      block.runs.every(
        (run) =>
          run.kind === "break" ||
          (run.kind === "text" &&
            !run.marks.strong &&
            !run.marks.emphasis &&
            !run.marks.strike &&
            !run.marks.code &&
            !run.marks.link),
      ),
  );
}

function blockHasText(block: Block): boolean {
  switch (block.type) {
    case "paragraph":
    case "heading":
      return block.runs.some((run) => run.kind === "text" && run.value.trim() !== "");
    case "code":
      return block.value.trim() !== "";
    case "list":
      return block.items.some((item) => item.children.some(blockHasText));
    case "blockquote":
      return block.children.some(blockHasText);
    case "table":
      return block.rows.some((row) =>
        row.some((cell) => cell.some((run) => run.kind === "text" && run.value.trim() !== "")),
      );
    case "rule":
      return false;
  }
}

// ---------------------------------------------------------------------------
// URLs

/** `https://www.google.com/url?q=<target>` (links in published Google Docs). */
function unwrapGoogleRedirect(url: URL): URL {
  if (/^(www\.)?google\.[a-z.]+$/.test(url.hostname) && url.pathname === "/url") {
    const target = url.searchParams.get("q") ?? url.searchParams.get("url");
    if (target) {
      try {
        return new URL(target);
      } catch {
        return url;
      }
    }
  }
  return url;
}

/**
 * The URL if it is absolute and of an allowed scheme, else null. Relative URLs
 * are dropped: their base (the page copied from) is unknown.
 */
function safeUrl(raw: string, schemes: readonly string[]): string | null {
  // Browsers ignore ASCII whitespace and controls inside a URL
  // (`java\nscript:`), so the check must too.
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!cleaned) return null;
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  const unwrapped = unwrapGoogleRedirect(parsed);
  if (!schemes.includes(unwrapped.protocol)) return null;
  return unwrapped === parsed ? cleaned : unwrapped.href;
}

const LINK_SCHEMES = ["http:", "https:", "mailto:"] as const;
const IMAGE_SCHEMES = ["http:", "https:"] as const;

// ---------------------------------------------------------------------------
// Walking

function marksFor(node: Element, tag: string, style: Map<string, string>, marks: Marks): Marks {
  let { strong, emphasis, strike, code, link } = marks;
  if (tag === "strong" || tag === "b") strong = true;
  if (tag === "em" || tag === "i" || tag === "cite" || tag === "dfn" || tag === "var") emphasis = true;
  if (tag === "del" || tag === "s" || tag === "strike") strike = true;
  if (tag === "code" || tag === "kbd" || tag === "samp" || tag === "tt") code = true;

  const weight = style.get("font-weight");
  if (weight) {
    if (/^(bold|bolder|[6-9]00)$/.test(weight)) strong = true;
    // Google Docs wraps the whole copy in `<b style="font-weight:normal">`.
    else if (/^(normal|lighter|[1-5]00)$/.test(weight)) strong = false;
  }
  const fontStyle = style.get("font-style");
  if (fontStyle) {
    if (/^(italic|oblique)/.test(fontStyle)) emphasis = true;
    else if (fontStyle === "normal") emphasis = false;
  }
  const decoration = style.get("text-decoration-line") ?? style.get("text-decoration");
  if (decoration?.includes("line-through")) strike = true;

  if (tag === "a") {
    const href = safeUrl(stringProp(node, "href"), LINK_SCHEMES);
    // A link that reads as its own address stays text: GFM links a bare URL
    // by itself, and it is what the plain-text paste gives.
    const text = textContent(node).replace(/\s+/g, " ").trim();
    if (href && text !== href && text !== href.replace(/^mailto:/i, "")) link = href;
  }
  return { strong, emphasis, strike, code, link };
}

function textContent(node: Element): string {
  return node.children
    .map((child) => (child.type === "text" ? child.value : isElement(child) ? textContent(child) : ""))
    .join("");
}

function collectBlocks(nodes: Node[], context: Context): Block[] {
  const out = new Collector();
  walk(nodes, context, out);
  out.flush();
  return out.blocks;
}

/** Word's list paragraphs: `<p style="mso-list:l0 level2 lfo1">`. */
function wordListLevel(node: Element): number | null {
  const list = styleOf(node).get("mso-list");
  if (!list || list === "ignore") return null;
  const level = /level(\d+)/.exec(list);
  return level ? Number(level[1]) : null;
}

/** Which Word list a paragraph belongs to (`l0`, `l1`): a new id is a new list. */
function wordListId(node: Element): string {
  return /\bl\d+\b/.exec(styleOf(node).get("mso-list") ?? "")?.[0] ?? "";
}

function walk(nodes: Node[], context: Context, out: Collector) {
  // Word's `<![if !supportLists]>…<![endif]>` (the typed bullet or number)
  // and `<![if !supportLineBreakNewLine]>…` (a duplicate `<br>`) are content
  // only for clients that can't render the real thing.
  let skipping = false;

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node.type === "comment") {
      if (/^\[if !support/i.test(node.value.trim())) skipping = true;
      else if (/^\[endif\]/i.test(node.value.trim())) skipping = false;
      continue;
    }
    if (skipping) continue;
    if (node.type === "text") {
      out.runs.push({ kind: "text", value: node.value, marks: context.marks });
      continue;
    }
    if (!isElement(node)) continue;

    if (wordListLevel(node) !== null) {
      const id = wordListId(node);
      const paragraphs: Element[] = [];
      let end = index;
      for (; end < nodes.length; end += 1) {
        const sibling = nodes[end];
        if (isElement(sibling) && wordListLevel(sibling) !== null && wordListId(sibling) === id) paragraphs.push(sibling);
        else if (sibling.type === "comment" || (sibling.type === "text" && !sibling.value.trim())) continue;
        else break;
      }
      out.block(wordList(paragraphs, context));
      index = end - 1;
      continue;
    }

    walkElement(node, context, out);
  }
}

function walkElement(node: Element, context: Context, out: Collector) {
  const tag = tagOf(node);
  if (DROPPED.has(tag)) return;
  const style = styleOf(node);
  if (isHidden(node, style)) return;
  // Word's typed list marker, when it isn't wrapped in a conditional comment.
  if (style.get("mso-list") === "ignore") return;

  const langHint = languageHint(node) || context.langHint;
  const inner: Context = { marks: marksFor(node, tag, style, context.marks), langHint };

  switch (tag) {
    case "br":
      out.runs.push({ kind: "break" });
      return;
    case "img": {
      const url =
        safeUrl(stringProp(node, "src"), IMAGE_SCHEMES) ??
        safeUrl(stringProp(node, "dataSrc"), IMAGE_SCHEMES);
      if (url) {
        out.runs.push({
          kind: "image",
          url,
          alt: stringProp(node, "alt").replace(/\s+/g, " ").trim(),
          marks: context.marks,
        });
      }
      return;
    }
    case "hr":
      out.block({ type: "rule" });
      return;
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      // A heading is bold already; `## **Title**` is noise.
      const runs = normalizeRuns(
        inlineRuns(node.children, inner, false).map((run) =>
          run.kind === "break" ? run : { ...run, marks: { ...run.marks, strong: false } },
        ),
      );
      if (runs.length) out.block({ type: "heading", depth: Number(tag[1]), runs });
      return;
    }
    case "pre":
      out.block(codeBlock(node, langHint));
      return;
    case "ul":
    case "ol":
      out.block(list(node, tag === "ol", inner));
      return;
    case "blockquote": {
      const children = collectBlocks(node.children, inner);
      if (children.length) out.block({ type: "blockquote", children });
      return;
    }
    case "table":
      table(node, inner, out);
      return;
  }

  // A `white-space: pre` block in a monospace font is a code block that
  // isn't a `<pre>` (some sites and editors render code that way).
  const whiteSpace = style.get("white-space") ?? "";
  if (
    BLOCK_TAGS.has(tag) &&
    whiteSpace.startsWith("pre") &&
    MONOSPACE_FONT.test(style.get("font-family") ?? "")
  ) {
    out.block(codeBlock(node, langHint));
    return;
  }

  if (BLOCK_CONTAINERS.has(tag)) {
    out.flush();
    walk(node.children, inner, out);
    out.flush();
    return;
  }

  // Inline (or unknown: Word's `<o:p>`, custom elements). Its children share
  // the current paragraph; a block nested inside (Google Docs wraps the whole
  // copy in a `<b>`) splits it as usual.
  walk(node.children, inner, out);
}

/** A container's content as one line of runs (headings, table cells). */
function inlineRuns(nodes: Node[], context: Context, keepBreaks: boolean): Run[] {
  const runs: Run[] = [];
  const flatten = (blocks: Block[]) => {
    for (const block of blocks) {
      if (runs.length) runs.push({ kind: "text", value: " ", marks: noMarks });
      switch (block.type) {
        case "paragraph":
        case "heading":
          runs.push(...block.runs);
          break;
        case "code":
          runs.push({ kind: "text", value: block.value, marks: { ...noMarks, code: true } });
          break;
        case "list":
          for (const item of block.items) flatten(item.children);
          break;
        case "blockquote":
          flatten(block.children);
          break;
        case "table":
          for (const row of block.rows) for (const cell of row) runs.push(...cell, { kind: "text", value: " ", marks: noMarks });
          break;
        case "rule":
          break;
      }
    }
  };
  flatten(collectBlocks(nodes, context));
  const line = keepBreaks ? runs : runs.map((run): Run => (run.kind === "break" ? { kind: "text", value: " ", marks: noMarks } : run));
  return normalizeRuns(line);
}

function languageHint(node: Element): string {
  for (const name of classes(node)) {
    const match = /^(?:lang(?:uage)?-|highlight-source-)([\w+#.-]+)$/i.exec(name);
    if (match) return cleanLanguage(match[1]);
  }
  const brush = /brush:\s*([\w+#.-]+)/i.exec(stringProp(node, "className"));
  if (brush) return cleanLanguage(brush[1]);
  return cleanLanguage(stringProp(node, "dataLang") || stringProp(node, "dataLanguage"));
}

function cleanLanguage(value: string) {
  const lang = value.trim().toLowerCase();
  return /^[\w+#.-]{1,30}$/.test(lang) && !/^(none|text|plain|plaintext|nohighlight)$/.test(lang) ? lang : "";
}

function codeBlock(node: Element, langHint: string): Block {
  let lang = langHint;
  let text = "";
  const visit = (nodes: Node[]) => {
    for (const child of nodes) {
      if (child.type === "text") text += child.value;
      else if (isElement(child)) {
        const tag = tagOf(child);
        if (DROPPED.has(tag)) continue;
        if (tag === "br") {
          text += "\n";
          continue;
        }
        if (!lang) lang = languageHint(child);
        const isLine = BLOCK_TAGS.has(tag) && tag !== "pre";
        if (isLine && text && !text.endsWith("\n")) text += "\n";
        visit(child.children);
        if (isLine && !text.endsWith("\n")) text += "\n";
      }
    }
  };
  visit(node.children);
  const value = text
    .replace(/ /g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");
  return { type: "code", lang, value };
}

function list(node: Element, ordered: boolean, context: Context): Block {
  const start = Number(node.properties.start);
  const items: ListItem[] = [];
  const lastItem = () => {
    if (!items.length) items.push({ checked: null, children: [] });
    return items[items.length - 1];
  };

  for (const child of node.children) {
    if (child.type === "text") {
      if (child.value.trim()) lastItem().children.push(...collectBlocks([child], context));
      continue;
    }
    if (!isElement(child)) continue;
    const tag = tagOf(child);
    if (tag === "li") {
      const children = collectBlocks(child.children, context);
      const checked = taskCheckbox(child);
      if (children.length || checked !== null) items.push({ checked, children });
    } else {
      // `<ul><li>A</li><ul><li>B</li></ul></ul>` (Google Docs nests this way):
      // the stray list belongs to the item before it.
      const blocks = collectBlocks([child], context);
      if (blocks.length) lastItem().children.push(...blocks);
    }
  }

  return {
    type: "list",
    ordered,
    start: Number.isInteger(start) && start >= 0 ? start : 1,
    items,
  };
}

/** A GitHub-style task checkbox: the item's first checkbox, outside nested lists. */
function taskCheckbox(item: Element): boolean | null {
  let checked: boolean | null = null;
  let sawText = false;
  const visit = (nodes: Node[]): boolean => {
    for (const node of nodes) {
      if (node.type === "text") {
        if (node.value.trim()) sawText = true;
        continue;
      }
      if (!isElement(node)) continue;
      const tag = tagOf(node);
      if (tag === "ul" || tag === "ol") return true;
      if (tag === "input" && stringProp(node, "type").toLowerCase() === "checkbox") {
        if (!sawText) checked = node.properties.checked === true;
        return true;
      }
      if (visit(node.children)) return true;
    }
    return false;
  };
  visit(item.children);
  return checked;
}

function wordList(paragraphs: Element[], context: Context): Block {
  const entries = paragraphs.map((paragraph) => ({
    level: wordListLevel(paragraph) ?? 1,
    ordered: /^\(?([0-9]+|[a-z]|[ivxlcdm]+)[.)]$/i.test(wordListMarker(paragraph)),
    start: Number.parseInt(wordListMarker(paragraph).replace(/^\(/, ""), 10),
    blocks: collectBlocks(paragraph.children, context),
  }));

  let position = 0;
  const build = (level: number): Block => {
    const first = entries[position];
    const items: ListItem[] = [];
    while (position < entries.length && entries[position].level >= level) {
      const entry = entries[position];
      if (entry.level > level) {
        const nested = build(entry.level);
        if (!items.length) items.push({ checked: null, children: [] });
        items[items.length - 1].children.push(nested);
        continue;
      }
      items.push({ checked: null, children: entry.blocks });
      position += 1;
    }
    return {
      type: "list",
      ordered: first.ordered,
      start: first.ordered && Number.isInteger(first.start) ? first.start : 1,
      items,
    };
  };
  // Start at the shallowest level, so an outdent below the first item still
  // lands in the list.
  return build(Math.min(...entries.map((entry) => entry.level)));
}

/** The bullet or number Word typed before a list paragraph's text. */
function wordListMarker(paragraph: Element): string {
  let marker = "";
  let inside = false;
  const visit = (nodes: Node[], ignored: boolean) => {
    for (const node of nodes) {
      if (node.type === "comment") {
        if (/^\[if !supportLists\]/i.test(node.value.trim())) inside = true;
        else if (/^\[endif\]/i.test(node.value.trim())) inside = false;
      } else if (node.type === "text") {
        if (inside || ignored) marker += node.value;
      } else if (isElement(node)) {
        // The `font:7.0pt` spacer after the marker is part of it, all spaces.
        visit(node.children, ignored || styleOf(node).get("mso-list") === "ignore");
      }
    }
  };
  visit(paragraph.children, false);
  return marker.replace(/[\s ]+/g, "");
}

function table(node: Element, context: Context, out: Collector) {
  const rows: Element[] = [];
  let caption: Element | null = null;
  for (const child of node.children) {
    if (!isElement(child)) continue;
    const tag = tagOf(child);
    if (tag === "tr") rows.push(child);
    else if (tag === "caption") caption = child;
    else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
      for (const row of child.children) if (isElement(row) && tagOf(row) === "tr") rows.push(row);
    }
  }
  const cells = rows.map((row) =>
    row.children.filter((cell): cell is Element => isElement(cell) && /^t[dh]$/.test(tagOf(cell))),
  );
  const columns = Math.max(0, ...cells.map((row) => row.reduce((sum, cell) => sum + span(cell), 0)));

  if (caption) walkElement(caption, context, out);

  // A layout table (one column, or tables in tables) is just its content.
  const nested = cells.some((row) => row.some((cell) => containsTag(cell, "table")));
  if (columns < 2 || nested) {
    for (const row of cells) for (const cell of row) {
      out.flush();
      walk(cell.children, context, out);
      out.flush();
    }
    return;
  }

  const align: Align[] = Array.from({ length: columns }, () => null);
  const printed = cells.map((row, rowIndex) => {
    const line: Run[][] = [];
    for (const cell of row) {
      if (rowIndex === 0) align[line.length] = cellAlign(cell);
      line.push(inlineRuns(cell.children, context, false));
      for (let extra = 1; extra < span(cell); extra += 1) line.push([]);
    }
    while (line.length < columns) line.push([]);
    return line.slice(0, columns);
  });
  out.block({ type: "table", align, rows: printed });
}

function span(cell: Element) {
  const value = Number(cell.properties.colSpan);
  return Number.isInteger(value) && value > 1 ? Math.min(value, 50) : 1;
}

function cellAlign(cell: Element): Align {
  const value = (stringProp(cell, "align") || styleOf(cell).get("text-align") || "").toLowerCase();
  return value === "left" || value === "center" || value === "right" ? value : null;
}

function containsTag(node: Element, tag: string): boolean {
  return node.children.some((child) => isElement(child) && (tagOf(child) === tag || containsTag(child, tag)));
}

// ---------------------------------------------------------------------------
// Whitespace

function sameMarks(a: Marks, b: Marks) {
  return (
    a.strong === b.strong &&
    a.emphasis === b.emphasis &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.link === b.link
  );
}

/**
 * HTML whitespace rules on a paragraph's runs: whitespace runs collapse to one
 * space (non-breaking ones too, which Docs and Word use for spacing), none at
 * the start or end of a line, and adjacent runs with the same marks merge.
 */
function normalizeRuns(input: Run[]): Run[] {
  const runs: Run[] = [];
  for (const run of input) {
    if (run.kind !== "text") {
      runs.push(run);
      continue;
    }
    const value = run.value.replace(/[​﻿]/g, "").replace(/[\s ]+/g, " ");
    if (!value) continue;
    const previous = runs[runs.length - 1];
    if (previous?.kind === "text" && sameMarks(previous.marks, run.marks)) {
      previous.value += value;
    } else {
      runs.push({ kind: "text", value, marks: run.marks });
    }
  }

  // Collapse spaces across run boundaries, and trim at line starts.
  let atLineStart = true;
  let lastWasSpace = true;
  for (const run of runs) {
    if (run.kind === "break") {
      atLineStart = true;
      lastWasSpace = true;
      continue;
    }
    if (run.kind === "image") {
      atLineStart = false;
      lastWasSpace = false;
      continue;
    }
    if ((atLineStart || lastWasSpace) && run.value.startsWith(" ")) run.value = run.value.slice(1);
    if (run.value) {
      atLineStart = false;
      lastWasSpace = run.value.endsWith(" ");
    }
  }
  // Trim at line ends (before a break and at the end).
  let atLineEnd = true;
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index];
    if (run.kind === "break") {
      atLineEnd = true;
      continue;
    }
    if (run.kind === "image") {
      atLineEnd = false;
      continue;
    }
    if (atLineEnd) run.value = run.value.replace(/ +$/, "");
    if (run.value) atLineEnd = false;
  }
  return runs.filter((run) => run.kind !== "text" || run.value !== "");
}

/**
 * A paragraph's runs, normalized and split at blank lines (two or more
 * `<br>` in a row, which is how many editors separate paragraphs), with
 * empty paragraphs dropped and no break at either end.
 */
function splitParagraphs(input: Run[]): Run[][] {
  const runs = normalizeRuns(input);
  const paragraphs: Run[][] = [];
  let current: Run[] = [];
  let breaks = 0;
  const push = () => {
    while (current[0]?.kind === "break") current.shift();
    while (current[current.length - 1]?.kind === "break") current.pop();
    if (current.length) paragraphs.push(current);
    current = [];
  };
  for (const run of runs) {
    if (run.kind === "break") {
      breaks += 1;
      if (breaks === 2) push();
      else if (breaks === 1) current.push(run);
      continue;
    }
    breaks = 0;
    current.push(run);
  }
  push();
  return paragraphs;
}

// ---------------------------------------------------------------------------
// Printing

type PhraseOptions = {
  /** Hard breaks print as spaces (headings, table cells). */
  singleLine: boolean;
  /** Pipes are escaped (table cells). */
  inTable: boolean;
};

function printBlocks(blocks: Block[]): string {
  return blocks.map(printBlock).filter(Boolean).join("\n\n");
}

function printBlock(block: Block): string {
  switch (block.type) {
    case "paragraph":
      return escapeLineStarts(printRuns(block.runs, { singleLine: false, inTable: false }));
    case "heading": {
      let text = printRuns(block.runs, { singleLine: true, inTable: false });
      // A trailing ` #` would read as the heading's closing sequence.
      text = text.replace(/(\s)(#+)$/, "$1\\$2");
      return text ? `${"#".repeat(block.depth)} ${text}` : "";
    }
    case "code": {
      const longest = Math.max(0, ...(block.value.match(/`+/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(Math.max(3, longest + 1));
      return `${fence}${block.lang}\n${block.value}\n${fence}`;
    }
    case "rule":
      return "---";
    case "blockquote":
      return printBlocks(block.children)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "list":
      return printList(block);
    case "table":
      return printTable(block);
  }
}

function printList(block: Extract<Block, { type: "list" }>): string {
  return block.items
    .map((item, index) => {
      const marker = block.ordered ? `${block.start + index}.` : "-";
      const indent = " ".repeat(marker.length + 1);
      const task = item.checked === null ? "" : item.checked ? "[x] " : "[ ] ";
      // A nested list follows its paragraph directly, keeping the list tight.
      let body = "";
      item.children.forEach((child, childIndex) => {
        const printed = printBlock(child);
        if (!printed) return;
        if (body) body += child.type === "list" && childIndex > 0 ? "\n" : "\n\n";
        body += printed;
      });
      const [first = "", ...rest] = body.split("\n");
      const head = `${marker} ${task}${first}`.trimEnd();
      return [head, ...rest.map((line) => (line ? indent + line : ""))].join("\n");
    })
    .join("\n");
}

function printTable(block: Extract<Block, { type: "table" }>): string {
  const options: PhraseOptions = { singleLine: true, inTable: true };
  const row = (cells: Run[][]) => `| ${cells.map((cell) => printRuns(cell, options) || " ").join(" | ")} |`;
  const delimiter = block.align.map((align) =>
    align === "center" ? ":---:" : align === "right" ? "---:" : align === "left" ? ":---" : "---",
  );
  const [header, ...body] = block.rows;
  return [row(header), `| ${delimiter.join(" | ")} |`, ...body.map(row)].join("\n");
}

type Phrase =
  | { kind: "text"; value: string }
  | { kind: "code"; value: string }
  | { kind: "image"; url: string; alt: string }
  | { kind: "break" }
  | { kind: "wrap"; mark: "link" | "strong" | "emphasis" | "strike"; url: string; children: Phrase[] };

const WRAP_ORDER = ["link", "strong", "emphasis", "strike"] as const;

/** Runs back into nested phrasing: links outermost, then bold, italic, strikethrough. */
function nest(runs: Run[], level: number): Phrase[] {
  if (level === WRAP_ORDER.length) {
    return runs.map((run): Phrase => {
      if (run.kind === "break") return { kind: "break" };
      if (run.kind === "image") return { kind: "image", url: run.url, alt: run.alt };
      return run.marks.code && run.value.trim()
        ? { kind: "code", value: run.value }
        : { kind: "text", value: run.value };
    });
  }
  const mark = WRAP_ORDER[level];
  const keyOf = (run: Run): string | false => {
    if (run.kind === "break") return false;
    if (mark === "link") return run.marks.link ?? false;
    return run.marks[mark] ? "on" : false;
  };
  const phrases: Phrase[] = [];
  let index = 0;
  while (index < runs.length) {
    const key = keyOf(runs[index]);
    let end = index + 1;
    while (end < runs.length && keyOf(runs[end]) === key) end += 1;
    const children = nest(runs.slice(index, end), level + 1);
    if (key === false) phrases.push(...children);
    else phrases.push({ kind: "wrap", mark, url: mark === "link" ? key : "", children });
    index = end;
  }
  return phrases;
}

function printRuns(runs: Run[], options: PhraseOptions): string {
  const textValue = runs.map((run) => (run.kind === "text" ? run.value : "")).join("");
  // Two dollars on a line read as inline math in Vault.
  const escapeDollars = (textValue.match(/\$/g) ?? []).length >= 2;
  return printPhrases(nest(runs, 0), { ...options, escapeDollars, inLink: false });
}

type PrintContext = PhraseOptions & { escapeDollars: boolean; inLink: boolean };

function printPhrases(phrases: Phrase[], context: PrintContext): string {
  let output = "";
  for (const phrase of phrases) {
    switch (phrase.kind) {
      case "text":
        output += escapeText(phrase.value, context);
        break;
      case "code":
        output += inlineCode(phrase.value);
        break;
      case "break":
        output += context.singleLine ? " " : "\\\n";
        break;
      case "image":
        output += `![${escapeLabel(phrase.alt)}](${destination(phrase.url)})`;
        break;
      case "wrap":
        output += printWrap(phrase, context);
        break;
    }
  }
  return output;
}

function printWrap(phrase: Extract<Phrase, { kind: "wrap" }>, context: PrintContext): string {
  if (phrase.mark === "link") {
    const inner = printPhrases(phrase.children, { ...context, inLink: true });
    const { lead, body, trail } = splitSpaces(inner);
    if (!body) return inner;
    return `${lead}[${body}](${destination(phrase.url)})${trail}`;
  }
  const inner = printPhrases(phrase.children, context);
  const { lead, body, trail } = splitSpaces(inner);
  if (!body) return inner;
  const delimiter = phrase.mark === "strong" ? "**" : phrase.mark === "emphasis" ? "*" : "~~";
  return `${lead}${delimiter}${body}${delimiter}${trail}`;
}

/** Delimiters must hug their text: `** bold **` isn't bold. */
function splitSpaces(text: string) {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  return { lead: match?.[1] ?? "", body: match?.[2] ?? "", trail: match?.[3] ?? "" };
}

function inlineCode(value: string) {
  const longest = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = "`".repeat(longest + 1);
  const pad = value.startsWith("`") || value.endsWith("`") || (value.startsWith(" ") && value.endsWith(" ")) ? " " : "";
  return `${ticks}${pad}${value}${pad}${ticks}`;
}

function destination(url: string) {
  const encoded = url.replace(/ /g, "%20").replace(/</g, "%3C").replace(/>/g, "%3E");
  return /[()]/.test(encoded) ? `<${encoded}>` : encoded;
}

function escapeLabel(text: string) {
  return text.replace(/([\\[\]])/g, "\\$1");
}

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;

const BARE_URL = /((?:https?:\/\/|www\.)[^\s<>]+)/i;

/**
 * Escapes only what would otherwise turn into Markdown syntax, so ordinary
 * prose (`snake_case`, `2 * 3`, `[1]`, URLs) pastes as written. A bare URL is
 * left whole: GFM links it, and a backslash inside would break the link.
 */
function escapeText(value: string, context: PrintContext): string {
  return value
    .split(BARE_URL)
    .map((part, index) =>
      index % 2 === 1
        ? part.replace(context.inTable ? /[|]/g : /(?!)/g, "\$&").replace(context.inLink ? /[[\]]/g : /(?!)/g, "\$&")
        : escapeProse(part, context),
    )
    .join("");
}

function escapeProse(value: string, context: PrintContext): string {
  let output = "";
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    const before = value[index - 1] ?? "";
    const after = value[index + 1] ?? "";
    let escape = false;
    switch (char) {
      case "\\":
        escape = PUNCTUATION.test(after);
        break;
      case "`":
        escape = true;
        break;
      case "*":
      case "~":
        // `2 * 3` can't open emphasis; anything touching a word might.
        escape = !(/\s/.test(before) && /\s/.test(after));
        break;
      case "_":
        escape = !(WORD.test(before) && WORD.test(after));
        break;
      case "[":
        escape = context.inLink || after === "[" || after === "^";
        break;
      case "]":
        escape = context.inLink || after === "(" || after === "[";
        break;
      case "<":
        escape = /[a-z/!?]/i.test(after);
        break;
      case "&":
        escape = /^&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(value.slice(index));
        break;
      case "|":
        escape = context.inTable;
        break;
      case "$":
        escape = context.escapeDollars;
        break;
    }
    output += escape ? `\\${char}` : char;
  }
  return output;
}

/** Text that would start a block at the beginning of a line. */
function escapeLineStarts(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
        .replace(/^>/, "\\>")
        .replace(/^([+-])(?=\s|$)/, "\\$1")
        .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
        .replace(/^(=+|-+)\s*$/, "\\$1")
        .replace(/^(:::|```|~~~)/, "\\$1"),
    )
    .join("\n");
}
