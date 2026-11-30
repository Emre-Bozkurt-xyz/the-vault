import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import {
  deleteBlockTransaction,
  getMarkdownLiveBlocks,
  isBlockActive,
  isLiveSourceRevealed,
  liveRevealField,
  paragraphBesideBlock,
  revealLiveSource,
  selectedLiveBlock,
} from "@/components/markdown/live-blocks";
import {
  deletionAroundInlineObjects,
  findInlineObjectAt,
  findInlineObjects,
  formatExternalImageSource,
  outsideEdgeOffset,
  stepAroundInlineObjects,
  isInsideHiddenSyntax,
  parseStandaloneImageLine,
} from "@/components/markdown/live-objects";

const assetId = "0b0e2a3c-1111-4222-8333-944455556666";

describe("findInlineObjectAt", () => {
  it("finds a markdown link and its visible label", () => {
    const text = "see [the docs](https://example.com) here";
    const link = findInlineObjectAt(text, 8);
    expect(link).toMatchObject({ kind: "link", from: 4, to: 35, labelFrom: 5, labelTo: 13 });
    expect(isInsideHiddenSyntax(link!, 20)).toBe(true);
    expect(isInsideHiddenSyntax(link!, 13)).toBe(false);
  });

  it("uses a wiki link's label as its visible text", () => {
    const text = `[[doc:${assetId}|Plans]]`;
    const link = findInlineObjectAt(text, text.length - 3);
    expect(link?.kind).toBe("wikiLink");
    expect(text.slice(link!.labelFrom, link!.labelTo)).toBe("Plans");
  });

  it("ignores links inside inline code", () => {
    expect(findInlineObjectAt("`[a](b)`", 3)).toBeNull();
  });

  it("finds inline external images", () => {
    expect(findInlineObjectAt("a ![[https://x.test/a.png]] b", 5)?.kind).toBe("image");
  });
});

describe("parseStandaloneImageLine", () => {
  it("parses asset embeds with attributes", () => {
    const image = parseStandaloneImageLine(`  ![[asset:${assetId}|Photo]]{width=small}`);
    expect(image?.variant).toBe("asset");
  });

  it("parses external wiki and markdown images", () => {
    expect(parseStandaloneImageLine("![[https://x.test/a.png|Alt]]")).toMatchObject({
      variant: "external",
      syntax: "wiki",
      alt: "Alt",
    });
    expect(parseStandaloneImageLine("![A cat](/api/assets/1/content)")).toMatchObject({
      variant: "external",
      syntax: "markdown",
      src: "/api/assets/1/content",
      alt: "A cat",
    });
  });

  it("rejects document embeds, unsafe URLs and images inside text", () => {
    expect(parseStandaloneImageLine("![[Some note]]")).toBeNull();
    expect(parseStandaloneImageLine("![x](javascript:alert(1))")).toBeNull();
    expect(parseStandaloneImageLine("text ![x](https://x.test/a.png)")).toBeNull();
  });

  it("rewrites alt text and URL in the author's syntax", () => {
    const wiki = parseStandaloneImageLine("![[https://x.test/a.png]]");
    const markdown = parseStandaloneImageLine("![old](https://x.test/a.png)");
    if (wiki?.variant !== "external" || markdown?.variant !== "external") throw new Error("parse");
    expect(formatExternalImageSource(wiki, { alt: "New" })).toBe("![[https://x.test/a.png|New]]");
    expect(formatExternalImageSource(markdown, { src: "https://x.test/b c.png" })).toBe(
      "![old](<https://x.test/b c.png>)",
    );
  });
});

function editor(doc: string, cursor: number) {
  return EditorState.create({
    doc,
    selection: EditorSelection.cursor(cursor),
    extensions: [liveRevealField],
  });
}

function apply(state: EditorState, spec: TransactionSpec) {
  return state.update(spec).state;
}

