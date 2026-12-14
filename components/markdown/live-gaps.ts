/**
 * The space between blocks in Live mode (docs/35_LIVE_BLOCK_ARCHITECTURE_PLAN.md,
 * step 3). In Markdown a blank line separates two blocks; it isn't content, and
 * Read mode draws the blocks' margins there instead. Live does the same: of a
 * run of blank lines, one takes no height unless the caret is on it, where a
 * new block is being started. Further blank lines were typed to be seen and
 * stay open, as do those above the first text. A setext heading's `===`
 * underline, hidden while idle, takes no height either.
 *
 * ↑/↓ go from block to block over a closed gap (`nextShownLine`, used by
 * `live-blocks.ts`); ←/→ still step onto it, which opens it.
 */

import { syntaxTree } from "@codemirror/language";
import { type EditorState, Facet, type Line } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { codeFenceLineNumbers } from "./code-fences";

export type LiveGapConfig = {
  /** Lines drawn or hidden by something else. */
  excludedLines: (state: EditorState) => ReadonlySet<number>;
  /** False while the editor's caret is only its default one. */
  isCaretPlaced?: (state: EditorState) => boolean;
  /** The rendered block the caret selects. */
  selectedBlock?: (state: EditorState) => { startLine: number; endLine: number } | null;
  /** Last line of the frontmatter hidden at the top, or 0. */
  hiddenFrontmatterEnd?: (state: EditorState) => number;
};

/** Set in Live mode only. */
const gapConfig = Facet.define<LiveGapConfig>();

const blank = /^\s*$/;
const blankQuote = /^\s{0,3}>[\s>]*$/;

function ancestor(state: EditorState, pos: number, side: -1 | 1, test: (name: string) => boolean) {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side); node; node = node.parent) {
    if (test(node.name)) return node;
  }
  return null;
}

/** 1-based number of the first line not hidden with the frontmatter. */
export function firstVisibleLine(state: EditorState): number {
  return Math.min(state.doc.lines, (state.facet(gapConfig)[0]?.hiddenFrontmatterEnd?.(state) ?? 0) + 1);
}

const bodies = new WeakMap<EditorState["doc"], { from: number; line: number | null }>();

/** 1-based number of the first visible line with text on it; null when there is none. */
function firstBodyLine(state: EditorState): number | null {
  const from = firstVisibleLine(state);
  let found = bodies.get(state.doc);
  if (found?.from !== from) {
    found = { from, line: null };
    let number = from;
    for (const text of state.doc.iterLines(from)) {
      if (!blank.test(text)) {
        found.line = number;
        break;
      }
      number += 1;
    }
    bodies.set(state.doc, found);
  }
  return found.line;
}

/**
 * Whether this blank line is the one its run gives up. Between two blocks that
 * is the run's last line, so lines added with Enter stay open; at the end of
 * the document it is the first, so the next Enter starts a block a gap below.
 */
function closesRun(state: EditorState, line: Line, excluded: ReadonlySet<number>): boolean {
  const first = firstBodyLine(state);
  if (first === null || line.number <= first) return false;
  const fences = codeFenceLineNumbers(state).all;
  if (fences.has(line.number)) return false;

  const { doc } = state;
  const pattern = blank.test(line.text) ? blank : blankQuote;
  const inRun = (number: number) =>
    number > first && number <= doc.lines && !excluded.has(number) && !fences.has(number) && pattern.test(doc.line(number).text);

  if (!inRun(line.number + 1)) return line.number < doc.lines || !inRun(line.number - 1);
  if (inRun(line.number - 1)) return false;
  let end = line.number + 1;
  while (inRun(end + 1)) end += 1;
  return end === doc.lines;
}

/**
 * The range a caret must be in for this line to show, when the line is one
 * Live closes up: the blank line between blocks (its own range), or a setext
 * underline (the heading's). Null for a line that always shows.
 */
function closingRange(state: EditorState, line: Line): { from: number; to: number } | null {
  const excluded = state.facet(gapConfig)[0]?.excludedLines(state);
  if (!excluded || excluded.has(line.number)) return null;

  if (blank.test(line.text) || blankQuote.test(line.text)) {
    return closesRun(state, line, excluded) ? { from: line.from, to: line.to } : null;
  }

  if (line.number > 1 && /^\s{0,3}(=+|-+)\s*$/.test(line.text)) {
    const heading = ancestor(state, line.from, 1, (name) => name.startsWith("SetextHeading"));
    if (heading && heading.from < line.from) return { from: heading.from, to: line.to };
  }

  return null;
}

/** Whether Live gives the line no height while the carets are at `carets`. */
export function isClosedLine(state: EditorState, line: Line, carets = caretsOf(state)) {
  const range = closingRange(state, line);
  return range !== null && !carets.some((caret) => caret >= range.from && caret <= range.to);
}

function caretsOf(state: EditorState): readonly number[] {
  return state.selection.ranges.filter((range) => range.empty).map((range) => range.head);
}

