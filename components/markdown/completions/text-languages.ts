import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";

import type { CodeFence } from "@/components/markdown/code-fences";
import { mergeResults } from "@/components/markdown/completions/shared";
import { afterLast, needing, stdCompletion, stdLibrary, type StdEntry, type StdLibrary } from "@/components/markdown/completions/std";

/**
 * Completion for languages whose package ships none: their words, the names in
 * the block, and the standard library. It reads the text, not a syntax tree,
 * because Haskell, C# and shell have none. After a dot it answers only where the
 * text alone is certain (`Math.`, `std::`, an imported module); a variable's
 * type is not.
 */
export type TextLanguage = {
  words: readonly string[];
  /** Comments and strings: nothing in them is a name, and nothing opens there. */
  inert: RegExp;
  /** What a name is made of. */
  name: RegExp;
  /** Opens only on Ctrl+Space. */
  quiet?: boolean;
  /** The library part: a result replaces everything else, options join it. */
  library?: (request: Request) => Promise<CompletionResult | readonly Completion[] | null>;
};

type Request = {
  context: CompletionContext;
  fence: CodeFence;
  /** The block as it stands in the document, list indentation included. */
  source: string;
  /** The caret's line up to the caret. */
  before: string;
  /** The name being typed. */
  word: string;
};

const split = (words: string) => words.trim().split(/\s+/);
const cLike = /\/\*[^]*?(?:\*\/|$(?![^]))|\/\/.*|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g;
const identifier = /[A-Za-z_]\w*/g;
const unfinished = "|$(?![^])";

const cWords = split(`auto break case char const continue default do double else enum extern float for goto if inline int long
  register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while`);

export const textLanguages: Readonly<Record<string, TextLanguage>> = {
  java: {
    words: split(`abstract assert boolean break byte case catch char class continue default do double else enum extends false final
      finally float for if implements import instanceof int interface long native new null package permits private protected public
      record return sealed short static super switch synchronized this throw throws transient true try var void volatile while yield`),
    inert: new RegExp(`"""[^]*?(?:"""${unfinished})|${cLike.source}`, "g"),
    name: identifier,
    library: java,
  },
  c: { words: cWords, inert: cLike, name: identifier, library: c },
  cpp: {
    words: [
      ...cWords.filter((word) => word !== "restrict"),
      ...split(`bool catch class concept consteval constexpr constinit const_cast co_await co_return co_yield decltype delete
        dynamic_cast explicit export false final friend mutable namespace new noexcept nullptr operator override private protected
        public reinterpret_cast requires static_assert static_cast std template this thread_local throw true try typeid typename
        using virtual`),
    ],
    inert: new RegExp(`R"\\([^]*?(?:\\)"${unfinished})|${cLike.source}`, "g"),
    name: identifier,
    library: cpp,
  },
  csharp: {
    words: split(`abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do
      double else enum event explicit extern false finally fixed float for foreach get global if implicit in init int interface internal
      is lock long nameof namespace new null object operator out override params partial private protected public readonly record ref
      required return sbyte sealed select set short sizeof static string struct switch this throw true try typeof uint ulong unchecked
      unsafe ushort using value var virtual void volatile when where while with yield`),
    inert: new RegExp(`"""[^]*?(?:"""${unfinished})|@"(?:""|[^"])*"?|${cLike.source}`, "g"),
    name: identifier,
  },
  haskell: {
    words: split(`as case class data default deriving do else forall foreign hiding if import in infix infixl infixr instance let module
      newtype of qualified then type where`),
    inert: /\{-[^]*?(?:-\}|$(?![^]))|--.*|"(?:\\.|[^"\\\n])*"?/g,
    name: /[A-Za-z_][\w']*/g,
    library: haskell,
  },
  bash: {
    words: split(`alias break builtin case cd command continue declare do done echo elif else esac eval exec exit export false fi for
      function getopts hash if in jobs kill let local printf pushd popd pwd read readonly return select set shift shopt source test then
      time times trap true type typeset umask unalias unset until wait while`),
    inert: /(?<![^\s])#.*|'[^']*'?/g,
    name: identifier,
    quiet: true,
    library: shell,
  },
};

const MAX_WORD = 60;

