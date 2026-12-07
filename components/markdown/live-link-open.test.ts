import { describe, expect, it } from "vitest";

import { bareUrlRanges, findLinkAt } from "@/components/markdown/live-link-open";

describe("findLinkAt", () => {
  const line = "See [[Trip Notes#Day 1|the trip]], [the docs](https://example.com/a) and https://vault.example/x.";

  it("finds a wiki link with its fragment", () => {
    expect(findLinkAt(line, line.indexOf("the trip"))).toEqual({ kind: "wiki", target: "Trip Notes", fragment: "Day 1" });
  });

  it("finds a Markdown link's URL", () => {
    expect(findLinkAt(line, line.indexOf("the docs"))).toEqual({ kind: "url", url: "https://example.com/a" });
  });

  it("finds a bare URL without trailing punctuation", () => {
    expect(findLinkAt(line, line.indexOf("vault.example"))).toEqual({ kind: "url", url: "https://vault.example/x" });
  });

  it("finds in-app links, and is null away from links", () => {
    expect(findLinkAt("[local](/docs/x)", 2)).toEqual({ kind: "url", url: "/docs/x" });
    expect(findLinkAt("[odd](javascript:alert(1))", 2)).toBeNull();
    expect(findLinkAt(line, 1)).toBeNull();
  });
});

describe("findLinkAt in a table row", () => {
  it("reads a wiki link whose pipe is escaped for the table", () => {
    const row = String.raw`| [[Trip Notes\|the trip]] | x |`;
    expect(findLinkAt(row, row.indexOf("the trip"))).toEqual({ kind: "wiki", target: "Trip Notes", fragment: null });
  });
});

describe("bareUrlRanges", () => {
  const urls = (line: string) => bareUrlRanges(line).map(({ from, to }) => line.slice(from, to));

  it("finds bare URLs and autolinks, without trailing punctuation or brackets", () => {
    expect(urls("See https://example.com/a, then <https://example.org/b>.")).toEqual([
      "https://example.com/a",
      "https://example.org/b",
    ]);
  });

  it("leaves a URL that belongs to other syntax alone", () => {
    expect(urls("[docs](https://example.com/a) ![pic](https://example.com/p.png)")).toEqual([]);
    expect(urls("[[https://example.com/a|label]] ![[https://example.com/p.png]]")).toEqual([]);
    expect(urls('<a href="https://example.com/a">site</a>')).toEqual([]);
  });

  it("still finds a bare URL beside a link", () => {
    expect(urls("[docs](https://example.com/a) and https://example.com/b")).toEqual(["https://example.com/b"]);
  });
});
