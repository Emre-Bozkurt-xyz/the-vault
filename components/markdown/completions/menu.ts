import {
  acceptCompletion,
  closeCompletion,
  completionStatus,
  moveCompletionSelection,
  startCompletion,
  type Completion,
} from "@codemirror/autocomplete";
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";

import type { CodeCompletion } from "@/components/markdown/completions/shared";

/**
 * The completion menu's keys and looks, for every editor that has one.
 * CodeMirror's own keys are switched off (`defaultKeymap: false`), because its
 * Enter always accepts: in code that replaced what was typed with the first
 * suggestion whenever a line ended in a name.
 */
const setMoved = StateEffect.define<boolean>();

/** Whether the arrow keys have chosen something in the open menu. Typing starts over. */
const movedField = StateField.define<boolean>({
  create: () => false,
  update(moved, transaction) {
    for (const effect of transaction.effects) if (effect.is(setMoved)) return effect.value;
    return transaction.docChanged || transaction.selection ? false : moved;
  },
});

const move =
  (forward: boolean, by?: "page") =>
  (view: EditorView) => {
    if (!moveCompletionSelection(forward, by)(view)) return false;
    view.dispatch({ effects: setMoved.of(true) });
    return true;
  };

/**
 * The menu's keys. Tab accepts. Enter accepts too, except where
 * `enterNeedsChoice` says so (inside code): there it starts a new line unless
 * the arrow keys picked something.
 */
export function completionKeys(enterNeedsChoice: (state: EditorState) => boolean): KeyBinding[] {
  return [
    { key: "Ctrl-Space", run: startCompletion },
    { mac: "Alt-`", run: startCompletion },
    { mac: "Alt-i", run: startCompletion },
    { key: "ArrowDown", run: move(true) },
    { key: "ArrowUp", run: move(false) },
    { key: "PageDown", run: move(true, "page") },
    { key: "PageUp", run: move(false, "page") },
    {
      key: "Enter",
      run: (view) => {
        if (enterNeedsChoice(view.state) && !view.state.field(movedField, false)) {
          // The new line would leave the menu open for a moment.
          if (completionStatus(view.state)) closeCompletion(view);
          return false;
        }
        return acceptCompletion(view);
      },
    },
    { key: "Tab", run: acceptCompletion },
    { key: "Escape", run: closeCompletion },
  ];
}

/** Goes with `completionKeys`: what Enter remembers. */
export const completionMenuState: Extension = movedField;

/** A colour square before names that stand for a colour (`autocompletion({ addToOptions })`). */
export const colorSwatch = {
  position: 30,
  render(completion: Completion) {
    const color = (completion as CodeCompletion).swatch?.();
    if (!color) return null;
    const square = document.createElement("span");
    square.className = "vault-completion-swatch";
    square.style.backgroundColor = color;
    square.setAttribute("aria-hidden", "true");
    return square;
  },
};