export async function textCompletions(context: CompletionContext, fence: CodeFence, language: TextLanguage): Promise<CompletionResult | null> {
  const source = context.state.sliceDoc(fence.bodyFrom, fence.bodyTo);
  const caret = context.pos - fence.bodyFrom;
  const inert = Array.from(source.matchAll(language.inert), (match) => [match.index, match.index + match[0].length] as const);
  if (inert.some(([from, to]) => from < caret && (caret < to || endsOpen(source.slice(from, to), caret === to)))) return null;

  const before = source.slice(source.lastIndexOf("\n", caret - 1) + 1, caret);
  const word = new RegExp(`(?:${language.name.source})$`).exec(before)?.[0] ?? "";
  const library = (await language.library?.({ context, fence, source, before, word })) ?? null;
  if (context.aborted) return null;
  if (library && "from" in library) return library;
  if (!context.explicit && (language.quiet || word.length < 2)) return null;
  // `1.5` and `0xff`: a number, not a name.
  if (/(?<![\w])\d[\w.]*$/.test(before)) return null;

  const from = context.pos - word.length;
  const validFor = new RegExp(`^(?:${language.name.source})?$`);
  const own = [...namesIn(source, language, inert, caret - word.length)].map((label): Completion => ({ label, type: "variable", boost: 5 }));
  // After a dot only the block's own fields and methods could be meant.
  if (/(?:\.|->|::)\w*$/.test(before)) return mergeResults(context, [{ from, options: own, validFor }]);
  return mergeResults(context, [
    { from, options: language.words.map((label): Completion => ({ label, type: "keyword" })), validFor },
    { from, options: own, validFor },
    { from, options: [...(library ?? [])], validFor },
  ]);
}

