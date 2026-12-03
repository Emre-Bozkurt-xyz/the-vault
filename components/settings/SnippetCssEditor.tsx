"use client";

import { css as cssLanguage } from "@codemirror/lang-css";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";

const extensions = [cssLanguage(), EditorView.lineWrapping];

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
      onChange={onChange}
      theme="dark"
    />
  );
}
