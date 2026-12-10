/**
 * Template macros (docs/31_FOLDER_TEMPLATES_PLAN.md §2): the `{{…}}`
 * placeholders a template is filled with when a document is made from it.
 *
 * - `{{title}}`, `{{date}}` (YYYY-MM-DD), `{{time}}` (HH:mm), `{{weekday}}`.
 * - `{{date:FORMAT}}`, `{{time:FORMAT}}`: Moment-style tokens (see
 *   {@link formatLocalTimestamp}); the two differ only in their default.
 * - Offsets on `date` and `time`: `{{date+1d}}`, `{{date-2w:dddd, MMM D}}`,
 *   units `d`, `w`, `M` (months), `y`.
 * - `{{folder}}`, `{{folderPath}}`, `{{author}}`.
 * - `{{cursor}}`: removed; the first one's position is returned.
 *
 * Names are case-insensitive, formats and units case-sensitive, whitespace
 * inside the braces is tolerated. Anything unknown or malformed stays exactly
 * as written. One pass: a filled value (a title containing `{{date}}`) is never
 * expanded again.
 *
 * Time is the creator's wall clock, as components with no zone: calendar
 * arithmetic runs on those through UTC dates, so neither the server's zone nor
 * a daylight-saving change can shift a day.
 */

/** A wall-clock moment, no zone. Months are 1-12. */
export type LocalTimestamp = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

export type MacroContext = {
  /** The creator's local time when the document is made. */
  now: LocalTimestamp;
  title: string;
  /** The name of the folder the document is filed in; empty at the root. */
  folder: string;
  /** That folder's path ("Food/Marinades"), from folders the creator can see. */
  folderPath: string;
  /** The creator's display name. */
  author: string;
};

export type MacroResult = {
  text: string;
  /** Where the first `{{cursor}}` was, as an index into `text`; null without one. */
  cursor: number | null;
};

/** `YYYY-MM-DDTHH:mm:ss`, no zone: how a client sends its wall clock. */
export const LOCAL_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** A UTC date for these calendar components; out-of-range days roll over. */
function utcDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  // `setUTCFullYear`, not `Date.UTC`, which reads years 0-99 as 1900-1999.
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function daysInMonth(year: number, month: number): number {
  return utcDate(year, month + 1, 0).getUTCDate();
}

/** Parses `YYYY-MM-DDTHH:mm:ss`; null for any other shape or an impossible moment (Feb 30, 24:00). */
export function parseLocalTimestamp(value: string): LocalTimestamp | null {
  const match = LOCAL_TIMESTAMP_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  return { year, month, day, hour, minute, second };
}

export function isLocalTimestamp(value: string): boolean {
  return parseLocalTimestamp(value) !== null;
}

/** A `Date`'s local wall clock as `YYYY-MM-DDTHH:mm:ss` (what the client sends). */
export function localTimestampOf(date: Date): string {
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

/** A `Date`'s local wall clock as components. */
export function localTimestampFrom(date: Date): LocalTimestamp {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: date.getSeconds(),
  };
}

export type OffsetUnit = "d" | "w" | "M" | "y";

/**
 * Moves a moment by whole days, weeks, months or years; the time of day stays.
 * Month and year steps keep the day of the month, clamped to the target
 * month's last day (Jan 31 + 1M is Feb 28 or 29).
 */
