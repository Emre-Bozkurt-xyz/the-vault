/**
 * Live mode's block structure (docs/35_LIVE_BLOCK_ARCHITECTURE_PLAN.md):
 * CodeMirror block wrappers put the same block elements around Live's lines
 * that Read mode renders, carrying the same contract classes (a `.vault-md-p`
 * around a paragraph's lines, `.vault-md-h2` around a heading,
 * `.vault-md-blockquote` around a quote and the paragraphs inside it). The
 * document stylesheet and CSS snippets then style both modes alike, nested
 * selectors included, instead of Live imitating Read line by line.
 *
 * Not wrapped (yet): lists (step 3, `live-lists.ts` still lays them out),
 * callouts (drawn per line), fenced code, tables and every line a Live block
 * widget replaces (images, embeds, extension blocks), and frontmatter.
 */

import { syntaxTree } from "@codemirror/language";
import type { EditorState, Range } from "@codemirror/state";
import { BlockWrapper, EditorView } from "@codemirror/view";
import type { SyntaxNodeRef } from "@lezer/common";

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
  Blockquote: "vault-md-blockquote",
};

/** Marks every wrapper, for styles that concern Live's wrappers only. */
export const liveBlockClass = "vault-live-block";

const wrappers = new Map<string, BlockWrapper>();

function wrapperFor(className: string, depth: number): BlockWrapper {
  const key = `${className}/${depth}`;
  let wrapper = wrappers.get(key);
  if (!wrapper) {
    wrapper = BlockWrapper.create({
      tagName: "div",
      attributes: { class: `${liveBlockClass} ${className}` },
      // Outer blocks rank higher, so a quote's paragraphs nest inside it.
      rank: Math.max(0, 90 - depth * 10),
    });
    wrappers.set(key, wrapper);
  }
  return wrapper;
}

function isCalloutQuote(state: EditorState, node: SyntaxNodeRef): boolean {
  return /^\s*>\s*\[!/.test(state.doc.lineAt(node.from).text);
}

/**
 * The wrapper ranges for a document. `skippedLines` are 1-based line numbers
 * drawn by something else (Live block widgets, frontmatter); a block touching
 * one is left unwrapped, and so is everything inside it.
 */
export function liveBlockWrapperRanges(state: EditorState, skippedLines: ReadonlySet<number>) {
  const ranges: Range<BlockWrapper>[] = [];
  const { doc } = state;
  let depth = 0;

  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === "Document") return true;
      const className = blockClasses[node.name];
      // Lists, code, tables, HTML: not wrapped, and nothing inside them.
      if (!className) return false;
      if (node.name === "Blockquote" && isCalloutQuote(state, node)) return false;

      const first = doc.lineAt(node.from);
      const last = doc.lineAt(Math.max(node.from, node.to - 1));
      for (let line = first.number; line <= last.number; line += 1) {
        if (skippedLines.has(line)) return false;
      }

      // A wrapper takes every line that starts within its range, its end
      // included (CodeMirror's own tests: `range(0, 2)` wraps the lines at 0
      // and 2), so it ends where the block's last line starts.
      ranges.push(wrapperFor(className, depth).range(first.from, last.from));
      if (node.name !== "Blockquote") return false;
      depth += 1;
      return true;
    },
    leave(node) {
      if (node.name === "Blockquote" && blockClasses[node.name]) depth = Math.max(0, depth - 1);
    },
  });

  return BlockWrapper.set(ranges, true);
}

/**
 * The Live-mode extension. `skippedLines` reports the lines other Live
 * machinery draws (computed by the editor, which already caches it).
 */
export function createLiveBlockWrappers(skippedLines: (state: EditorState) => ReadonlySet<number>) {
  let cache: { tree: unknown; skipped: ReadonlySet<number>; set: ReturnType<typeof liveBlockWrapperRanges> } | null =
    null;
  return EditorView.blockWrappers.of((view) => {
    const tree = syntaxTree(view.state);
    const skipped = skippedLines(view.state);
    if (!cache || cache.tree !== tree || cache.skipped !== skipped) {
      cache = { tree, skipped, set: liveBlockWrapperRanges(view.state, skipped) };
    }
    return cache.set;
  });
}
