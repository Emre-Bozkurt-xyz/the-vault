import { describe, expect, it } from "vitest";

import {
  buildDocumentLinks,
  type LinkableDocument,
  pathLinkWarnings,
} from "@/lib/mcp/document-links";

const ids = {
  a: "11111111-1111-4111-8111-111111111111",
  b: "22222222-2222-4222-8222-222222222222",
  c: "33333333-3333-4333-8333-333333333333",
  d: "44444444-4444-4444-8444-444444444444",
  hidden: "99999999-9999-4999-8999-999999999999",
};

function doc(
  id: string,
  title: string,
  markdown = "",
  updatedAt = 0,
): LinkableDocument {
  return { id, title, path: `.kb/${title}`, markdown, updatedAt: new Date(updatedAt) };
}

describe("buildDocumentLinks", () => {
  it("resolves doc ids, bare ids and titles in order of first appearance", () => {
    const current = doc(
      ids.a,
      "Current",
      `[[Gamma]] then [[doc:${ids.b}|Beta]] and [[${ids.c}]] and [[doc:${ids.b}]]`,
    );
    const links = buildDocumentLinks(current, [
      current,
      doc(ids.b, "Beta", "---\nsummary: Beta sum\n---\nbody"),
      doc(ids.c, "Gamma"),
    ]);

    expect(links.outbound.map((l) => l.id)).toEqual([ids.c, ids.b]);
    expect(links.outbound[1]).toEqual({
      id: ids.b,
      path: ".kb/Beta",
      summary: "Beta sum",
      embed: false,
    });
    expect(links.outbound[0].summary).toBeNull();
    expect(links.total).toEqual({ outbound: 2, backlinks: 0, unresolved: 0 });
  });

  it("matches titles case-insensitively and by alias", () => {
    const current = doc(ids.a, "Current", "[[beta   NOTE]] [[Bee]]");
    const links = buildDocumentLinks(current, [
      doc(ids.b, "Beta Note"),
      doc(ids.c, "Other", "---\naliases: [Bee]\n---\n"),
    ]);

    expect(links.outbound.map((l) => l.id)).toEqual([ids.b, ids.c]);
  });

  it("ignores heading fragments and labels when resolving", () => {
    const current = doc(ids.a, "Current", "[[Beta#Intro]] [[Beta|shown]] [[Beta]]");
    const links = buildDocumentLinks(current, [doc(ids.b, "Beta")]);

    expect(links.outbound).toHaveLength(1);
    expect(links.unresolved).toEqual([]);
  });

  it("flags embeds, and only embed-only documents", () => {
    const current = doc(
      ids.a,
      "Current",
      "![[Beta]]\n![[Gamma]] and [[Gamma]]",
    );
    const links = buildDocumentLinks(current, [
      doc(ids.b, "Beta"),
      doc(ids.c, "Gamma"),
    ]);

    expect(links.outbound.map((l) => [l.id, l.embed])).toEqual([
      [ids.b, true],
      [ids.c, false],
    ]);
  });

  it("reports ambiguous titles and dead links as unresolved, deduplicated", () => {
    const current = doc(
      ids.a,
      "Current",
      "[[Twin]] [[twin]] [[Nowhere#Part]] [[Nowhere]]",
    );
    const links = buildDocumentLinks(current, [
      doc(ids.b, "Twin"),
      doc(ids.c, "Other", "---\naliases: [Twin]\n---\n"),
    ]);

    expect(links.outbound).toEqual([]);
    expect(links.unresolved).toEqual(["Twin", "Nowhere"]);
  });

  it("never reveals an unreadable document", () => {
    const current = doc(ids.a, "Current", `[[doc:${ids.hidden}|Secret]]`);
    const links = buildDocumentLinks(current, [doc(ids.b, "Beta")]);

    expect(links.outbound).toEqual([]);
    expect(links.unresolved).toEqual([`doc:${ids.hidden}`]);
    expect(JSON.stringify(links)).not.toContain("Secret path");
  });

  it("skips asset, external, guide and public targets, and code", () => {
    const current = doc(
      ids.a,
      "Current",
      [
        "![[asset:abc]] [[https://example.com]] [[guide:intro]] [[public:x]]",
        "`[[Inline]]`",
        "```",
        "[[Fenced]]",
        "```",
      ].join("\n"),
    );
    const links = buildDocumentLinks(current, []);

    expect(links.unresolved).toEqual([]);
    expect(links.total.unresolved).toBe(0);
  });

  it("does not list the document itself", () => {
    const current = doc(
      ids.a,
      "Current",
      `[[Current]] [[doc:${ids.a}]] [[Beta]]`,
      5,
    );
    const links = buildDocumentLinks(current, [
      current,
      doc(ids.b, "Beta", "[[Current]]"),
    ]);

    expect(links.outbound.map((l) => l.id)).toEqual([ids.b]);
    expect(links.backlinks.map((l) => l.id)).toEqual([ids.b]);
    expect(links.unresolved).toEqual([]);
  });

  it("finds backlinks from several documents, newest first, once each", () => {
    const current = doc(ids.a, "Current", "", 1);
    const links = buildDocumentLinks(current, [
      current,
      doc(ids.b, "Old", `[[doc:${ids.a}]] [[Current]]`, 10),
      doc(ids.c, "New", "![[Current#Part]]", 30),
      doc(ids.d, "Alias", "[[Cur]]", 20),
      doc(ids.hidden, "Unrelated", "[[Beta]]", 40),
    ]);
    // Alias is declared on the current document.
    const withAlias = buildDocumentLinks(
      { ...current, markdown: "---\naliases: [Cur]\n---\n" },
      [
        current,
        doc(ids.b, "Old", `[[doc:${ids.a}]] [[Current]]`, 10),
        doc(ids.c, "New", "![[Current#Part]]", 30),
        doc(ids.d, "Alias", "[[Cur]]", 20),
      ],
    );

    expect(links.backlinks.map((l) => l.id)).toEqual([ids.c, ids.b]);
    expect(withAlias.backlinks.map((l) => l.id)).toEqual([ids.c, ids.d, ids.b]);
  });

  it("does not count a backlink through an ambiguous title", () => {
    const current = doc(ids.a, "Same", "");
    const links = buildDocumentLinks(current, [
      current,
      doc(ids.b, "Same"),
      doc(ids.c, "Linker", "[[Same]]"),
    ]);

    expect(links.backlinks).toEqual([]);
  });

  it("caps each list and keeps the true totals", () => {
    const targets = Array.from({ length: 5 }, (_, i) =>
      doc(`aaaaaaaa-aaaa-4aaa-8aaa-00000000000${i}`, `T${i}`),
    );
    const sources = Array.from({ length: 5 }, (_, i) =>
      doc(`bbbbbbbb-bbbb-4bbb-8bbb-00000000000${i}`, `S${i}`, "[[Cur]]", i),
    );
    const current = doc(
      ids.a,
      "Cur",
      [...targets.map((t) => `[[${t.title}]]`), "[[x1]] [[x2]] [[x3]]"].join(" "),
    );
    const links = buildDocumentLinks(current, [current, ...targets, ...sources], {
      limit: 2,
    });

    expect(links.outbound).toHaveLength(2);
    expect(links.backlinks).toHaveLength(2);
    expect(links.unresolved).toHaveLength(2);
    expect(links.total).toEqual({ outbound: 5, backlinks: 5, unresolved: 3 });
    expect(links.backlinks[0].path).toBe(".kb/S4");
  });
});

describe("pathLinkWarnings", () => {
  const documents = [{ id: "2f164ba1-06f7-4934-9364-541400d19479", path: "Gallery/Budget" }];

  it("says how to write a link that names a path", () => {
    expect(pathLinkWarnings("See [[gallery/Budget|the budget]].", "", documents)).toEqual([
      expect.stringContaining("Write [[doc:2f164ba1-06f7-4934-9364-541400d19479|Budget]]"),
    ]);
  });

  it("keeps quiet about links that work, were there before, or name nothing", () => {
    const text = "[[Budget]] [[doc:2f164ba1-06f7-4934-9364-541400d19479|x]] [[Either/or]] `[[Gallery/Budget]]` ![[asset:1|a/b.png]]";
    expect(pathLinkWarnings(text, "", documents)).toEqual([]);
    expect(pathLinkWarnings("[[Gallery/Budget]] more", "[[Gallery/Budget]]", documents)).toEqual([]);
  });
});