export function shiftLocalTimestamp(moment: LocalTimestamp, amount: number, unit: OffsetUnit): LocalTimestamp {
  if (unit === "d" || unit === "w") {
    const date = utcDate(moment.year, moment.month, moment.day + amount * (unit === "w" ? 7 : 1));
    return { ...moment, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
  }
  const months = moment.year * 12 + (moment.month - 1) + amount * (unit === "y" ? 12 : 1);
  const year = Math.floor(months / 12);
  const month = months - year * 12 + 1;
  return { ...moment, year, month, day: Math.min(moment.day, daysInMonth(year, month)) };
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A `[literal]`, or a token; alternatives longest first, so `MMMM` is never read as `MM` `MM`. */
const FORMAT_TOKEN = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|ss|A|a/g;

export const DATE_FORMAT = "YYYY-MM-DD";
export const TIME_FORMAT = "HH:mm";

/**
 * Formats a moment with Moment-style tokens: `YYYY` `YY` `MMMM` `MMM` `MM` `M`
 * `DD` `D` `dddd` `ddd` `HH` `H` `hh` `h` `mm` `ss` `A` `a`; `[text]` is
 * literal and any other character passes through. English names.
 */
export function formatLocalTimestamp(moment: LocalTimestamp, format: string): string {
  const weekday = utcDate(moment.year, moment.month, moment.day).getUTCDay();
  const hour12 = moment.hour % 12 === 0 ? 12 : moment.hour % 12;

  return format.replace(FORMAT_TOKEN, (token: string, literal: string | undefined) => {
    if (literal !== undefined) return literal;
    switch (token) {
      case "YYYY":
        return pad(moment.year, 4);
      case "YY":
        return pad(Math.abs(moment.year) % 100);
      case "MMMM":
        return MONTHS[moment.month - 1];
      case "MMM":
        return MONTHS[moment.month - 1].slice(0, 3);
      case "MM":
        return pad(moment.month);
      case "M":
        return String(moment.month);
      case "DD":
        return pad(moment.day);
      case "D":
        return String(moment.day);
      case "dddd":
        return WEEKDAYS[weekday];
      case "ddd":
        return WEEKDAYS[weekday].slice(0, 3);
      case "HH":
        return pad(moment.hour);
      case "H":
        return String(moment.hour);
      case "hh":
        return pad(hour12);
      case "h":
        return String(hour12);
      case "mm":
        return pad(moment.minute);
      case "ss":
        return pad(moment.second);
      case "A":
        return moment.hour < 12 ? "AM" : "PM";
      default: // "a"
        return moment.hour < 12 ? "am" : "pm";
    }
  });
}

/** `{{…}}` with no braces inside, so `{{{title}}}` fills the inner one. */
const MACRO = /\{\{([^{}]*)\}\}/g;

/** Inside the braces: a name, an optional offset, an optional `:format`. */
const MACRO_BODY = /^\s*([A-Za-z]+)\s*(?:([+-])\s*(\d{1,4})\s*([dwMy]))?\s*(?::([\s\S]*))?$/;

const MARKER = Symbol("cursor");

/** The value for one macro body, the cursor marker, or null to leave it as written. */
function expandOne(body: string, context: MacroContext): string | typeof MARKER | null {
  const match = MACRO_BODY.exec(body);
  if (!match) return null;
  const [, rawName, sign, amount, unit, rawFormat] = match;
  const name = rawName.toLowerCase();
  const format = rawFormat?.trim();

  if (name === "date" || name === "time") {
    if (format === "") return null;
    const moment = sign
      ? shiftLocalTimestamp(context.now, Number(amount) * (sign === "-" ? -1 : 1), unit as OffsetUnit)
      : context.now;
    return formatLocalTimestamp(moment, format ?? (name === "date" ? DATE_FORMAT : TIME_FORMAT));
  }

  // Only `date` and `time` take an offset or a format.
  if (sign || rawFormat !== undefined) return null;

  switch (name) {
    case "title":
      return context.title;
    case "weekday":
      return formatLocalTimestamp(context.now, "dddd");
    case "folder":
      return context.folder;
    case "folderpath":
      return context.folderPath;
    case "author":
      return context.author;
    case "cursor":
      return MARKER;
    default:
      return null;
  }
}

/** Fills every macro in `text` in one pass; see the module comment for the grammar. */
export function expandMacros(text: string, context: MacroContext): MacroResult {
  let output = "";
  let cursor: number | null = null;
  let last = 0;

  for (const match of text.matchAll(MACRO)) {
    const value = expandOne(match[1], context);
    if (value === null) continue;
    output += text.slice(last, match.index);
    if (value === MARKER) cursor ??= output.length;
    else output += value;
    last = match.index + match[0].length;
  }

  return { text: output + text.slice(last), cursor };
}

/** Whether `text` uses `{{folder}}` or `{{folderPath}}`, so a caller can skip looking the folder up. */
export function usesFolderMacros(text: string): boolean {
  return /\{\{\s*folder(?:path)?\s*\}\}/i.test(text);
}

/**
 * A position in `text` as the editor counts it, with the text's length:
 * CodeMirror reads `\r\n` as one line break, so each pair before the position
 * is one character fewer there.
 */
export function editorPosition(text: string, index: number): { offset: number; length: number } {
  const pairs = (slice: string) => slice.split("\r\n").length - 1;
  return { offset: index - pairs(text.slice(0, index)), length: text.length - pairs(text) };
}

/**
 * `content` placed in a filled template at its cursor (or after the end when
 * it has none), as a block of its own: a blank line separates it from text
 * on the line before. Used when content is created inside a folder's template.
 */
export function placeAtCursor(filled: MacroResult, content: string): string {
  const at = filled.cursor ?? filled.text.length;
  const before = filled.text.slice(0, at).trimEnd();
  const after = filled.text.slice(at).trim();
  return `${[before, content.trim(), after].filter(Boolean).join("\n\n")}\n`;
}
