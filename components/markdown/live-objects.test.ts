import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import {
  caretPlacedField,
  deleteBlockTransaction,
  getMarkdownLiveBlocks,
  isBlockActive,
  isLiveSourceRevealed,
  liveRevealField,
  paragraphBesideBlock,
  revealLiveSource,
  selectedLiveBlock,
  settleLiveObjects,
} from "@/components/markdown/live-blocks";
import {
  deletionAroundInlineObjects,
  labelRenameForSelection,
  emptyLinkAround,
  findInlineObjectAt,
  findInlineObjects,
  formatExternalImageSource,
  outsideEdgeOffset,
  stepAroundInlineObjects,
  wordDeletionAroundInlineObjects,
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

describe("a block at the very start of a document", () => {
  const image = "![[https://x.test/a.png]]";
  const doc = `${image}
After`;
  const start = () =>
    EditorState.create({ doc, selection: EditorSelection.cursor(0), extensions: [liveRevealField, caretPlacedField] });

  it("is not selected by the editor's untouched caret, only once the caret is put there", () => {
    const state = start();
    expect(selectedLiveBlock(state)).toBeNull();
    const placed = apply(state, { selection: EditorSelection.cursor(0) });
    expect(selectedLiveBlock(placed)?.from).toBe(0);
  });

  it("stays rendered when its own UI writes it, though typing into it reveals it", () => {
    const edit = (userEvent: string) =>
      apply(start(), { changes: { from: 5, insert: "x" }, userEvent });
    const written = edit("input.extension");
    expect(isLiveSourceRevealed(written, 0, written.doc.line(1).to)).toBe(false);
    const typed = edit("input.type");
    expect(isLiveSourceRevealed(typed, 0, typed.doc.line(1).to)).toBe(true);
  });
});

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

  it("keeps a link rendered while its label is edited, and renders one the moment it is complete", () => {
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
    // Typing its closing `)` finishes it: rendered, caret just past it.
    expect(isLiveSourceRevealed(typing, 3, typing.doc.length)).toBe(false);

    // Written inside a link (its address), the source shows until the
    // author types past the closing `)`.
    const open = "go [here](https://x.test)";
    let editing = editor(open, open.length - 1);
    editing = apply(editing, {
      changes: { from: open.length - 1, insert: "/a" },
      selection: EditorSelection.cursor(open.length + 1),
      userEvent: "input.type",
    });
    expect(isLiveSourceRevealed(editing, 3, editing.doc.length)).toBe(true);
    editing = apply(editing, {
      selection: EditorSelection.cursor(editing.doc.length),
      userEvent: "input.type",
    });
    expect(isLiveSourceRevealed(editing, 3, editing.doc.length)).toBe(false);
  });

  it("an edit marked as settling links shows them rendered", () => {
    // `[[` with its `]]` closed for it, then a title typed: source shows.
    let state = editor("see [[]] now", 6);
    state = apply(state, {
      changes: { from: 6, insert: "Tar" },
      selection: EditorSelection.cursor(9),
      userEvent: "input.type",
    });
    expect(isLiveSourceRevealed(state, 4, 11)).toBe(true);
    // The accepted completion.
    state = apply(state, {
      changes: { from: 6, to: 9, insert: "doc:1|Target" },
      selection: EditorSelection.cursor(20),
      annotations: settleLiveObjects.of(true),
    });
    expect(state.doc.toString()).toBe("see [[doc:1|Target]] now");
    expect(isLiveSourceRevealed(state, 4, 20)).toBe(false);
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
    // The last character goes, and the link stays, empty, to be retyped.
    expect(deletionAroundInlineObjects(findInlineObjects("[x](u)"), 6, true)).toEqual({ kind: "delete", from: 1, to: 2 });
    expect(deletionAroundInlineObjects(findInlineObjects("[[t|x]]"), 7, true)).toEqual({ kind: "delete", from: 4, to: 5 });
    // A wiki link's target is no label to retype: its last character takes the link.
    expect(deletionAroundInlineObjects(findInlineObjects("[[x]]"), 5, true)).toEqual({ kind: "delete", from: 0, to: 5 });
  });

  it("a link with an empty label is a slot: one stop, deleted whole", () => {
    const empty = findInlineObjects("go [](u) now"); // 3..8, slot at 4
    expect(empty).toEqual([{ kind: "link", from: 3, to: 8, labelFrom: 4, labelTo: 4 }]);
    expect(findInlineObjects("go [[t|]] now")).toEqual([
      { kind: "wikiLink", from: 3, to: 9, labelFrom: 7, labelTo: 7, aliased: true },
    ]);
    expect(findInlineObjects("![](u)")).toEqual([]);

    expect(stepAroundInlineObjects(empty, 3, true)).toBe(4);
    expect(stepAroundInlineObjects(empty, 4, true)).toBe(8);
    expect(stepAroundInlineObjects(empty, 8, false)).toBe(4);
    expect(stepAroundInlineObjects(empty, 4, false)).toBe(3);
    // A click in the slot stays there.
    expect(outsideEdgeOffset(empty, 4)).toBeNull();

    for (const backward of [true, false]) {
      expect(deletionAroundInlineObjects(empty, 4, backward)).toEqual({ kind: "delete", from: 3, to: 8 });
      expect(wordDeletionAroundInlineObjects(empty, "go [](u) now", 4, backward)).toEqual({ from: 3, to: 8 });
    }
    expect(deletionAroundInlineObjects(empty, 8, true)).toEqual({ kind: "delete", from: 3, to: 8 });
    expect(deletionAroundInlineObjects(empty, 3, false)).toEqual({ kind: "delete", from: 3, to: 8 });
  });

  it("a wiki alias's position is found after the bar, even when it repeats the target", () => {
    expect(findInlineObjects("[[note|note]]")).toEqual([
      { kind: "wikiLink", from: 0, to: 13, labelFrom: 7, labelTo: 11, aliased: true },
    ]);
    expect(findInlineObjects("[[ spaced ]]")).toEqual([{ kind: "wikiLink", from: 0, to: 12, labelFrom: 3, labelTo: 9 }]);
  });

  it("Ctrl+Backspace after a link removes the label's last word, Ctrl+Delete before it the first", () => {
    // "the docs" is 5..13.
    expect(wordDeletionAroundInlineObjects(objects, text, 35, true)).toEqual({ from: 9, to: 13 });
    expect(wordDeletionAroundInlineObjects(objects, text, 4, false)).toEqual({ from: 5, to: 8 });
    // Inside the label, or away from the link: the ordinary word deletion.
    expect(wordDeletionAroundInlineObjects(objects, text, 8, true)).toBeNull();
    expect(wordDeletionAroundInlineObjects(objects, text, 38, true)).toBeNull();
    expect(wordDeletionAroundInlineObjects(objects, text, 35, false)).toBeNull();
  });

  it("a word deletion that empties the label keeps the link, empty", () => {
    const one = "go [here](u) now"; // 3..12, label 4..8
    expect(wordDeletionAroundInlineObjects(findInlineObjects(one), one, 12, true)).toEqual({ from: 4, to: 8 });
    expect(wordDeletionAroundInlineObjects(findInlineObjects(one), one, 3, false)).toEqual({ from: 4, to: 8 });
    // A wiki link's target goes with its link.
    const wiki = "go [[here]] now"; // 3..11
    expect(wordDeletionAroundInlineObjects(findInlineObjects(wiki), wiki, 11, true)).toEqual({ from: 3, to: 11 });
  });

  it("typing over exactly one link renames it", () => {
    const line = "go [here](u) [[Target]] [[doc:1|Title]] now";
    const objects = findInlineObjects(line); // 3..12 (4..8), 13..23 (15..21), 24..39 (32..37)
    expect(labelRenameForSelection(objects, 3, 12, "there")).toEqual({ from: 4, to: 8, insert: "there" });
    expect(labelRenameForSelection(objects, 4, 8, "there")).toEqual({ from: 4, to: 8, insert: "there" });
    // A wiki link without an alias gains one, so its target stays.
    expect(labelRenameForSelection(objects, 13, 23, "X")).toEqual({ from: 21, to: 21, insert: "|X" });
    expect(labelRenameForSelection(objects, 24, 39, "Y")).toEqual({ from: 32, to: 37, insert: "Y" });
    // More than the link, a line break or a bracket: not a rename.
    expect(labelRenameForSelection(objects, 2, 12, "x")).toBeNull();
    expect(labelRenameForSelection(objects, 3, 12, "a\nb")).toBeNull();
    expect(labelRenameForSelection(objects, 3, 12, "a]b")).toBeNull();
    expect(labelRenameForSelection(objects, 24, 39, "a|b")).toBeNull();
    expect(labelRenameForSelection(objects, 3, 12, "")).toBeNull();
  });

  it("a word deletion takes trailing spaces and stops at punctuation, as in plain text", () => {
    const spaced = "[the docs  ](u)"; // label 1..11
    expect(wordDeletionAroundInlineObjects(findInlineObjects(spaced), spaced, 15, true)).toEqual({ from: 5, to: 11 });
    const punctuated = "[see docs!?](u)"; // label 1..11
    expect(wordDeletionAroundInlineObjects(findInlineObjects(punctuated), punctuated, 15, true)).toEqual({ from: 9, to: 11 });
    const wiki = "go [[Target page|two words]] now"; // label 17..26, to 28
    expect(wordDeletionAroundInlineObjects(findInlineObjects(wiki), wiki, 28, true)).toEqual({ from: 21, to: 26 });
  });

  it("finds a link with an empty label around the caret", () => {
    expect(emptyLinkAround("see [](https://x.test) now", 5)).toEqual({ from: 4, to: 22 });
    expect(emptyLinkAround("![](https://x.test/a.png)", 2)).toEqual({ from: 0, to: 25 });
    expect(emptyLinkAround("[]()", 1)).toEqual({ from: 0, to: 4 });
    // A label, a caret elsewhere, a wiki link, plain brackets, inline code.
    expect(emptyLinkAround("[a](u)", 1)).toBeNull();
    expect(emptyLinkAround("see [](u)", 4)).toBeNull();
    expect(emptyLinkAround("[[](u)", 2)).toBeNull();
    expect(emptyLinkAround("[] (u)", 1)).toBeNull();
    expect(emptyLinkAround("`[](u)`", 2)).toBeNull();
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
