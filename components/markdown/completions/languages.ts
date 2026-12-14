import { completeFromList, ifNotIn, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { localCompletionSource as localJavaScript, snippets, typescriptSnippets } from "@codemirror/lang-javascript";

import { mergeResults, wordBefore } from "@/components/markdown/completions/shared";

/**
 * What the language packages ship, put together per language. The packages
 * register these themselves, but a fence only mounts their grammar
 * (docs/37_CODE_COMPLETION_PLAN.md, "What happens today"). Python and SQL load
 * with their grammar, never with the editor.
 */
const keywordList = (words: string): Completion[] => words.split(" ").map((label) => ({ label, type: "keyword" }));

const javascriptWords = keywordList(
  "async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield",
);
const typescriptWords = [
  ...javascriptWords,
  ...keywordList(
    "abstract any as boolean declare enum implements interface keyof never number object private protected public readonly satisfies string type unknown",
  ),
];
// Places where a name is being made up, or is text: CodeMirror's own list.
const notJavaScript = [
  "TemplateString", "String", "RegExp", "LineComment", "BlockComment", "VariableDefinition", "TypeDefinition", "Label",
  "PropertyDefinition", "PropertyName", "PrivatePropertyDefinition", "PrivatePropertyName", "JSXText", "JSXAttributeValue",
  "JSXOpenTag", "JSXCloseTag", "JSXSelfClosingTag", ".", "?.",
];
const javascriptNames = ifNotIn(notJavaScript, completeFromList([...snippets, ...javascriptWords]));
const typescriptNames = ifNotIn(notJavaScript, completeFromList([...typescriptSnippets, ...typescriptWords]));

type Sync = CompletionResult | null;

export function javascriptCompletions(context: CompletionContext, typescript: boolean): Sync {
  if (!wordBefore(context)) return null;
  const local = ifNotIn(notJavaScript, localJavaScript);
  return mergeResults(context, [local(context) as Sync, (typescript ? typescriptNames : javascriptNames)(context) as Sync]);
}

const pythonWords = keywordList(
  "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
);

export async function pythonCompletions(context: CompletionContext): Promise<Sync> {
  const typed = wordBefore(context);
  if (!typed) return null;
  const { globalCompletion, localCompletionSource } = await import("@codemirror/lang-python");
  if (context.aborted) return null;
  const places = ["String", "FormatString", "Comment", "PropertyName"];
  const words = ifNotIn(places, completeFromList(pythonWords));
  return mergeResults(context, [
    localCompletionSource(context) as Sync,
    globalCompletion(context) as Sync,
    words(context) as Sync,
  ]);
}

/** Keywords in the case the block already uses. */
export async function sqlCompletions(context: CompletionContext, source: string): Promise<Sync> {
  if (!wordBefore(context)) return null;
  const { keywordCompletionSource, StandardSQL } = await import("@codemirror/lang-sql");
  if (context.aborted) return null;
  const typed = wordBefore(context)?.word ?? "";
  const upper = /\b(SELECT|FROM|CREATE|INSERT|UPDATE|DELETE|WITH)\b/.test(source) || /^[A-Z]{2}/.test(typed);
  return mergeResults(context, [keywordCompletionSource(StandardSQL, upper)(context) as Sync]);
}