describe("Live reveal: rendered by default, source on intent", () => {
  const image = "![[https://x.test/a.png]]";
  const doc = `Intro\n${image}\nAfter`;
  const imageFrom = "Intro\n".length;
  const imageTo = imageFrom + image.length;

  it("selects, rather than reveals, a block the caret only arrives at", () => {
    const state = editor(doc, imageTo);
    const [block] = getMarkdownLiveBlocks(state);
    expect(block.kind).toBe("image");
    expect(isBlockActive(state, block)).toBe(false);
    expect(selectedLiveBlock(state)?.from).toBe(imageFrom);
  });

  it("does not reveal a block a selection covers whole", () => {
    const state = EditorState.create({
      doc,
      selection: EditorSelection.range(0, doc.length),
      extensions: [liveRevealField],
    });
    expect(isBlockActive(state, getMarkdownLiveBlocks(state)[0])).toBe(false);
  });

  it("reveals when the caret lands inside the source, until it leaves the block", () => {
    let state = editor(doc, 0);
    state = apply(state, { selection: EditorSelection.cursor(imageFrom + 4) });
    const block = getMarkdownLiveBlocks(state)[0];
    expect(isBlockActive(state, block)).toBe(true);

    // On the edge it stays revealed: the author is working on it.
    state = apply(state, { selection: EditorSelection.cursor(imageTo) });
    expect(isBlockActive(state, getMarkdownLiveBlocks(state)[0])).toBe(true);

    state = apply(state, { selection: EditorSelection.cursor(doc.length) });
    expect(isBlockActive(state, getMarkdownLiveBlocks(state)[0])).toBe(false);
  });

  it("reveals on request", () => {
    let state = editor(doc, imageTo);
    state = apply(state, { effects: revealLiveSource.of(imageFrom) });
    expect(isBlockActive(state, getMarkdownLiveBlocks(state)[0])).toBe(true);
  });

  it("reveals a block the author's typing creates", () => {
    let state = editor("![[https://x.test/a.png]", "![[https://x.test/a.png]".length);
    state = apply(state, {
      changes: { from: state.doc.length, insert: "]" },
      selection: EditorSelection.cursor(state.doc.length + 1),
      userEvent: "input.type",
    });
    expect(isBlockActive(state, getMarkdownLiveBlocks(state)[0])).toBe(true);
  });

  it("leaves a block rendered for edits that are not typing (toolbar, collaborators)", () => {
    let state = editor(doc, imageTo);
    state = apply(state, { changes: { from: imageFrom + 2, insert: "" } });
    state = apply(state, { changes: { from: 0, insert: "Hi " } });
    expect(isBlockActive(state, getMarkdownLiveBlocks(state)[0])).toBe(false);
  });

  it("keeps a link rendered while its label is edited, and reveals one being written", () => {
    const line = "go [here](https://x.test) now";
    let state = editor(line, 6);
    state = apply(state, {
      changes: { from: 6, insert: "r" },
      selection: EditorSelection.cursor(7),
      userEvent: "input.type",
    });
    expect(isLiveSourceRevealed(state, 3, 3 + "[herre](https://x.test)".length)).toBe(false);

    let typing = editor("go [here](https://x.test", "go [here](https://x.test".length);
    typing = apply(typing, {
      changes: { from: typing.doc.length, insert: ")" },
      selection: EditorSelection.cursor(typing.doc.length + 1),
      userEvent: "input.type",
    });
    expect(isLiveSourceRevealed(typing, 3, typing.doc.length)).toBe(true);

    // Typing on past it hides the syntax again.
    typing = apply(typing, {
      changes: { from: typing.doc.length, insert: " " },
      selection: EditorSelection.cursor(typing.doc.length + 1),
      userEvent: "input.type",
    });
    expect(isLiveSourceRevealed(typing, 3, typing.doc.length - 1)).toBe(false);
  });

  it("deletes a block with one of its line breaks", () => {
    const state = editor(doc, imageTo);
    const next = apply(state, deleteBlockTransaction(state, getMarkdownLiveBlocks(state)[0]));
    expect(next.doc.toString()).toBe("Intro\nAfter");
  });
});

