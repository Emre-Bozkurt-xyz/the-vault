/**
 * Reading a long text in parts. A read that names no size gets a first part of
 * about this many characters (some 6,000 tokens) and is told what is left; the
 * caller can continue, jump to a heading, or ask for more at once. Nothing is
 * ever out of reach, it is only not sent unasked.
 */
export const READ_CHARS = 24_000;
/** The most one read returns when the caller raises the size. */
export const MAX_READ_CHARS = 400_000;

export type MarkdownWindow = {
  markdown: string;
  /** 1-based, inclusive. */
  startLine: number;
  endLine: number;
  /** Set when the text stopped early: where to continue, and how much is left. */
  rest?: { startLine: number; chars: number };
};

/**
 * Whole lines from `startLine` (to `endLine`, or the end) until `maxChars`.
 * At least one line is returned, however long, so a reader always advances.
 */
export function windowMarkdown(
  markdown: string,
  options: { startLine?: number; endLine?: number; maxChars?: number } = {},
): MarkdownWindow {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const first = Math.max(1, options.startLine ?? 1);
  const last = Math.min(lines.length, options.endLine ?? lines.length);
  const maxChars = options.maxChars ?? READ_CHARS;
  const wanted = lines.slice(first - 1, last);

  let taken = 0;
  let chars = 0;
  for (const line of wanted) {
    if (taken > 0 && chars + line.length + 1 > maxChars) break;
    chars += line.length + 1;
    taken += 1;
  }

  const rest = wanted.slice(taken);

  return {
    markdown: wanted.slice(0, taken).join("\n"),
    startLine: first,
    endLine: first + taken - 1,
    ...(rest.length > 0
      ? { rest: { startLine: first + taken, chars: rest.join("\n").length } }
      : {}),
  };
}
