import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";

/** Pieces the code completion sources share (docs/37_CODE_COMPLETION_PLAN.md). */

/** A completion that may show a colour beside its name. Read when the menu draws it. */
export type CodeCompletion = Completion & { swatch?: () => string | null };

/** Letters typed before names are offered without asking. */
const MIN_LETTERS = 2;

/** The identifier being typed, when it is long enough to act on by itself. */
export function wordBefore(context: CompletionContext, pattern = /[\w$]*$/, letters = MIN_LETTERS) {
  const line = context.state.doc.lineAt(context.pos);
  const word = pattern.exec(line.text.slice(0, context.pos - line.from))?.[0] ?? "";
  return context.explicit || word.length >= letters ? { from: context.pos - word.length, word } : null;
}

/**
 * Joins results that complete the same word. A name two sources know is shown
 * once, as the first one has it. Null when nothing is left to offer, or only
 * what is already there.
 */
export function mergeResults(
  context: CompletionContext,
  results: readonly (CompletionResult | null | undefined)[],
): CompletionResult | null {
  const found = results.filter((result): result is CompletionResult => Boolean(result?.options.length));
  if (found.length === 0) return null;
  const { from, validFor } = found[0];
  const seen = new Set<string>();
  const options: Completion[] = [];

  for (const result of found) {
    if (result.from !== from) continue;
    const own = new Set<string>();
    for (const option of result.options) {
      if (seen.has(option.label)) continue;
      own.add(option.label);
      options.push(option);
    }
    own.forEach((label) => seen.add(label));
  }

  const typed = context.state.sliceDoc(from, context.pos);
  const matches = options.filter((option) => option.label.toLowerCase().startsWith(typed.toLowerCase()));
  if (!context.explicit && typed && matches.length === 1 && matches[0].label === typed && !matches[0].apply) return null;
  return { from, options, validFor };
}

/** The last `limit` characters before `pos`, not reaching past `start`. */
export function textBefore(state: EditorState, start: number, pos: number, limit = 2000) {
  return state.sliceDoc(Math.max(start, pos - limit), pos);
}
