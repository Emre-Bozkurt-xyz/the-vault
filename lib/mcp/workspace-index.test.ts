import { describe, expect, it } from "vitest";

import {
  countLines,
  documentPath,
  documentPreview,
  foldSearchText,
  outlineWithLines,
  parseSearchQuery,
  parseSearchTerms,
  rankDocuments,
  scoreDocument,
} from "@/lib/mcp/workspace-index";

describe("documentPath", () => {
  it("joins folder path and title, or returns the bare title at the root", () => {
    expect(documentPath("Courses/CS101", "Todo")).toBe("Courses/CS101/Todo");
    expect(documentPath(null, "Todo")).toBe("Todo");
  });
});

describe("parseSearchTerms", () => {
  it("splits on whitespace, keeps quoted phrases, lowercases, dedupes", () => {
    expect(parseSearchTerms('CS101 "lab report" todo todo')).toEqual([
      "cs101",
      "lab report",
      "todo",
    ]);
    expect(parseSearchTerms("   ")).toEqual([]);
  });
});

describe("foldSearchText", () => {
  it("drops case and accents, folds Turkish i forms, and maps _ to -", () => {
    expect(foldSearchText("Sözleşme ÇĞÜ")).toBe("sozlesme cgu");
    expect(foldSearchText("İstanbul ılık")).toBe("istanbul ilik");
    expect(foldSearchText("Café mcp_test")).toBe("cafe mcp-test");
  });
});

describe("parseSearchQuery", () => {
  it("keeps phrases, trims wrapping punctuation, keeps meaningful punctuation", () => {
    expect(
      parseSearchQuery('Draft the NDA, "lab report" (partner). .kb C# ems-place.com'),
    ).toEqual({
      terms: [
        { text: "draft", phrase: false },
        { text: "nda", phrase: false },
        { text: "lab report", phrase: true },
        { text: "partner", phrase: false },
        { text: ".kb", phrase: false },
        { text: "c#", phrase: false },
        { text: "ems-place.com", phrase: false },
      ],
      ignoredTerms: ["the"],
    });
  });

  it("ignores punctuation-only words and dedupes folded terms", () => {
    expect(parseSearchQuery("NDA nda — ... Nda")).toEqual({
      terms: [{ text: "nda", phrase: false }],
      ignoredTerms: ["—", "..."],
    });
  });

  it("keeps stop words when nothing else is left", () => {
    expect(parseSearchQuery("the and").terms.map((term) => term.text)).toEqual([
      "the",
      "and",
    ]);
    expect(parseSearchQuery("   ")).toEqual({ terms: [], ignoredTerms: [] });
  });

  it("drops Turkish stop words after folding", () => {
    expect(parseSearchQuery("sözleşme için").terms.map((term) => term.text)).toEqual([
      "sözleşme",
    ]);
  });
});

function doc(
  title: string,
  markdown: string,
  folderPath: string | null = null,
): { title: string; folderPath: string | null; markdown: string } {
  return { title, folderPath, markdown };
}