describe("caret rules around rendered links", () => {
  // "see [the docs](https://example.com) here": from 4, label 5..13, to 35.
  const text = "see [the docs](https://example.com) here";
  const objects = findInlineObjects(text);

  it("→ never stops inside the hidden syntax", () => {
    expect(stepAroundInlineObjects(objects, 4, true)).toBe(6); // passes "t"
    expect(stepAroundInlineObjects(objects, 8, true)).toBeNull(); // ordinary, inside the label
    expect(stepAroundInlineObjects(objects, 12, true)).toBe(35); // past "s": after the link
    expect(stepAroundInlineObjects(objects, 13, true)).toBe(35);
    expect(stepAroundInlineObjects(objects, 35, true)).toBeNull();
  });

  it("← mirrors it", () => {
    expect(stepAroundInlineObjects(objects, 35, false)).toBe(12); // passes "s"
    expect(stepAroundInlineObjects(objects, 13, false)).toBeNull();
    expect(stepAroundInlineObjects(objects, 6, false)).toBe(4); // passes "t": before the link
    expect(stepAroundInlineObjects(objects, 4, false)).toBeNull();
  });

  it("a one-character label steps over as a unit", () => {
    const one = findInlineObjects("[x](u)");
    expect(stepAroundInlineObjects(one, 0, true)).toBe(6);
    expect(stepAroundInlineObjects(one, 6, false)).toBe(0);
  });

  it("adjacent links: each key belongs to the link it moves into", () => {
    const pair = findInlineObjects("[ab](u)[cd](v)"); // 0..7, 7..14
    expect(stepAroundInlineObjects(pair, 7, true)).toBe(9);
    expect(stepAroundInlineObjects(pair, 7, false)).toBe(2);
  });

  it("wiki links use their visible label", () => {
    const wiki = findInlineObjects("go [[Target page|label]] now"); // 3..24, label 17..22
    expect(stepAroundInlineObjects(wiki, 21, true)).toBe(24);
    expect(stepAroundInlineObjects(wiki, 24, false)).toBe(21);
  });

  it("a caret on a link's edge moves outside it", () => {
    expect(outsideEdgeOffset(objects, 13)).toBe(35);
    expect(outsideEdgeOffset(objects, 5)).toBe(4);
    expect(outsideEdgeOffset(objects, 8)).toBeNull();
    expect(outsideEdgeOffset(objects, 35)).toBeNull();
  });

  it("Backspace after a link removes a label character, not the hidden )", () => {
    expect(deletionAroundInlineObjects(objects, 35, true)).toEqual({ kind: "delete", from: 12, to: 13 });
    expect(deletionAroundInlineObjects(objects, 5, true)).toEqual({ kind: "from", offset: 4 });
    expect(deletionAroundInlineObjects(objects, 8, true)).toBeNull();
    expect(deletionAroundInlineObjects(findInlineObjects("[x](u)"), 6, true)).toEqual({ kind: "delete", from: 0, to: 6 });
  });

  it("Delete before a link removes its first label character", () => {
    expect(deletionAroundInlineObjects(objects, 4, false)).toEqual({ kind: "delete", from: 5, to: 6 });
    expect(deletionAroundInlineObjects(objects, 13, false)).toEqual({ kind: "from", offset: 35 });
    expect(deletionAroundInlineObjects(objects, 35, false)).toBeNull();
  });
});

describe("paragraphBesideBlock", () => {
  const apply = (doc: string, below: boolean, text: string) => {
    const state = EditorState.create({ doc });
    const block = getMarkdownLiveBlocks(state).find((candidate) => candidate.kind === "table")!;
    const spec = paragraphBesideBlock(state, block, below, text);
    const next = state.update(spec).state;
    return { doc: next.doc.toString(), caret: next.selection.main.head };
  };
  const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";

  it("keeps a blank line between the block, the new text and what follows", () => {
    const result = apply(`Intro\n\n${table}\n\n> quote\n`, true, "Z");
    expect(result.doc).toBe(`Intro\n\n${table}\n\nZ\n\n> quote\n`);
    expect(result.doc.slice(result.caret - 1, result.caret)).toBe("Z");
  });

  it("separates text from a paragraph that touched the block", () => {
    expect(apply(`${table}\nAfter`, true, "Z").doc).toBe(`${table}\n\nZ\nAfter`.replace("Z\nAfter", "Z\n\nAfter"));
  });

  it("goes above with a blank line under it, and one over it when needed", () => {
    expect(apply(`Intro\n\n${table}`, false, "Z").doc).toBe(`Intro\n\nZ\n\n${table}`);
    expect(apply(`Intro\n${table}`, false, "Z").doc).toBe(`Intro\n\nZ\n\n${table}`);
  });

  it("Enter's empty paragraph is a line of its own", () => {
    const result = apply(`${table}\n`, true, "");
    expect(result.doc).toBe(`${table}\n\n\n`);
    expect(result.caret).toBe(table.length + 2);
  });
});
