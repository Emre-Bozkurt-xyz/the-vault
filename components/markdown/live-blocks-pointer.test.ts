import { describe, expect, it } from "vitest";

import { markdownTableCells, sourceOffsetForRenderedText } from "@/components/markdown/live-blocks";

describe("markdownTableCells", () => {
  it("finds trimmed cells with outer pipes", () => {
    const line = "| Name | Value |";
    expect(markdownTableCells(line).map(({ from, to }) => line.slice(from, to))).toEqual(["Name", "Value"]);
  });

  it("handles rows without outer pipes", () => {
    const line = "a | b";
    expect(markdownTableCells(line).map(({ from, to }) => line.slice(from, to))).toEqual(["a", "b"]);
  });

  it("ignores escaped pipes and pipes in code", () => {
    const line = String.raw`| a \| b | ${"`x|y`"} |`;
    expect(markdownTableCells(line).map(({ from, to }) => line.slice(from, to))).toEqual([String.raw`a \| b`, "`x|y`"]);
  });

  it("keeps a wiki link's pipe inside its cell", () => {
    const line = "| [[doc:1|Label]] | [[Title]] | b |";
    expect(markdownTableCells(line).map(({ from, to }) => line.slice(from, to))).toEqual(["[[doc:1|Label]]", "[[Title]]", "b"]);
  });

  it("keeps empty cells", () => {
    const line = "|  | b |";
    expect(markdownTableCells(line).map(({ from, to }) => line.slice(from, to))).toEqual(["", "b"]);
  });
});

describe("sourceOffsetForRenderedText", () => {
  it("maps plain text one to one", () => {
    expect(sourceOffsetForRenderedText("Body line.", "Body")).toBe(4);
  });

  it("skips Markdown syntax between rendered characters", () => {
    const source = "a **bold** word";
    expect(source.slice(0, sourceOffsetForRenderedText(source, "a bol"))).toBe("a **bol");
  });

  it("skips quote markers across lines", () => {
    const source = "Title\n> Body line.";
    expect(source.slice(0, sourceOffsetForRenderedText(source, "TitleBody"))).toBe("Title\n> Body");
  });

  it("skips rendered text missing from the source (a default title)", () => {
    const source = "\n> Body";
    expect(source.slice(0, sourceOffsetForRenderedText(source, "NoteBo"))).toBe("\n> Bo");
  });
});