describe("scoreDocument matching", () => {
  const matches = (markdown: string, query: string) =>
    scoreDocument(doc("Note", markdown), query) !== null;

  it("does not match a term inside a word (pilot: nda in Calendar)", () => {
    expect(matches("Calendar sync notes", "NDA")).toBe(false);
    expect(matches("Signed the NDA today", "NDA")).toBe(true);
    expect(matches("The NDA's scope", "nda")).toBe(true);
  });

  it("matches a term as a word prefix", () => {
    expect(matches("Deployment checklist", "deploy")).toBe(true);
    expect(matches("redeploy it", "deploy")).toBe(false);
  });

  it("requires a whole word for terms under three letters", () => {
    expect(matches("aim high", "ai")).toBe(false);
    expect(matches("AI policy", "ai")).toBe(true);
    expect(matches("a 3D model", "3d")).toBe(true);
  });

  it("matches phrases as exact word sequences", () => {
    expect(matches("Write the lab\n  report by Friday", '"lab report"')).toBe(true);
    expect(matches("lab reports", '"lab report"')).toBe(false);
    expect(matches("report on the lab", '"lab report"')).toBe(false);
  });

  it("handles terms with punctuation", () => {
    expect(matches("Live at vault.ems-place.com now", "ems-place.com")).toBe(true);
    expect(matches("ems place com", "ems-place.com")).toBe(false);
    expect(matches("Notes live in the .kb folder", ".kb")).toBe(true);
    expect(matches("written in C# and Go", "C#")).toBe(true);
    expect(matches("written in C and Go", "C#")).toBe(false);
    expect(matches("Course 3MI3 notes", "3mi3")).toBe(true);
    expect(matches("Course 23MI3 notes", "3mi3")).toBe(false);
  });

  it("ignores accents and Turkish case in both directions", () => {
    expect(matches("Gizlilik Sözleşmesi imzalandı", "sozlesme")).toBe(true);
    expect(matches("Gizlilik sozlesmesi", "Sözleşme")).toBe(true);
    expect(matches("İSTANBUL ofisi", "istanbul")).toBe(true);
    expect(matches("Résumé draft", "resume")).toBe(true);
  });

  it("treats - and _ alike, and both as word separators", () => {
    expect(matches("tags: mcp_test", "mcp-test")).toBe(true);
    expect(matches("run pre_deploy", "deploy")).toBe(true);
  });
});

describe("scoreDocument scoring", () => {
  const cs101 = doc("Todo", "# Todo\n\n- [ ] read chapter 3\n- [ ] lab report", "Courses/CS101");
  const ma201 = doc("Todo", "# Todo\n\n- [ ] problem set", "Courses/MA201");

  it("matches a term through the folder path, telling same-named docs apart", () => {
    const both = scoreDocument(cs101, "cs101 todo")!;
    const partial = scoreDocument(ma201, "cs101 todo")!;
    expect(both.complete).toBe(true);
    expect(partial.complete).toBe(false);
    expect(partial.missedTerms).toEqual(["cs101"]);
    expect(both.score).toBeGreaterThan(partial.score);
  });

  it("returns null only when no term matches", () => {
    expect(scoreDocument(cs101, "calculus")).toBeNull();
    expect(scoreDocument(cs101, "todo calculus")).toMatchObject({
      complete: false,
      matchedTerms: ["todo"],
      missedTerms: ["calculus"],
    });
  });

  it("weights fields: title > aliases = summary > tags > folder > headings > body", () => {
    const score = (document: Parameters<typeof scoreDocument>[0]) =>
      scoreDocument(document, "nda")!.score;
    const title = score(doc("NDA terms", "text"));
    const aliases = score(doc("Contract", "---\naliases: [NDA]\n---\ntext"));
    const summary = score(doc("Contract", '---\nsummary: "The NDA"\n---\ntext'));
    const tags = score({ ...doc("Contract", "text"), tags: ["nda"] });
    const folder = score(doc("Contract", "text", "Legal/NDA"));
    const heading = score(doc("Contract", "# NDA\ntext"));
    const body = score(doc("Contract", "see the NDA"));

    expect(title).toBeGreaterThan(aliases);
    expect(aliases).toBe(summary);
    expect(summary).toBeGreaterThan(tags);
    expect(tags).toBeGreaterThan(folder);
    expect(folder).toBeGreaterThan(heading);
    expect(heading).toBeGreaterThan(body);
  });

  it("reads tags from frontmatter when none are passed", () => {
    const match = scoreDocument(doc("Contract", "---\ntags: legal_nda\n---\ntext"), "nda")!;
    expect(match.termMatches).toEqual([{ term: "nda", fields: ["tags"] }]);
  });

  it("ranks an exact word above a prefix match", () => {
    expect(scoreDocument(doc("Deploy", "x"), "deploy")!.score).toBeGreaterThan(
      scoreDocument(doc("Deployment", "x"), "deploy")!.score,
    );
  });

  it("reports 1-based hit lines", () => {
    expect(scoreDocument(cs101, "lab")!.hits).toEqual([
      { line: 4, text: "- [ ] lab report" },
    ]);
  });

  it("prefers hit lines that show each matched term", () => {
    const markdown = "alpha one\nalpha two\nalpha three\nbeta here";
    expect(scoreDocument(doc("t", markdown), "alpha beta", { maxHits: 2 })!.hits).toEqual([
      { line: 1, text: "alpha one" },
      { line: 4, text: "beta here" },
    ]);
  });

  it("clips a long hit line around the term", () => {
    const long = `${"x ".repeat(200)}needle${" y".repeat(200)}`;
    const [hit] = scoreDocument(doc("t", long), "needle")!.hits;
    expect(hit!.text).toContain("needle");
    expect(hit!.text.length).toBeLessThanOrEqual(202);
  });
});

