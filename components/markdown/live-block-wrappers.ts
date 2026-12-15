/**
 * Live mode's block structure (docs/35_LIVE_BLOCK_ARCHITECTURE_PLAN.md):
 * CodeMirror block wrappers put the same block elements around Live's lines
 * that Read mode renders, carrying the same contract classes (a `.vault-md-p`
 * around a paragraph's lines, `.vault-md-h2` around a heading,
 * `.vault-md-ul` > `.vault-md-li` around a list and its items). The document
 * stylesheet and CSS snippets then style both modes alike, nested selectors,
 * list markers and spacing included, instead of Live imitating Read line by
 * line.
 *
 * Every top-level block gets a wrapper, so one rule spaces them all. Code,
 * callouts, rules, HTML and whatever a Live block widget draws get a plain one
 * (no contract class): their own drawing already looks like Read's.
 */

import { syntaxTree } from "@codemirror/language";
import type { EditorState, Range } from "@codemirror/state";
import { BlockWrapper, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { parseListItemLine } from "@/lib/markdown/lists";

import { newBlockLine } from "./live-gaps";

const blockClasses: Readonly<Record<string, string>> = {
  Paragraph: "vault-md-p",
  ATXHeading1: "vault-md-h1",
  ATXHeading2: "vault-md-h2",
  ATXHeading3: "vault-md-h3",
  ATXHeading4: "vault-md-h4",
  ATXHeading5: "vault-md-h5",
  ATXHeading6: "vault-md-h6",
  SetextHeading1: "vault-md-h1",
  SetextHeading2: "vault-md-h2",
};

/** Marks every wrapper, for styles that concern Live's wrappers only. */
export const liveBlockClass = "vault-live-block";

/** What Live draws by other means than styled Markdown lines. */
export type LiveDrawnLines = {
  /** 1-based numbers of every such line, hidden frontmatter included. */
  lines: ReadonlySet<number>;
  /** The blocks among them (Live blocks, extension containers), disjoint. */
  groups: readonly { startLine: number; endLine: number }[];
  /** The first line not hidden with the frontmatter; 1 when left out. */
  firstVisibleLine?: number;
};

type BlockWrapperSet = ReturnType<typeof BlockWrapper.set>;
type Attributes = Record<string, string>;

/**
 * For the top block when hidden lines come before it: `:first-child` misses
 * it, and it takes no space above either.
 */
const firstBlock: Attributes = { "data-first-block": "" };

const wrappers = new Map<string, BlockWrapper>();

function wrapperFor(className: string, depth: number, attributes?: Attributes): BlockWrapper {
  const key = `${className}/${depth}/${attributes ? JSON.stringify(attributes) : ""}`;
  let wrapper = wrappers.get(key);
  if (!wrapper) {
    wrapper = BlockWrapper.create({
      tagName: "div",
      attributes: { class: className ? `${liveBlockClass} ${className}` : liveBlockClass, ...attributes },
      // Outer blocks rank higher, so inner ones nest inside them even when
      // both cover the same lines.
      rank: Math.max(0, 100 - depth),
    });
    // Numbered items make many keys; start over rather than grow for ever.
    if (wrappers.size > 2000) wrappers.clear();
    wrappers.set(key, wrapper);
  }
  return wrapper;
}

const taskStatuses: Readonly<Record<string, string>> = { "/": "in_progress", "-": "cancelled" };

/** The wrapper ranges for a document. */
export function liveBlockWrapperRanges(state: EditorState, drawn: LiveDrawnLines) {
  const ranges: Range<BlockWrapper>[] = [];
  const { doc } = state;
  /** Lists wrapped so far: a drawn block inside one is part of its item. */
  const lists: { first: number; last: number }[] = [];
  /** Quotes wrapped so far, the same way. */
  const quotes: { first: number; last: number }[] = [];

  const lineNumber = (pos: number) => doc.lineAt(pos).number;
  const firstLine = (node: SyntaxNode) => lineNumber(node.from);
  const lastLine = (node: SyntaxNode) => lineNumber(Math.max(node.from, node.to - 1));
  const touchesDrawn = (first: number, last: number) => {
    for (let line = first; line <= last; line += 1) if (drawn.lines.has(line)) return true;
    return false;
  };

  // A wrapper takes every line that starts within its range, its end included
  // (CodeMirror's own tests: `range(0, 2)` wraps the lines at 0 and 2), so it
  // ends where the block's last line starts.
  const wrap = (className: string, depth: number, first: number, last: number, attributes?: Attributes) => {
    if (depth === 0 && first > 1 && first === drawn.firstVisibleLine) attributes = { ...attributes, ...firstBlock };
    ranges.push(wrapperFor(className, depth, attributes).range(doc.line(first).from, doc.line(last).from));
  };

  /** A block of text lines: one wrapper per run of lines Live styles itself. */
  const wrapRuns = (className: string, depth: number, first: number, last: number) => {
    let start = 0;
    for (let line = first; line <= last + 1; line += 1) {
      const own = line <= last && !drawn.lines.has(line);
      if (own && !start) start = line;
      else if (!own && start) {
        wrap(className, depth, start, line - 1);
        start = 0;
      }
    }
  };

  /** Drawn blocks wholly inside a quote (a drawn fence) are part of it. */
  const spills = (first: number, last: number) =>
    drawn.groups.some((group) => group.startLine <= last && group.endLine >= first && (group.startLine < first || group.endLine > last)) ||
    (touchesDrawn(first, last) && !drawn.groups.some((group) => group.startLine >= first && group.endLine <= last));

  const wrapQuote = (node: SyntaxNode, depth: number) => {
    const first = firstLine(node);
    const last = lastLine(node);
    if (spills(first, last) || /^\s*>\s*\[!/.test(doc.line(first).text)) {
      wrapRuns("", depth, first, last);
      return;
    }
    if (depth === 0) quotes.push({ first, last });
    wrap("vault-md-blockquote", depth, first, last);
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "Blockquote") wrapQuote(child, depth + 1);
      else if (blockClasses[child.name]) wrapRuns(blockClasses[child.name], depth + 1, firstLine(child), lastLine(child));
    }
  };

  const wrapList = (node: SyntaxNode, depth: number) => {
    const items = node.getChildren("ListItem").flatMap((item) => {
      // An over-indented item's node starts before its marker.
      const mark = item.getChild("ListMark");
      return mark ? [{ item, mark, first: lineNumber(mark.from), last: lastLine(item) }] : [];
    });
    if (items.length === 0) return;

    const first = items[0].first;
    if (drawn.lines.has(first)) return;
    for (const entry of items) {
      // A drawn block at the left margin right under an item reads as a lazy
      // continuation of its text to the parser, but it is a block of its own.
      while (entry.last > entry.first && drawn.lines.has(entry.last) && !/^[ \t]/.test(doc.line(entry.last).text)) {
        entry.last -= 1;
      }
    }
    const last = items[items.length - 1].last;
    const ordered = node.name === "OrderedList";
    const start = ordered ? (parseListItemLine(doc.line(first).text)?.number ?? 1) : 0;

    // Loose, as remark decides it: a blank line between two items, or between
    // two blocks of one item. Only then does Read put paragraphs in items.
    const apart = (above: number, below: number) => below - above > 1;
    const blocksOf = (item: SyntaxNode) => {
      const blocks: SyntaxNode[] = [];
      for (let child = item.firstChild; child; child = child.nextSibling) {
        if (child.name !== "ListMark") blocks.push(child);
      }
      return blocks;
    };
    const loose = items.some(
      ({ item, last: itemLast }, index) =>
        (index + 1 < items.length && apart(itemLast, items[index + 1].first)) ||
        blocksOf(item).some((block, at, blocks) => at > 0 && apart(lastLine(blocks[at - 1]), firstLine(block))),
    );

    if (depth === 0) lists.push({ first, last });
    wrap(ordered ? "vault-md-ol" : "vault-md-ul", depth, first, last);

    items.forEach((entry, index) => {
      const attributes: Attributes = {};
      // The number Read shows: counted from the list's first. Set per item,
      // because CodeMirror draws only the items near the screen.
      if (ordered) attributes.style = `counter-set: list-item ${start + index}`;
      const box = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX/-])]\s/.exec(doc.line(entry.first).text);
      if (box) attributes["data-live-task"] = "";
      if (box && taskStatuses[box[1]]) attributes["data-task-status"] = taskStatuses[box[1]];
      wrap("vault-md-li", depth + 1, entry.first, entry.last, attributes);

      for (const block of blocksOf(entry.item)) {
        if (block.name === "BulletList" || block.name === "OrderedList") {
          // `- - a`: a list starting on its parent's own marker line stays text.
          if (firstLine(block) > entry.first) wrapList(block, depth + 2);
        } else if (loose && block.name === "Paragraph") {
          wrapRuns("vault-md-p", depth + 2, firstLine(block), Math.min(entry.last, lastLine(block)));
        }
      }
    });
  };

  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "BulletList" || node.name === "OrderedList") wrapList(node, 0);
    else if (node.name === "Blockquote") wrapQuote(node, 0);
    else if (node.name === "HorizontalRule") wrapRuns("vault-live-hr", 0, firstLine(node), lastLine(node));
    else wrapRuns(blockClasses[node.name] ?? "", 0, firstLine(node), lastLine(node));
  }

  for (const { startLine, endLine } of drawn.groups) {
    const inside = (block: { first: number; last: number }) => startLine >= block.first && startLine <= block.last;
    if (endLine > doc.lines || lists.some(inside) || quotes.some(inside)) continue;
    wrap("", 0, startLine, endLine);
  }

  return BlockWrapper.set(ranges, true);
}

