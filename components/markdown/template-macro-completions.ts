import {
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { EditorSelection, Facet, type EditorState, type TransactionSpec } from "@codemirror/state";

import {
  DATE_FORMAT,
  TIME_FORMAT,
  formatLocalTimestamp,
  localTimestampFrom,
  shiftLocalTimestamp,
  type LocalTimestamp,
  type OffsetUnit,
} from "@/lib/template-macros";

/**
 * Autocomplete for template macros (docs/31_FOLDER_TEMPLATES_PLAN.md §2,
 * grammar in `lib/template-macros.ts`), in the editor's own menu:
 *
 * - `{{` lists every macro, each with what it will produce right now;
 * - `{{date+` / `{{date-3` offers the offset units, with the day they land on;
 * - `{{date:` / `{{time:` offers ready formats and, while a format is being
 *   typed, the tokens that fit, each with a live preview, plus a first row
 *   that shows what the format written so far gives and closes the macro.
 *
 * It is on only in documents that are templates ({@link templateMacroAuthoring}):
 * anywhere else `{{…}}` is plain text and a menu would promise a fill that
 * never happens.
 */

/** True in a template document: a folder's `.template`, or one in a "Templates" folder. */
export const templateMacroAuthoring = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

export type MacroTarget = {
  /** Where the `{{` starts. */
  from: number;
  /** What is written between the `{{` and the cursor. */
  body: string;
  /** What follows the cursor up to the macro's `}}`; empty when it is not closed. */
  rest: string;
  /** The end of the closing `}}`, or null when the macro is not closed yet. */
  closeTo: number | null;
};

/** The macro being written at `pos`: an unbroken `{{…` on this line that the cursor is inside. */
export function openMacroAt(state: EditorState, pos: number): MacroTarget | null {
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const open = before.lastIndexOf("{{");
  if (open < 0) return null;
  const body = before.slice(open + 2);
  if (/[{}]/.test(body)) return null;
  // Bracket closing leaves `}}` after the cursor; an existing macro has its tail there too.
  const tail = /^([^{}]*)\}\}/.exec(line.text.slice(pos - line.from));
  return {
    from: line.from + open,
    body,
    rest: tail?.[1] ?? "",
    closeTo: tail ? pos + tail[0].length : null,
  };
}

export type MacroChoice = {
  label: string;
  detail: string;
  /** The edit for choosing this, against the state it is chosen in; null when the macro is gone. */
  change: (state: EditorState) => TransactionSpec | null;
  /** Keep the menu open afterwards: there is more of the macro to write. */
  reopen?: boolean;
};

const complete = { userEvent: "input.complete" } as const;

/** Replaces the whole macro at the cursor with `insert`; the caret lands `back` characters before its end. */
function replaceMacro(insert: string, back = 0) {
  return (state: EditorState): TransactionSpec | null => {
    const pos = state.selection.main.head;
    const target = openMacroAt(state, pos);
    if (!target) return null;
    return {
      changes: { from: target.from, to: target.closeTo ?? pos, insert },
      selection: EditorSelection.cursor(target.from + insert.length - back),
      ...complete,
    };
  };
}

type NamedMacro = {
  /** What typing filters on: the macro's name, lowercase. */
  name: string;
  insert: string;
  label?: string;
  detail: (now: LocalTimestamp) => string;
  /** Caret this far before the end, with the menu reopened (`{{date:|}}`). */
  back?: number;
};

const day = (now: LocalTimestamp, amount: number, unit: OffsetUnit) =>
  formatLocalTimestamp(shiftLocalTimestamp(now, amount, unit), "ddd, MMM D");