describe("rankDocuments", () => {
  it("returns partial matches below full ones (pilot: NDA partner)", () => {
    const nda = doc("NDA with Acme", "Mutual NDA, signed 2026-11-02.", ".kb/Legal");
    const partner = doc("Acme", "Acme is our partner for the pilot.", ".kb/Companies");
    const calendar = doc("Calendar", "Calendar sync", ".kb");
    const ranked = rankDocuments([calendar, partner, nda], "NDA partner");

    expect(ranked.map((entry) => entry.document.title)).toEqual(["NDA with Acme", "Acme"]);
    expect(ranked[0]).toMatchObject({
      complete: false,
      matchedTerms: ["nda"],
      missedTerms: ["partner"],
    });
    expect(ranked[1]).toMatchObject({ matchedTerms: ["partner"], missedTerms: ["nda"] });
  });

  it("puts documents matching every term first, even with a lower score", () => {
    const full = doc("Notes", "deploy the runner");
    const strongPartial = doc("Runner", "# Runner\nrunner runner runner");
    const ranked = rankDocuments([strongPartial, full], "deploy runner");

    expect(ranked.map((entry) => entry.document)).toEqual([full, strongPartial]);
    expect(ranked[0]!.complete).toBe(true);
    expect(ranked[1]!.score).toBeGreaterThan(ranked[0]!.score);
  });

  it("weights rare terms above common ones among partial matches", () => {
    const common = [1, 2, 3].map((n) => doc(`Meeting ${n}`, "project sync"));
    const rare = doc("Notes", "the escrow clause");
    const ranked = rankDocuments([...common, rare], "project escrow");

    expect(ranked[0]!.document).toBe(rare);
  });

  it("keeps input order for ties and returns everything for an empty query", () => {
    const a = doc("A", "alpha");
    const b = doc("B", "alpha");
    expect(rankDocuments([a, b], "alpha").map((entry) => entry.document)).toEqual([a, b]);
    expect(rankDocuments([a, b], "").map((entry) => entry.document)).toEqual([a, b]);
  });

  it("accepts pre-parsed terms and passes the caller's document type through", () => {
    const typed = { ...doc("NDA", "x"), id: "doc-1" };
    const [first] = rankDocuments([typed], parseSearchQuery("nda").terms);
    expect(first!.document.id).toBe("doc-1");
  });
});

describe("outlineWithLines", () => {
  it("returns headings with 1-based lines, skipping fenced code", () => {
    const markdown = "# One\ntext\n```\n# not a heading\n```\n## Two";
    expect(outlineWithLines(markdown)).toEqual([
      { level: 1, text: "One", slug: "one", line: 1 },
      { level: 2, text: "Two", slug: "two", line: 6 },
    ]);
  });
});

describe("documentPreview and countLines", () => {
  it("skips frontmatter in the preview", () => {
    expect(documentPreview("---\ntags: [a]\n---\nHello   world")).toBe("Hello world");
  });

  it("counts lines the way line ranges do", () => {
    expect(countLines("a\r\nb\nc")).toBe(3);
  });
});