/**
 * The Live-mode extension. `drawnLines` reports what other Live machinery
 * draws (computed by the editor, which already caches it).
 *
 * Two rules keep the line being typed in where it is, because moving it into
 * another element breaks off the keyboard's composition (how phones and many
 * languages type: the first letter of a new paragraph came out twice):
 *
 * - an empty line where typing starts a block is a paragraph already;
 * - while something is being composed the wrappers only move along with the
 *   text, and catch up when it is done.
 */
export function createLiveBlockWrappers(drawnLines: (state: EditorState) => LiveDrawnLines) {
  return ViewPlugin.fromClass(
    class {
      tree: unknown = null;
      drawn: LiveDrawnLines | null = null;
      /** The document's blocks, and with the empty one being started. */
      blocks: BlockWrapperSet = BlockWrapper.set([]);
      newBlock: number | null = null;
      wrappers: BlockWrapperSet = this.blocks;
      behind = false;

      constructor(view: EditorView) {
        this.build(view);
      }

      build(view: EditorView) {
        const { state } = view;
        const tree = syntaxTree(state);
        const drawn = drawnLines(state);
        const newBlock = newBlockLine(view);
        const same = this.tree === tree && this.drawn === drawn;
        if (same && this.newBlock === newBlock) return;
        if (!same) this.blocks = liveBlockWrapperRanges(state, drawn);
        this.tree = tree;
        this.drawn = drawn;
        this.newBlock = newBlock;
        if (newBlock === null) {
          this.wrappers = this.blocks;
        } else {
          const number = state.doc.lineAt(newBlock).number;
          const attributes = number > 1 && number === drawn.firstVisibleLine ? firstBlock : undefined;
          this.wrappers = this.blocks.update({ add: [wrapperFor("vault-md-p", 99, attributes).range(newBlock)], sort: true });
        }
      }

      update(update: ViewUpdate) {
        if (update.view.compositionStarted) {
          if (update.docChanged) this.wrappers = this.wrappers.map(update.changes);
          this.behind = true;
          return;
        }
        if (this.behind) {
          this.behind = false;
          this.tree = null;
        }
        this.build(update.view);
      }
    },
    {
      provide: (plugin) =>
        EditorView.blockWrappers.of((view) => view.plugin(plugin)?.wrappers ?? BlockWrapper.set([])),
      eventHandlers: {
        compositionend(_event, view) {
          // CodeMirror applies the composition's last change after this event.
          window.setTimeout(() => {
            if (this.behind && !view.compositionStarted) view.dispatch({});
          }, 60);
        },
      },
    },
  );
}