const MACROS: NamedMacro[] = [
  { name: "title", insert: "{{title}}", detail: () => "The new document's title" },
  { name: "date", insert: "{{date}}", detail: (now) => `Today · ${formatLocalTimestamp(now, DATE_FORMAT)}` },
  { name: "date", insert: "{{date:}}", label: "{{date:…}}", back: 2, detail: () => "Today, in a format you choose" },
  { name: "date", insert: "{{date+1d}}", detail: (now) => `Tomorrow · ${day(now, 1, "d")}` },
  { name: "date", insert: "{{date-1d}}", detail: (now) => `Yesterday · ${day(now, -1, "d")}` },
  { name: "date", insert: "{{date+1w}}", detail: (now) => `A week from today · ${day(now, 1, "w")}` },
  { name: "time", insert: "{{time}}", detail: (now) => `Now · ${formatLocalTimestamp(now, TIME_FORMAT)}` },
  { name: "time", insert: "{{time:}}", label: "{{time:…}}", back: 2, detail: () => "Now, in a format you choose" },
  { name: "weekday", insert: "{{weekday}}", detail: (now) => `Today's weekday · ${formatLocalTimestamp(now, "dddd")}` },
  { name: "folder", insert: "{{folder}}", detail: () => "The name of the folder it is made in" },
  { name: "folderpath", insert: "{{folderPath}}", detail: () => "That folder's path, like Food/Marinades" },
  { name: "author", insert: "{{author}}", detail: () => "The name of whoever makes it" },
  { name: "cursor", insert: "{{cursor}}", detail: () => "Where the caret starts" },
];

const UNITS: { unit: OffsetUnit; one: string; many: string }[] = [
  { unit: "d", one: "day", many: "days" },
  { unit: "w", one: "week", many: "weeks" },
  { unit: "M", one: "month", many: "months" },
  { unit: "y", one: "year", many: "years" },
];

const DATE_PRESETS = [
  "YYYY-MM-DD",
  "MMMM D, YYYY",
  "D MMMM YYYY",
  "ddd, MMM D",
  "dddd, MMMM D",
  "DD/MM/YYYY",
  "MM/DD/YYYY",
  "MMMM YYYY",
  "dddd",
  "YYYY-MM-DD HH:mm",
];
const TIME_PRESETS = ["HH:mm", "h:mm A", "HH:mm:ss", "YYYY-MM-DD HH:mm"];

const TOKENS: [token: string, meaning: string][] = [
  ["YYYY", "Year"],
  ["YY", "Year, two digits"],
  ["MMMM", "Month name"],
  ["MMM", "Month name, short"],
  ["MM", "Month, two digits"],
  ["M", "Month number"],
  ["DD", "Day, two digits"],
  ["D", "Day of the month"],
  ["dddd", "Weekday"],
  ["ddd", "Weekday, short"],
  ["HH", "Hour, 24-hour, two digits"],
  ["H", "Hour, 24-hour"],
  ["hh", "Hour, 12-hour, two digits"],
  ["h", "Hour, 12-hour"],
  ["mm", "Minutes"],
  ["ss", "Seconds"],
  ["A", "AM or PM"],
  ["a", "am or pm"],
];

const NAME = /^\s*([A-Za-z]*)$/;
const OFFSET = /^\s*(date|time)\s*([+-])\s*(\d{0,4})$/i;
const FORMAT = /^(\s*(date|time)\s*(?:([+-])\s*(\d{1,4})\s*([dwMy]))?\s*:)([^\n]*)$/i;

function nameChoices(typed: string, now: LocalTimestamp): MacroChoice[] {
  const word = typed.toLowerCase();
  return MACROS.filter((macro) => macro.name.startsWith(word)).map((macro) => ({
    label: macro.label ?? macro.insert,
    detail: macro.detail(now),
    change: replaceMacro(macro.insert, macro.back),
    reopen: macro.back !== undefined,
  }));
}

function offsetChoices(name: string, sign: string, digits: string, now: LocalTimestamp): MacroChoice[] {
  const amount = digits ? Number(digits) : 1;
  if (amount === 0) return [];
  return UNITS.map(({ unit, one, many }) => {
    const insert = `{{${name}${sign}${amount}${unit}}}`;
    const when = `${amount} ${amount === 1 ? one : many} ${sign === "+" ? "later" : "earlier"}`;
    return {
      label: insert,
      detail: `${when} · ${day(now, sign === "+" ? amount : -amount, unit)}`,
      change: replaceMacro(insert),
    };
  });
}

