import { describe, expect, it } from "vitest";

import {
  linkMarkdown,
  linkPanelRequestAt,
  looksLikeUrl,
  matchingDocuments,
  normalizeLinkUrl,
} from "@/components/markdown/link-panel-model";

describe("the link panel's address field", () => {
  it("takes web, mail and in-app addresses, and adds https:// to a bare domain", () => {
    expect(normalizeLinkUrl(" https://x.test/a ")).toBe("https://x.test/a");
    expect(normalizeLinkUrl("mailto:me@x.test")).toBe("mailto:me@x.test");
    expect(normalizeLinkUrl("/docs/123")).toBe("/docs/123");
    expect(normalizeLinkUrl("#heading")).toBe("#heading");
    expect(normalizeLinkUrl("example.com/page?q=1")).toBe("https://example.com/page?q=1");
    expect(normalizeLinkUrl("localhost:3000/docs")).toBe("https://localhost:3000/docs");
  });

  it("refuses words and unsafe schemes, which search documents instead", () => {
    expect(normalizeLinkUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkUrl("meeting notes")).toBeNull();
    expect(normalizeLinkUrl("notes")).toBeNull();
    expect(normalizeLinkUrl("")).toBeNull();
    expect(looksLikeUrl("recipes")).toBe(false);
    expect(looksLikeUrl("x.test")).toBe(true);
  });
});

describe("what the link panel writes", () => {
  it("writes a Markdown link, or a wiki link for a document", () => {
    expect(linkMarkdown("the docs", { kind: "url", url: "https://x.test" })).toBe("[the docs](https://x.test)");
    expect(linkMarkdown("", { kind: "url", url: "https://x.test" })).toBe("[https://x.test](https://x.test)");
    expect(linkMarkdown("a [b]", { kind: "url", url: "https://x.test/a b" })).toBe("[a \\[b\\]](<https://x.test/a b>)");
    expect(linkMarkdown("Read this", { kind: "document", key: "doc:1", title: "Plan" })).toBe("[[doc:1|Read this]]");
    expect(linkMarkdown("", { kind: "document", key: "doc:1", title: "Plan | v2" })).toBe("[[doc:1|Plan v2]]");
  });

  it("suggests documents by title, best match first", () => {
    const documents = [
      { key: "doc:1", title: "Weekly plan", detail: "document" },
      { key: "doc:2", title: "Plan B", detail: "document" },
      { key: "doc:3", title: "Airplanes", detail: "document" },
      { key: "doc:4", title: "Recipes", detail: "document" },
    ];
    expect(matchingDocuments(documents, "plan").map((document) => document.key)).toEqual(["doc:2", "doc:1", "doc:3"]);
    expect(matchingDocuments(documents, "  ")).toEqual([]);
    expect(matchingDocuments(documents, "plan", 1)).toHaveLength(1);
  });
});

describe("what the link panel opens on", () => {
  const title = (key: string) => (key === "doc:1" ? "Plan" : null);

  it("edits the link the caret is in", () => {
    const line = "go [here](https://x.test \"t\") and [[doc:1|that]] or [[Notes]]";
    expect(linkPanelRequestAt(line, 10, 15, 15, 15, title)).toEqual({
      from: 13,
      to: 39,
      text: "here",
      target: { kind: "url", url: "https://x.test" },
      editing: true,
    });
    const wiki = 10 + line.indexOf("[[doc");
    expect(linkPanelRequestAt(line, 10, wiki + 3, wiki + 3, wiki + 3, title)).toMatchObject({
      text: "that",
      target: { kind: "document", key: "doc:1", title: "Plan" },
      editing: true,
    });
    // No alias: the text starts empty, so keeping it keeps the link's look.
    const notes = 10 + line.indexOf("[[Notes");
    expect(linkPanelRequestAt(line, 10, notes + 4, notes + 4, notes + 4, title)).toMatchObject({
      text: "",
      target: { kind: "document", key: "Notes", title: "Notes" },
    });
  });

  it("links the selected words, or inserts at the caret", () => {
    expect(linkPanelRequestAt("see the docs now", 0, 4, 12, 12, title)).toEqual({
      from: 4,
      to: 12,
      text: "the docs",
      target: null,
      editing: false,
    });
    // Across lines: nothing is linked; the panel inserts at the head.
    expect(linkPanelRequestAt("second line", 20, 5, 25, 25, title)).toEqual({
      from: 25,
      to: 25,
      text: "",
      target: null,
      editing: false,
    });
  });
});