/** Whether a comment or string ending at the caret is still being written. */
function endsOpen(text: string, atCaret: boolean) {
  if (!atCaret) return false;
  if (/^(?:\/\/|--|#)/.test(text)) return true;
  if (text.startsWith("/*")) return !text.endsWith("*/") || text.length < 4;
  if (text.startsWith("{-")) return !text.endsWith("-}");
  return text.length < 2 || !/["']$/.test(text) || /^["']$/.test(text);
}

/** The distinct names in a block, but for the one being typed at `typedAt`. */
function namesIn(source: string, language: TextLanguage, inert: readonly (readonly [number, number])[], typedAt: number) {
  const names = new Set<string>();
  let next = 0;
  for (const match of source.matchAll(language.name)) {
    while (next < inert.length && inert[next][1] <= match.index) next += 1;
    if (next < inert.length && match.index >= inert[next][0]) continue;
    if (match.index !== typedAt && match[0].length > 1 && match[0].length <= MAX_WORD) names.add(match[0]);
  }
  for (const word of language.words) names.delete(word);
  return names;
}

/** A result that stands alone: what can follow `import`, `Math.` and the like. */
function only(context: CompletionContext, typed: string, options: readonly Completion[], validFor = /^[\w']*$/): CompletionResult | null {
  return mergeResults(context, [{ from: context.pos - typed.length, options: [...options], validFor }]);
}

// --- Java --------------------------------------------------------------------

const javaImports = afterLast(/^\s*(?:import|package)\s/);

async function java({ context, fence, source, before, word }: Request) {
  const path = /^\s*import\s+(?:static\s+)?([\w.]*)$/.exec(before);
  const member = /(?<![\w.])([A-Z]\w*)\.(\w*)$/.exec(before);
  if (!path && !member && (word.length < 2 || /\.\w*$/.test(before))) return null;
  const library = await stdLibrary("java");

  if (path) {
    const end = context.state.sliceDoc(context.pos, context.pos + 1) === ";" ? "" : ";";
    return only(
      context,
      path[1],
      library.globals.map(([, name, from]) => ({ label: `${from}.${name}`, type: "class", apply: `${from}.${name}${end}` })),
      /^[\w.]*$/,
    );
  }
  if (member) {
    const statics = library.members[member[1]];
    return statics ? only(context, member[2], statics.map(stdCompletion)) : null;
  }
  if (!/^[A-Z]/.test(word)) return null;

  return library.globals.map((entry) => {
    const [, name, from] = entry;
    // `ArrayList` before `ArrayBlockingQueue`.
    const option = { ...stdCompletion(entry), boost: from === "java.util" ? -2 : from === "java.lang" ? -3 : -6 };
    const here = from === "java.lang" || source.includes(`import ${from}.${name};`) || source.includes(`import ${from}.*;`);
    return here ? option : needing(option, `import ${from}.${name};`, fence, javaImports);
  });
}

// --- C and C++ ---------------------------------------------------------------

const includes = afterLast(/^\s*#\s*include\b/);
const directives = split("include define undef ifdef ifndef if else elif endif pragma error");

function preprocessor({ context, before }: Request, library: StdLibrary): CompletionResult | null {
  const header = /^\s*#\s*include\s*<([\w./]*)$/.exec(before);
  if (header) {
    const end = context.state.sliceDoc(context.pos, context.pos + 1) === ">" ? "" : ">";
    return only(context, header[1], (library.headers ?? []).map((label) => ({ label, type: "namespace", apply: label + end })), /^[\w./]*$/);
  }
  const directive = /^\s*#\s*(\w*)$/.exec(before);
  return directive ? only(context, directive[1], directives.map((label) => ({ label, type: "keyword" }))) : null;
}

/** Names with the header each needs, which accepting one includes. */
function withHeader(entries: readonly StdEntry[], { source, fence }: Request) {
  const included = new Set(Array.from(source.matchAll(/^\s*#\s*include\s*<([\w./]+)>/gm), (match) => match[1]));
  return entries.map((entry) => {
    const header = entry[2];
    const there = !header || included.has(header);
    const option = { ...stdCompletion(entry), detail: header && `<${header}>`, boost: there ? 0 : -5 };
    return there ? option : needing(option, `#include <${header}>`, fence, includes);
  });
}

async function c(request: Request) {
  const directive = /^\s*#/.test(request.before);
  if (!directive && (request.word.length < 2 || /(?:\.|->)\w*$/.test(request.before))) return null;
  const library = await stdLibrary("c");
  return directive ? preprocessor(request, library) : withHeader(library.globals, request);
}

async function cpp(request: Request) {
  const { context, source, before, word } = request;
  const directive = /^\s*#/.test(before);
  const scope = /(?<![\w:])(std(?:::\w+)*)::(\w*)$/.exec(before);
  const open = /^\s*using\s+namespace\s+std\s*;/m.test(source) && word.length >= 2 && !/(?:\.|->|::)\w*$/.test(before);
  if (!directive && !scope && !open) return null;
  const library = await stdLibrary("cpp");
  if (directive) return preprocessor(request, library);
  if (!scope) return withHeader(library.members.std, request);

  const inside = `${scope[1]}::`;
  const spaces = Object.keys(library.members)
    .filter((name) => name.startsWith(inside) && !name.slice(inside.length).includes("::"))
    .map((name): Completion => ({ label: name.slice(inside.length), type: "namespace", boost: 1 }));
  return only(context, scope[2], [...spaces, ...withHeader(library.members[scope[1]] ?? [], request)]);
}

// --- Haskell -----------------------------------------------------------------

async function haskell({ context, source, before, word }: Request) {
  const importing = /^\s*import\s+(?:qualified\s+)?([\w.]*)$/.exec(before);
  const listed = /^\s*import\s+(?:qualified\s+)?([\w.]+)[^()]*\((?:.*,)?\s*([\w']*)$/.exec(before);
  const qualified = /(?<![\w.'])((?:[A-Z]\w*\.)*[A-Z]\w*)\.([\w']*)$/.exec(before);
  if (!importing && !listed && !qualified && word.length < 2) return null;
  const { members } = await stdLibrary("haskell");

  if (importing) return only(context, importing[1], Object.keys(members).map((label) => ({ label, type: "namespace" })), /^[\w.]*$/);
  if (listed) return members[listed[1]] ? only(context, listed[2], members[listed[1]].map(stdCompletion)) : null;

  const imports = Array.from(
    source.matchAll(/^\s*import\s+(qualified\s+)?([\w.]+)([ \t]+qualified)?(?:[ \t]+as[ \t]+([\w.]+))?[ \t]*(hiding\b|\()?/gm),
    ([, first, module, last, alias, list]) => ({ module, qualified: Boolean(first || last), alias: alias ?? module, chosen: list === "(" }),
  );
  if (qualified) {
    const found = imports.filter(({ module, alias }) => alias === qualified[1] || module === qualified[1]).flatMap(({ module }) => members[module] ?? []);
    return found.length > 0 ? only(context, qualified[2], found.map(stdCompletion)) : null;
  }
  // Names an import lists one by one are in the block already.
  const open = ["Prelude", ...imports.filter((each) => !each.qualified && !each.chosen).map(({ module }) => module)];
  return open.flatMap((module) => (members[module] ?? []).map(stdCompletion));
}

// --- Shell -------------------------------------------------------------------

const shellVariables = split("HOME PATH PWD USER SHELL RANDOM SECONDS LINENO OLDPWD HOSTNAME IFS");

/** `$` is certain, so it opens by itself although the rest of shell doesn't. */
async function shell({ context, source, before }: Request) {
  const variable = /\$\{?(\w*)$/.exec(before);
  if (!variable) return null;
  const assigned = Array.from(
    source.matchAll(/(?<![\w$-])([A-Za-z_]\w*)\+?=|\bfor\s+(\w+)\s+in\b|\bread\s+(?:-\w+\s+)*(\w+)/g),
    (match) => match[1] ?? match[2] ?? match[3],
  );
  return only(context, variable[1], [
    ...[...new Set(assigned)].map((label): Completion => ({ label, type: "variable", boost: 5 })),
    ...shellVariables.map((label): Completion => ({ label, type: "variable" })),
  ]);
}

// --- Data --------------------------------------------------------------------

/** JSON and YAML: keys the block already uses, when asked. */
export function usedKeys(context: CompletionContext, source: string, pattern: RegExp): CompletionResult | null {
  if (!context.explicit) return null;
  const line = context.state.doc.lineAt(context.pos);
  const typed = /[\w-]*$/.exec(line.text.slice(0, context.pos - line.from))![0];
  const keys = new Set(Array.from(source.matchAll(pattern), (match) => match[1]));
  keys.delete(typed);
  return only(context, typed, [...keys].map((label) => ({ label, type: "property" })), /^[\w-]*$/);
}
