import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EditorState, Extension } from "@codemirror/state";
import { keymap, ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";

import { CodeFenceTools } from "./CodeFenceTools";
import { codeFenceAt, type CodeFence } from "./code-fences";
import { codeToolsStateChanged } from "./code-run";
import { isInsideRenderedLiveBlock } from "./live-blocks";

/** The fence whose tools show: the one the whole selection is in. */
function activeFence(state: EditorState): CodeFence | null {
  if (state.readOnly) return null;
  const fence = codeFenceAt(state);
  const selection = state.selection.main;
  if (!fence || selection.from < fence.from || selection.to > fence.to) return null;
  // A fence inside a rendered callout: its lines are hidden.
  return isInsideRenderedLiveBlock(state, selection.head) ? null : fence;
}

/**
 * The code toolbar (language, Run, Copy, Format), in the top right corner of
 * the block being edited, level with its opening line, so it covers no code
 * (2026-12-14; it used to follow the caret and hide the line above it).
 *
 * The toolbar sits in an invisible track laid over the block and is `sticky`
 * in it: past the top of the screen it stays in reach until the block ends,
 * with no work while scrolling.
 */
class CodeTools {
  private track: HTMLElement | null = null;
  private root: Root | null = null;
  private fence: CodeFence | null = null;
  /** A new block gets a new toolbar; its messages belong to the old one. */
  private blockId = 0;

  constructor(
    private readonly view: EditorView,
    private readonly onFormatBoundary: () => void,
  ) {
    this.sync(null);
  }

  update(update: ViewUpdate) {
    const changed =
      update.docChanged ||
      update.selectionSet ||
      update.transactions.some((transaction) => transaction.effects.length > 0) ||
      codeToolsStateChanged(update.startState, update.state);
    if (changed) this.sync(update);
    else if (update.geometryChanged) this.place();
  }

  private sync(update: ViewUpdate | null) {
    const before = this.fence && update ? update.changes.mapPos(this.fence.from) : null;
    const fence = activeFence(this.view.state);
    this.fence = fence;

    if (!fence) {
      this.remove();
      return;
    }
    if (before !== fence.from) this.blockId += 1;
    if (!this.track) {
      this.track = document.createElement("div");
      this.track.className = "vault-code-tools-track";
      const toolbar = this.track.appendChild(document.createElement("div"));
      toolbar.className = "vault-code-tooltip";
      toolbar.setAttribute("aria-label", "Code tools (Alt+F10)");
      this.root = createRoot(toolbar);
      this.view.dom.append(this.track);
    }
    this.root?.render(
      createElement(CodeFenceTools, {
        key: this.blockId,
        view: this.view,
        position: this.view.state.selection.main.head,
        onFormatBoundary: this.onFormatBoundary,
      }),
    );
    this.place();
  }

  private place() {
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        if (!this.track || !this.fence || this.fence.to > view.state.doc.length) return null;
        const editor = view.dom.getBoundingClientRect();
        const first = view.lineBlockAt(this.fence.from);
        const last = view.lineBlockAt(this.fence.to);
        const line = view.domAtPos(Math.max(this.fence.from, view.viewport.from)).node;
        const box = (line instanceof Element ? line : line.parentElement)?.closest(".cm-line") ?? view.contentDOM;
        // The formatting row is sticky too: stop below it.
        const bar = view.dom.closest(".vault-editor-column")?.querySelector<HTMLElement>(".vault-editor-toolbar-row");
        return {
          // Bottom-aligned with the opening line: what doesn't fit goes above it.
          top: view.documentTop - editor.top + first.top + Math.min(0, first.height - (this.track.firstElementChild?.clientHeight ?? 0)),
          bottom: view.documentTop - editor.top + last.bottom,
          right: editor.right - box.getBoundingClientRect().right,
          stickyTop: bar ? bar.offsetHeight + (Number.parseFloat(getComputedStyle(bar).top) || 0) : 0,
        };
      },
      write: (place) => {
        if (!place || !this.track) return;
        this.track.style.top = `${place.top}px`;
        this.track.style.height = `${Math.max(0, place.bottom - place.top)}px`;
        this.track.style.right = `${Math.max(0, place.right)}px`;
        this.track.style.setProperty("--vault-code-tools-top", `${place.stickyTop + 4}px`);
        this.track.dataset.placed = "";
      },
    });
  }

  private remove() {
    const root = this.root;
    this.track?.remove();
    this.track = null;
    this.root = null;
    // Not while CodeMirror or React is rendering.
    if (root) window.setTimeout(() => root.unmount(), 0);
  }

  destroy() {
    this.fence = null;
    this.remove();
  }
}

export function codeToolsExtension(onFormatBoundary: () => void): Extension {
  return [
    ViewPlugin.define((view) => new CodeTools(view, onFormatBoundary)),
    keymap.of([
      {
        key: "Alt-F10",
        run(view) {
          const control = view.dom.querySelector<HTMLButtonElement>(".vault-code-tools button:not(:disabled)");
          if (!control) return false;
          control.focus();
          return true;
        },
      },
    ]),
  ];
}
