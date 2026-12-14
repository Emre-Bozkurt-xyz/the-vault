import type { CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { cssLanguage } from "@codemirror/lang-css";
import { htmlCompletionSource } from "@codemirror/lang-html";
import { javascriptLanguage } from "@codemirror/lang-javascript";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

import { codeFenceAt, isMarkdownLeafBlock, type CodeFence } from "@/components/markdown/code-fences";
import { isInsideCode } from "@/components/markdown/completion-context";
import { cssCompletions, plainCss, type CssSurface } from "@/components/markdown/completions/css";
import { javascriptCompletions, nodeCompletions, pythonCompletions, sqlCompletions } from "@/components/markdown/completions/languages";
import { markupCompletions } from "@/components/markdown/completions/markup";
import { textCompletions, textLanguages, usedKeys } from "@/components/markdown/completions/text-languages";
import { resolveCodeLanguage } from "@/lib/code/languages";
import { isInlineStyleProperty } from "@/lib/html-style";
import { visualFenceKind } from "@/lib/visuals/fence";
import { chartColors, visualVariables } from "@/lib/visuals/variables";

/**
 * Completion inside code, and for raw HTML in prose
 * (docs/37_CODE_COMPLETION_PLAN.md). One source decides by the innermost
 * language under the caret, so CSS in an SVG's `<style>` is CSS and an HTML tag
 * is never offered where a property belongs.
 */
export function createCodeCompletionSource({ opensByItself }: { opensByItself: boolean }): CompletionSource {
  return (context) => {
    const fence = fenceBodyAt(context.state, context.pos);
    if (!fence) return isInsideCode(context.state, context.pos) ? null : proseHtml(context);
    return context.explicit || opensByItself ? codeCompletions(context, fence) : null;
  };
}

/** Larger blocks are read too slowly to search on every key. */
const MAX_SEARCHED = 128 * 1024;

/** The fence whose body holds `pos`; its opening and closing lines are not code. */
export function fenceBodyAt(state: EditorState, pos: number): CodeFence | null {
  if (!isInsideCode(state, pos)) return null;
  const fence = codeFenceAt(state, pos);
  if (!fence || pos < fence.bodyFrom) return null;
  return fence.closed && pos >= fence.bodyTo ? null : fence;
}

function codeCompletions(context: CompletionContext, fence: CodeFence) {
  const language = resolveCodeLanguage(fence.info)?.id;
  const text = fence.source.length <= MAX_SEARCHED ? fence.source : "";
  const result = (() => {
    switch (language) {
      case "css":
        return cssCompletions(context, plainCss, { from: fence.bodyFrom, kind: "sheet", text });
      case "svg":
      case "html": {
        const css = visualFenceKind(fence.info) ? drawnCss : plainCss;
        if (cssLanguage.isActiveAt(context.state, context.pos, -1) && !inAttribute(context, fence)) {
          return cssCompletions(context, css, { from: fence.bodyFrom, kind: "sheet", text });
        }
        if (javascriptLanguage.isActiveAt(context.state, context.pos, -1)) return javascriptCompletions(context, false);
        return markupCompletions(context, { from: fence.bodyFrom, text, kind: language, css });
      }
      case "javascript":
      case "jsx":
        return nodeCompletions(context, fence, language === "jsx" ? "jsx" : "js");
      case "typescript":
      case "tsx":
        return nodeCompletions(context, fence, language === "tsx" ? "tsx" : "ts");
      case "python":
        return pythonCompletions(context, text);
      case "sql":
        return sqlCompletions(context, text, () => sqlInDocument(context.state));
      case "json":
        return usedKeys(context, text, /"([\w-]+)"\s*:/g);
      case "yaml":
        return usedKeys(context, text, /^[ \t-]*([\w-]+):/gm);
      default: {
        const known = language ? textLanguages[language] : undefined;
        return known && text ? textCompletions(context, fence, known) : null;
      }
    }
  })();

  // A snippet's new lines can repeat spaces, but not a quote's `>`.
  if (!fence.prefix.includes(">")) return result;
  const flat = (found: CompletionResult | null) => found && { ...found, options: found.options.filter((option) => typeof option.apply !== "function") };
  return result instanceof Promise ? result.then(flat) : flat(result);
}

/**
 * Every SQL block's text. A query is usually written below the block that
 * creates its tables, and SQL doesn't run here: a name from another block is
 * not a suggestion that fails, as it would be in the languages that do.
 */
function sqlInDocument(state: EditorState) {
  const blocks: string[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "FencedCode") return !isMarkdownLeafBlock(node.name);
      const fence = codeFenceAt(state, node.from + 1);
      if (fence && resolveCodeLanguage(fence.info)?.id === "sql") blocks.push(fence.source);
      return false;
    },
  });
  return blocks.join(";\n");
}

/** In a tag: `style=""` is CSS to the parser, and `markupCompletions` handles it with its range. */
function inAttribute(context: CompletionContext, fence: CodeFence) {
  const before = context.state.sliceDoc(Math.max(fence.bodyFrom, context.pos - 2000), context.pos);
  return /<[\w:-]+\s[^<>]*$/.test(before);
}

/** A drawn block's variables (`lib/visuals/variables.ts`), in the colours its frame gives them. */
const drawnCss: CssSurface = {
  variables: visualVariables,
  resolve(name) {
    const root = document.documentElement;
    const series = /^--chart-(\d)$/.exec(name);
    if (series) return chartColors[root.classList.contains("dark") ? "dark" : "light"][Number(series[1]) - 1];
    return getComputedStyle(root).getPropertyValue(name).trim() || null;
  },
};

/** Raw HTML in the text: the tags as ever, and in `style=""` the properties Vault keeps. */
function proseHtml(context: CompletionContext) {
  const { state, pos } = context;
  if (cssLanguage.isActiveAt(state, pos, -1)) {
    const line = state.doc.lineAt(pos);
    const style = /\sstyle\s*=\s*(["'])([^"']*)$/i.exec(line.text.slice(0, pos - line.from));
    if (!style) return null;
    return cssCompletions(context, { ...plainCss, allowsProperty: isInlineStyleProperty }, { from: pos - style[2].length, kind: "declarations", text: "" });
  }
  return javascriptLanguage.isActiveAt(state, pos, -1) ? null : htmlCompletionSource(context);
}