function formatChoices(match: RegExpExecArray, target: MacroTarget, now: LocalTimestamp): MacroChoice[] {
  const [, head, name, sign, amount, unit, format] = match;
  const moment = sign
    ? shiftLocalTimestamp(now, Number(amount) * (sign === "-" ? -1 : 1), unit as OffsetUnit)
    : now;
  const choices: MacroChoice[] = [];

  // What is written so far, closed: its row shows what the format gives.
  const written = (format + target.rest).trim();
  if (written) {
    choices.push({
      label: `{{${head}${format}${target.rest}}}`,
      detail: formatLocalTimestamp(moment, written),
      change: (state) => {
        const pos = state.selection.main.head;
        const current = openMacroAt(state, pos);
        if (!current) return null;
        return current.closeTo === null
          ? { changes: { from: pos, insert: "}}" }, selection: EditorSelection.cursor(pos + 2), ...complete }
          : { selection: EditorSelection.cursor(current.closeTo), ...complete };
      },
    });
  }

  // Only at the end of the format: a preset replaces it, a token extends it.
  if (target.rest.trim()) return choices;

  const presets = name.toLowerCase() === "time" ? TIME_PRESETS : DATE_PRESETS;
  for (const preset of presets) {
    if (preset === written || !preset.startsWith(format.trimStart())) continue;
    choices.push({
      label: preset,
      detail: formatLocalTimestamp(moment, preset),
      change: replaceMacro(`{{${head}${preset}}}`),
    });
  }

  // Inside `[literal text]` nothing is a token.
  const literalOpen = format.lastIndexOf("[") > format.lastIndexOf("]");
  if (!literalOpen) {
    const run = /[A-Za-z]*$/.exec(format)?.[0] ?? "";
    for (const [token, meaning] of TOKENS) {
      if (token === run || !token.startsWith(run)) continue;
      choices.push({
        label: token,
        detail: `${meaning} · ${formatLocalTimestamp(moment, token)}`,
        change: (state) => {
          const pos = state.selection.main.head;
          return {
            changes: { from: pos - run.length, to: pos, insert: token },
            selection: EditorSelection.cursor(pos - run.length + token.length),
            ...complete,
          };
        },
        reopen: true,
      });
    }
  }

  return choices;
}

/**
 * What the menu offers at `pos`, with `from` where it hangs; null outside a
 * macro or when nothing fits. `now` is the writer's wall clock, for previews.
 */
export function templateMacroChoices(
  state: EditorState,
  pos: number,
  now: LocalTimestamp,
): { from: number; choices: MacroChoice[] } | null {
  const target = openMacroAt(state, pos);
  if (!target) return null;

  let from = target.from;
  let choices: MacroChoice[];
  const name = NAME.exec(target.body);
  const offset = OFFSET.exec(target.body);
  const format = FORMAT.exec(target.body);

  if (name) {
    choices = nameChoices(name[1], now);
  } else if (offset) {
    choices = offsetChoices(offset[1].toLowerCase(), offset[2], offset[3], now);
  } else if (format) {
    choices = formatChoices(format, target, now);
    from = pos - (/[A-Za-z]*$/.exec(format[6])?.[0].length ?? 0);
  } else {
    return null;
  }

  return choices.length > 0 ? { from, choices } : null;
}

export function templateMacroCompletionSource(context: CompletionContext): CompletionResult | null {
  if (!context.state.facet(templateMacroAuthoring)) return null;
  const result = templateMacroChoices(context.state, context.pos, localTimestampFrom(new Date()));
  if (!result) return null;

  return {
    from: result.from,
    // Ranked and filtered here; CodeMirror must not re-filter by label.
    filter: false,
    options: result.choices.map(
      (choice, index): Completion => ({
        label: choice.label,
        detail: choice.detail,
        type: "text",
        boost: 99 - index,
        apply: (view) => {
          const spec = choice.change(view.state);
          if (!spec) return;
          view.dispatch(spec);
          if (choice.reopen) startCompletion(view);
        },
      }),
    ),
  };
}
