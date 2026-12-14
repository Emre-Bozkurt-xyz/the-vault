"use client";

import { autocompletion } from "@codemirror/autocomplete";
import { css as cssLanguage } from "@codemirror/lang-css";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";

import { colorSwatch, completionKeys, completionMenuState } from "@/components/markdown/completions/menu";
import { snippetCompletionSource } from "@/components/settings/snippet-css-completions";

const extensions = [
  cssLanguage(),
  EditorView.lineWrapping,
  completionMenuState,
  autocompletion({ defaultKeymap: false, addToOptions: [colorSwatch], override: [snippetCompletionSource] }),
  Prec.highest(keymap.of(completionKeys(() => true))),
];
// Its Enter always accepts a completion; see `completionKeys`.
const basicSetup = { completionKeymap: false };

/**
 * The snippet CSS editor. A module of its own so `SnippetsSettingsSection` can
 * load CodeMirror only when a snippet is actually being edited.
 */
export function SnippetCssEditor({
  value,
  onChange,
  height = "320px",
}: {
  value: string;
  onChange: (value: string) => void;
  /** Any CSS height; the Snippets tab gives it more room than Settings. */
  height?: string;
}) {
  return (
    <CodeMirror
      value={value}
      height={height}
      extensions={extensions}
      basicSetup={basicSetup}
      onChange={onChange}
      theme="dark"
    />
  );
}
