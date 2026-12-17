import { describe, expect, it } from "vitest";

import { windowMarkdown } from "@/lib/mcp/markdown-window";

const text = ["one", "two", "three", "four"].join("\n");

describe("windowMarkdown", () => {
  it("returns a text that fits whole, with nothing left", () => {
    expect(windowMarkdown(text)).toEqual({ markdown: text, startLine: 1, endLine: 4 });
  });

  it("stops at a whole line and says where to continue", () => {
    expect(windowMarkdown(text, { maxChars: 9 })).toEqual({
      markdown: "one\ntwo",
      startLine: 1,
      endLine: 2,
      rest: { startLine: 3, chars: "three\nfour".length },
    });
  });

  it("continues to the end without losing or repeating a line", () => {
    const seen: string[] = [];
    let startLine: number | undefined = 1;
    while (startLine) {
      const part = windowMarkdown(text, { startLine, maxChars: 5 });
      seen.push(part.markdown);
      startLine = part.rest?.startLine;
    }
    expect(seen.join("\n")).toBe(text);
  });

  it("always advances, even past a line longer than the limit", () => {
    expect(windowMarkdown(`${"x".repeat(50)}\nend`, { maxChars: 10 })).toMatchObject({
      endLine: 1,
      rest: { startLine: 2 },
    });
  });

  it("keeps to the lines asked for, and reports only those as left", () => {
    expect(windowMarkdown(text, { startLine: 2, endLine: 3 })).toEqual({
      markdown: "two\nthree",
      startLine: 2,
      endLine: 3,
    });
    expect(windowMarkdown(text, { startLine: 2, endLine: 3, maxChars: 4 }).rest).toEqual({ startLine: 3, chars: 5 });
  });
});