/**
 * The next line with any height, going down or up from `lineNumber`, never one
 * in the hidden frontmatter. Going down past the last block it is the
 * document's last line, where a caret can start a new one. Null when there is
 * no line that way.
 */
export function nextShownLine(state: EditorState, lineNumber: number, forward: boolean): Line | null {
  const { doc } = state;
  const step = forward ? 1 : -1;
  const top = firstVisibleLine(state);
  for (let number = forward ? Math.max(lineNumber + 1, top) : lineNumber - 1; number >= top && number <= doc.lines; number += step) {
    const line = doc.line(number);
    if (!isClosedLine(state, line)) return line;
  }
  return forward && lineNumber < doc.lines ? doc.line(doc.lines) : null;
}

const closedLine = Decoration.line({ class: "vault-live-gap" });
/**
 * The blank lines beside a selected block (an image, table, callout …) keep
 * their line box, still at no height: the browser puts its own caret there,
 * since the block holds none, and text typed or composed arrives where the
 * caret is. With both closed for good it went to the next paragraph.
 */
const caretLine = Decoration.line({ class: "vault-live-gap-caret" });
/** Spaces on a closed line, in an element the stylesheet can hide. */
const closedText = Decoration.mark({});

function startsNewBlock(state: EditorState, line: Line) {
  if (!blank.test(line.text) || line.number === 1) return false;
  if (state.facet(gapConfig)[0]?.excludedLines(state).has(line.number)) return false;
  if (codeFenceLineNumbers(state).all.has(line.number)) return false;
  const above = state.doc.line(line.number - 1);
  if (blank.test(above.text)) return true;
  // Right under text, a typed line continues that paragraph, item or quote.
  return !ancestor(state, above.to, -1, (name) => name === "Paragraph" || name === "ListItem" || name === "Blockquote");
}

/** What the gaps look like for these carets: the closed lines, and the one open for a new block. */
function buildGaps(view: EditorView, carets: readonly number[]): { decorations: DecorationSet; newBlock: number | null } {
  const { state } = view;
  const selected = state.facet(gapConfig)[0]?.selectedBlock?.(state) ?? null;
  const ranges = [];
  let newBlock: number | null = null;

  for (const { from, to } of view.visibleRanges) {
    for (let position = from; position <= to; ) {
      const line = state.doc.lineAt(position);
      // Any blank line holding a caret, closing or not: a block typed there
      // must not move it into a new element mid-composition.
      if (carets.some((caret) => caret >= line.from && caret <= line.to) && startsNewBlock(state, line)) {
        newBlock = line.from;
      }
      const range = closingRange(state, line);
      if (range && !carets.some((caret) => caret >= range.from && caret <= range.to)) {
        if (selected && (line.number === selected.startLine - 1 || line.number === selected.endLine + 1)) {
          ranges.push(caretLine.range(line.from));
        } else {
          ranges.push(closedLine.range(line.from));
          if (line.length > 0) ranges.push(closedText.range(line.from, line.to));
        }
      }
      position = line.to + 1;
    }
  }

  return { decorations: Decoration.set(ranges), newBlock };
}

const gapPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    newBlock: number | null;
    /**
     * While a mouse button is down, the gaps stay as they were at the press:
     * closing the one the caret left would move the text under the pointer, and
     * turn the click into a selection.
     */
    held: readonly number[] | null = null;

    constructor(readonly view: EditorView) {
      ({ decorations: this.decorations, newBlock: this.newBlock } = buildGaps(view, this.carets(view.state)));
      view.contentDOM.ownerDocument.addEventListener("mouseup", this.release);
    }

    carets(state: EditorState) {
      if (this.held) return this.held;
      return (state.facet(gapConfig)[0]?.isCaretPlaced?.(state) ?? true) ? caretsOf(state) : [];
    }

    hold() {
      this.held = this.carets(this.view.state);
    }

    release = () => {
      if (!this.held) return;
      this.held = null;
      // After CodeMirror's own mouseup has settled the selection.
      queueMicrotask(() => this.view.dispatch({}));
    };

    update(update: ViewUpdate) {
      if (this.held && update.docChanged) this.held = this.held.map((caret) => update.changes.mapPos(caret));
      ({ decorations: this.decorations, newBlock: this.newBlock } = buildGaps(update.view, this.carets(update.state)));
    }

    destroy() {
      this.view.contentDOM.ownerDocument.removeEventListener("mouseup", this.release);
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    eventHandlers: {
      mousedown(event) {
        if (event.button === 0) this.hold();
      },
    },
  },
);

/**
 * The start of the open blank line where typing begins a new block, if the
 * caret is on one. `live-block-wrappers.ts` already draws it as a paragraph.
 */
export function newBlockLine(view: EditorView): number | null {
  return view.plugin(gapPlugin)?.newBlock ?? null;
}

export function createLiveGapExtension(config: LiveGapConfig) {
  return [gapConfig.of(config), gapPlugin];
}
