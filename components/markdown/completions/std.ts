import type { Completion } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

import type { CodeFence } from "@/components/markdown/code-fences";

/**
 * Standard-library names (`lib/code/completion/std/`, written by
 * `scripts/generate-std-lists.mjs` from the images Run uses). Each language's
 * list loads with the first suggestion in that language.
 */
export type StdEntry = readonly [kind: string, name: string, detail?: string];
export type StdLibrary = {
  source: string;
  /** C and C++: what `#include` takes. */
  headers?: readonly string[];
  globals: readonly StdEntry[];
  /** What follows `name.` or `name::`, by that name. */
  members: Readonly<Record<string, readonly StdEntry[]>>;
};

const loaders = {
  python: () => import("@/lib/code/completion/std/python.json"),
  javascript: () => import("@/lib/code/completion/std/javascript.json"),
  java: () => import("@/lib/code/completion/std/java.json"),
  haskell: () => import("@/lib/code/completion/std/haskell.json"),
  c: () => import("@/lib/code/completion/std/c.json"),
  cpp: () => import("@/lib/code/completion/std/cpp.json"),
};

export type StdLanguage = keyof typeof loaders;

const loaded = new Map<StdLanguage, StdLibrary>();

export async function stdLibrary(language: StdLanguage): Promise<StdLibrary> {
  const known = loaded.get(language);
  if (known) return known;
  const library = (await loaders[language]()).default as unknown as StdLibrary;
  loaded.set(language, library);
  return library;
}

const types: Readonly<Record<string, string>> = { f: "function", c: "class", v: "constant", m: "namespace" };

/** Library names rank below the block's own. */
export function stdCompletion([kind, name, detail]: StdEntry): Completion {
  return { label: name, type: types[kind] ?? "variable", detail, boost: -5 };
}

/**
 * A name that needs `line` (an `import` or `#include`) in the block: accepting
 * it adds the line as part of the same edit. `insertAt` finds where in the
 * block's text it goes.
 */
export function needing(option: Completion, line: string, fence: CodeFence, insertAt: (source: string) => number): Completion {
  return {
    ...option,
    apply(view: EditorView, _completion: Completion, from: number, to: number) {
      const at = fence.bodyFrom + insertAt(view.state.sliceDoc(fence.bodyFrom, from));
      const added = `${fence.prefix}${line}\n`;
      view.dispatch({
        changes: [
          { from: at, insert: added },
          { from, to, insert: option.label },
        ],
        selection: { anchor: from + option.label.length + added.length },
        userEvent: "input.complete",
      });
    },
  };
}

/** Just after the last whole line that matches, else at the top. */
export function afterLast(pattern: RegExp) {
  return (source: string) => {
    let end = 0;
    let offset = 0;
    // The last piece is the line being typed on.
    for (const line of source.split("\n").slice(0, -1)) {
      offset += line.length + 1;
      if (pattern.test(line)) end = offset;
    }
    return end;
  };
}
