import { completeFromList, ifNotIn, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { localCompletionSource as localJavaScript, snippets, typescriptSnippets } from "@codemirror/lang-javascript";

import { fenceOffset, type CodeFence } from "@/components/markdown/code-fences";
import { mergeResults, wordBefore } from "@/components/markdown/completions/shared";
import { stdCompletion, stdLibrary } from "@/components/markdown/completions/std";
import { typedMembersAt, typedMembersAvailable } from "@/lib/code/typescript-client";
import type { BlockLanguage } from "@/lib/code/typescript-completions";

/**
 * JavaScript, Python and SQL: what their language packages ship, put together,
 * with the standard library. The packages register their part themselves, but a
 * fence only mounts their grammar (docs/37_CODE_COMPLETION_PLAN.md, "What
 * happens today"). Python and SQL load with their grammar, never with the editor.
 */
const keywordList = (words: string): Completion[] => words.trim().split(/\s+/).map((label) => ({ label, type: "keyword" }));

type Sync = CompletionResult | null;

/** The caret's line up to the caret. */
function lineBefore(context: CompletionContext) {
  const line = context.state.doc.lineAt(context.pos);
  return line.text.slice(0, context.pos - line.from);
}

// --- JavaScript and TypeScript -----------------------------------------------

const javascriptWords = keywordList(
  `async await break case catch class const continue default delete do else export extends false finally for from function if import in
   instanceof let new null of return static super switch this throw true try typeof undefined var void while yield`,
);
const typescriptWords = [
  ...javascriptWords,
  ...keywordList(
    `abstract any as boolean declare enum implements interface keyof never number object private protected public readonly satisfies string
     type unknown`,
  ),
];
const javascriptText = ["TemplateString", "String", "RegExp", "LineComment", "BlockComment"];
// Places where a name is being made up, or is text: CodeMirror's own list.
const notJavaScript = [
  ...javascriptText, "VariableDefinition", "TypeDefinition", "Label", "PropertyDefinition", "PropertyName", "PrivatePropertyDefinition",
  "PrivatePropertyName", "JSXText", "JSXAttributeValue", "JSXOpenTag", "JSXCloseTag", "JSXSelfClosingTag", ".", "?.",
];
const javascriptNames = ifNotIn(notJavaScript, completeFromList([...snippets, ...javascriptWords]));
const typescriptNames = ifNotIn(notJavaScript, completeFromList([...typescriptSnippets, ...typescriptWords]));
const localNames = ifNotIn(notJavaScript, localJavaScript);

export function javascriptCompletions(context: CompletionContext, typescript: boolean): Sync {
  if (!wordBefore(context)) return null;
  return mergeResults(context, [localNames(context) as Sync, (typescript ? typescriptNames : javascriptNames)(context) as Sync]);
}

/**
 * The same with Node's globals, for blocks Run executes; a drawing's script runs
 * in a browser. After a dot TypeScript answers, from a worker, and where that
 * isn't to be had (a phone), the list of what globals such as `Math` hold.
 */
export async function nodeCompletions(context: CompletionContext, fence: CodeFence, language: BlockLanguage): Promise<Sync> {
  if (context.tokenBefore(javascriptText)) return null;
  const before = lineBefore(context);
  const dot = /(?:\?\.|(?<!\.)\.)([\w$#]*)$/.exec(before);
  if (dot && !/(?<![\w$.])\d+\.\w*$/.test(before) && typedMembersAvailable()) {
    const found = await typedMembersAt(fence.source, fenceOffset(context.state, fence, context.pos), language);
    if (context.aborted) return null;
    if (found) {
      const options = found.map(({ name, kind }): Completion => ({ label: name, type: kind }));
      return mergeResults(context, [{ from: context.pos - dot[1].length, options, validFor: /^[\w$#]*$/ }]);
    }
  }

  const member = /(?<![\w$.])([A-Za-z]\w*)\.(\w*)$/.exec(before);
  const here = member ? null : javascriptCompletions(context, language.startsWith("ts"));
  if (!member && !here) return null;
  const { globals, members } = await stdLibrary("javascript");
  if (context.aborted) return null;

  if (member) {
    const options = (members[member[1]] ?? []).map(stdCompletion);
    return mergeResults(context, [{ from: context.pos - member[2].length, options, validFor: /^\w*$/ }]);
  }
  return mergeResults(context, [here, here && { from: here.from, options: globals.map(stdCompletion), validFor: here.validFor }]);
}

// --- Python ------------------------------------------------------------------

const pythonWords = keywordList(
  `and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal
   not or pass raise return try while with yield`,
);
const pythonText = ["String", "FormatString", "Comment"];
const pythonNames = ifNotIn([...pythonText, "PropertyName"], completeFromList(pythonWords));

/** What an `import` in the block makes each name stand for: `np` → `numpy`. */
export function pythonModules(source: string) {
  const modules = new Map<string, string>();
  const add = (list: string, from = "") => {
    for (const part of list.split(",")) {
      const match = /^\s*([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(part);
      if (match) modules.set(match[2] ?? match[1], from + match[1]);
    }
  };
  for (const [, list] of source.matchAll(/^[ \t]*import[ \t]+([^\n#]+)/gm)) add(list);
  for (const [, from, list] of source.matchAll(/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+\(?([^\n#)]+)/gm)) add(list, `${from}.`);
  return modules;
}

const literals: readonly (readonly [type: string, value: RegExp])[] = [
  ["str", /^(?:[rbfu]{0,2}(["'])(?:(?!\1).)*\1|[rbfu]{0,2}(?:"""|''').*|(?:str|input)\([^()]*\))$/i],
  ["list", /^(?:\[[^\]]*\]?|(?:list|sorted)\([^()]*\))$/],
  ["dict", /^(?:\{\}|\{[^}]*:[^}]*\}?|dict\([^()]*\))$/],
  ["set", /^(?:\{[^}:]+\}|set\([^()]*\))$/],
];

/**
 * The built-in type of a name that the block only ever sets to literals of one
 * type. Not inference: bound in any other way, it has none.
 */
export function literalType(source: string, name: string) {
  if (!/^\w+$/.test(name)) return undefined;
  const set = new RegExp(`^[ \\t]*${name}(?:[ \\t]*:[^=\\n]+)?[ \\t]*=(?!=)[ \\t]*(.+?)[ \\t]*(?:#.*)?$`, "gm");
  const found = new Set(Array.from(source.matchAll(set), ([, value]) => literals.find(([, pattern]) => pattern.test(value))?.[0]));
  const otherwise = new RegExp(
    `\\bfor\\b[^\\n:]*\\b${name}\\b[^\\n:]*\\bin\\b|\\bas\\s+${name}\\b|\\b(?:def|lambda)\\b[^\\n:]*\\b${name}\\b|\\b${name}\\s*(?:,[\\w\\s,]*)=(?!=)|,\\s*${name}\\s*=(?!=)`,
  );
  return found.size === 1 && !otherwise.test(source) ? [...found][0] : undefined;
}

export async function pythonCompletions(context: CompletionContext, source: string): Promise<Sync> {
  if (context.tokenBefore(pythonText)) return null;
  const before = lineBefore(context);
  const importing = /^\s*(?:import\s+(?:[\w.]+(?:\s+as\s+\w+)?\s*,\s*)*|from\s+)([\w.]*)$/.exec(before);
  const listed = /^\s*from\s+([\w.]+)\s+import\s+\(?(?:\w+(?:\s+as\s+\w+)?\s*,\s*)*(\w*)$/.exec(before);
  const member = /(?<![\w.)\]"'])([A-Za-z_][\w.]*)\.(\w*)$/.exec(before);

  if (importing || listed || member) {
    const { globals, members } = await stdLibrary("python");
    if (context.aborted) return null;
    if (importing) {
      const names = new Set([...Object.keys(members).filter((name) => !name.startsWith("<")), ...globals.map(([, name]) => name)]);
      const options = [...names].map((label): Completion => ({ label, type: "namespace" }));
      return mergeResults(context, [{ from: context.pos - importing[1].length, options, validFor: /^[\w.]*$/ }]);
    }
    const [known, typed] = listed
      ? [listed[1], listed[2]]
      : [pythonModules(source).get(member![1]) ?? `<${literalType(source, member![1])}>`, member![2]];
    return mergeResults(context, [
      { from: context.pos - typed.length, options: (members[known] ?? []).map(stdCompletion), validFor: /^\w*$/ },
    ]);
  }

  if (!wordBefore(context)) return null;
  const { globalCompletion, localCompletionSource } = await import("@codemirror/lang-python");
  if (context.aborted) return null;
  return mergeResults(context, [
    localCompletionSource(context) as Sync,
    globalCompletion(context) as Sync,
    pythonNames(context) as Sync,
  ]);
}

// --- SQL ---------------------------------------------------------------------

/** Tables and their columns, from the `CREATE TABLE`s in `text`. */
export function sqlTables(text: string) {
  const tables: Record<string, string[]> = {};
  const create = /\bcreate\s+(?:temp(?:orary)?\s+)?table\s+(?:if\s+not\s+exists\s+)?["`[]?(\w+)["`\]]?\s*\(/gi;
  for (const match of text.matchAll(create)) {
    const start = match.index + match[0].length;
    let end = start;
    for (let depth = 1; end < text.length && depth > 0; end += 1) {
      if (text[end] === "(") depth += 1;
      else if (text[end] === ")") depth -= 1;
    }
    tables[match[1]] = text
      .slice(start, end - 1)
      .replace(/--.*$/gm, "")
      .replace(/\([^()]*\)/g, "")
      .split(",")
      .map((part) => /^\s*["`[]?(\w+)/.exec(part)?.[1] ?? "")
      .filter((column) => column && !/^(primary|foreign|unique|constraint|check|key|index|exclude)$/i.test(column));
  }
  return tables;
}

/** Keywords in the case the block already uses, and the tables the note's SQL blocks create. */
export async function sqlCompletions(context: CompletionContext, source: string, allSql: () => string): Promise<Sync> {
  const afterDot = /\w\.\w*$/.test(lineBefore(context));
  const typed = wordBefore(context);
  if (!afterDot && !typed) return null;
  const { keywordCompletionSource, schemaCompletionSource, StandardSQL } = await import("@codemirror/lang-sql");
  if (context.aborted) return null;

  const schema = sqlTables(allSql());
  if (afterDot) return mergeResults(context, [schemaCompletionSource({ schema, dialect: StandardSQL })(context) as Sync]);

  const upper = /\b(SELECT|FROM|CREATE|INSERT|UPDATE|DELETE|WITH)\b/.test(source) || /^[A-Z]{2}/.test(typed?.word ?? "");
  const keywords = keywordCompletionSource(StandardSQL, upper)(context) as Sync;
  const names: Completion[] = [
    ...Object.keys(schema).map((label) => ({ label, type: "class", detail: "table", boost: 5 })),
    ...[...new Set(Object.values(schema).flat())].map((label) => ({ label, type: "property", detail: "column", boost: 4 })),
  ];
  return mergeResults(context, [keywords && { ...keywords, options: names }, keywords]);
}
