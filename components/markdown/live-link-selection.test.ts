import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { liveRevealField, revealLiveSource } from "@/components/markdown/live-blocks";
import { createLiveLinkSelectionExtension } from "@/components/markdown/live-link-selection";
import {
  findInlineObjects,
  selectedPiecesAroundInlineObjects,
  selectionAroundInlineObjects,
} from "@/components/markdown/live-objects";

// "Source: [insta](https://x.test/p)": link 8..33, label 9..14.
const link = "[insta](https://x.test/p)";
const line = `Source: ${link}`;
const from = 8;
const labelFrom = 9;
const labelTo = 14;
const to = from + link.length;

describe("what a selection around a rendered link holds", () => {
  const objects = findInlineObjects(`${line} after`);

  it("leaves the link out when it starts at the link's right edge", () => {
    expect(selectionAroundInlineObjects(objects, labelTo, to + 3)).toEqual({ from: to, to: to + 3 });
    expect(selectionAroundInlineObjects(objects, to, to + 3)).toEqual({ from: to, to: to + 3 });
    // Nothing but hidden syntax: nothing is selected.
    expect(selectionAroundInlineObjects(objects, labelTo, to)).toEqual({ from: to, to });
  });

  it("leaves the link out when it ends at the link's left edge", () => {
    expect(selectionAroundInlineObjects(objects, 2, labelFrom)).toEqual({ from: 2, to: from });
    expect(selectionAroundInlineObjects(objects, from, labelFrom)).toEqual({ from, to: from });
  });

  it("takes the whole link when the whole label is selected", () => {
    expect(selectionAroundInlineObjects(objects, labelFrom, labelTo)).toEqual({ from, to });
    expect(selectionAroundInlineObjects(objects, 2, labelTo)).toEqual({ from: 2, to });
    expect(selectionAroundInlineObjects(objects, from, to + 2)).toEqual({ from, to: to + 2 });
  });

  it("keeps a selection of part of the label as it is", () => {
    expect(selectionAroundInlineObjects(objects, labelFrom + 1, labelTo)).toEqual({ from: labelFrom + 1, to: labelTo });
    expect(selectionAroundInlineObjects(objects, 2, labelFrom + 2)).toEqual({ from: 2, to: labelFrom + 2 });
  });

  it("holds none of the hidden syntax of a partly selected link", () => {
    // From "sta" to past the link: the label's tail and the text after.
    expect(selectedPiecesAroundInlineObjects(objects, labelFrom + 2, to + 3)).toEqual({
      pieces: [
        { from: labelFrom + 2, to: labelTo },
        { from: to, to: to + 3 },
      ],
      caret: labelFrom + 2,
    });
    // From before the link into its label: text typed over it stays outside.
    expect(selectedPiecesAroundInlineObjects(objects, from, labelFrom + 2)).toEqual({
      pieces: [{ from: labelFrom, to: labelFrom + 2 }],
      caret: from,
    });
    expect(selectedPiecesAroundInlineObjects(objects, 2, to)).toEqual({ pieces: [{ from: 2, to }], caret: 2 });
  });

  it("treats an image as one unit, and handles two links at once", () => {
    const image = findInlineObjects("a ![[https://x.test/a.png]] b");
    expect(selectionAroundInlineObjects(image, 0, 6)).toEqual({ from: 0, to: 27 });

    // "[ab](u)[cd](v)": 0..7 (label 1..3) and 7..14 (label 8..10).
    const pair = findInlineObjects("[ab](u)[cd](v)");
    expect(selectionAroundInlineObjects(pair, 3, 8)).toEqual({ from: 7, to: 7 });
    expect(selectedPiecesAroundInlineObjects(pair, 2, 9)).toEqual({
      pieces: [
        { from: 2, to: 3 },
        { from: 8, to: 9 },
      ],
      caret: 2,
    });
  });
});

describe("editing over a selection around a rendered link", () => {
  const doc = `${line}\n\n## Ingredients`;
  const editor = (selection: EditorSelection | ReturnType<typeof EditorSelection.range>) =>
    EditorState.create({
      doc,
      selection: "ranges" in selection ? selection : EditorSelection.create([selection]),
      extensions: [liveRevealField, createLiveLinkSelectionExtension()],
    });
  const after = (state: EditorState, spec: TransactionSpec) => {
    const next = state.update(spec).state;
    return { doc: next.doc.toString(), head: next.selection.main.head, selection: next.selection.main };
  };
  const remove = (state: EditorState): TransactionSpec => ({
    changes: { from: state.selection.main.from, to: state.selection.main.to },
    selection: EditorSelection.cursor(state.selection.main.from),
    userEvent: "delete.selection",
  });
  const type = (state: EditorState, text: string): TransactionSpec => ({
    ...state.replaceSelection(text),
    userEvent: "input.type",
  });

  it("deleting from the end of a link to the next line keeps the link", () => {
    // The selection as a drag from the link's right edge leaves it: on the inside position.
    const state = editor(EditorSelection.range(labelTo, to + 1));
    expect(after(state, remove(state))).toMatchObject({ doc: `${line}\n## Ingredients`, head: to });
  });

  it("deleting part of the label shortens it, wherever the selection ends", () => {
    const state = editor(EditorSelection.range(labelFrom + 3, to + 1));
    expect(after(state, remove(state))).toMatchObject({
      doc: "Source: [ins](https://x.test/p)\n## Ingredients",
      head: labelFrom + 3,
    });
  });

  it("deleting the whole label (a selection, not Backspace) removes the link", () => {
    const state = editor(EditorSelection.range(labelFrom, labelTo));
    expect(after(state, remove(state))).toMatchObject({ doc: "Source: \n\n## Ingredients", head: from });
  });

  it("typing over a selection follows the same rule", () => {
    const beside = editor(EditorSelection.range(labelTo, to + 1));
    expect(after(beside, type(beside, "!"))).toMatchObject({ doc: `${line}!\n## Ingredients`, head: to + 1 });

    const inside = editor(EditorSelection.range(labelFrom + 3, labelTo));
    expect(after(inside, type(inside, "p"))).toMatchObject({ doc: "Source: [insp](https://x.test/p)\n\n## Ingredients" });

    const before = editor(EditorSelection.range(from, labelFrom + 2));
    expect(after(before, type(before, "x "))).toMatchObject({
      doc: "Source: x [sta](https://x.test/p)\n\n## Ingredients",
      head: from + 2,
    });
  });

  it("typing over exactly the link renames it, keeping its address", () => {
    for (const [anchor, head] of [
      [labelFrom, labelTo],
      [from, to],
      [to, from],
    ]) {
      const state = editor(EditorSelection.range(anchor, head));
      expect(after(state, type(state, "p"))).toMatchObject({
        doc: "Source: [p](https://x.test/p)\n\n## Ingredients",
        head: labelFrom + 1,
      });
    }

    // A pasted label too; a wiki link without an alias gains one.
    const wiki = EditorState.create({
      doc: "see [[Target]] now",
      selection: EditorSelection.range(4, 14),
      extensions: [liveRevealField, createLiveLinkSelectionExtension()],
    });
    expect(after(wiki, { ...wiki.replaceSelection("Other"), userEvent: "input.paste" })).toMatchObject({
      doc: "see [[Target|Other]] now",
      head: 18,
    });

    // Past the link, it is replaced like any text.
    const wider = editor(EditorSelection.range(2, labelTo));
    expect(after(wider, type(wider, "p")).doc).toBe("Sop\n\n## Ingredients");
  });

  it("leaves a link alone once its source is showing", () => {
    let state = editor(EditorSelection.range(labelTo, to));
    state = state.update({ effects: revealLiveSource.of(labelTo + 2), selection: EditorSelection.range(labelTo, to) }).state;
    expect(after(state, remove(state)).doc).toBe("Source: [insta\n\n## Ingredients");
  });

  it("leaves edits that name exact source ranges alone", () => {
    const state = editor(EditorSelection.cursor(0));
    // A completion, a replace, a toolbar action or a collaborator: not a selection's edit.
    for (const userEvent of ["input.complete", "input.replace", undefined]) {
      const next = state.update({ changes: { from: labelTo + 2, to: to - 1, insert: "https://y.test" }, userEvent }).state;
      expect(next.doc.line(1).text).toBe("Source: [insta](https://y.test)");
    }
  });

  it("settles a selection the author makes on the spans the rule gives", () => {
    const state = editor(EditorSelection.cursor(0));
    const select = (anchor: number, head: number) => {
      const { selection } = after(state, { selection: EditorSelection.range(anchor, head), userEvent: "select.pointer" });
      return [selection.anchor, selection.head];
    };

    expect(select(labelTo, to + 1)).toEqual([to, to + 1]);
    expect(select(to + 1, labelTo)).toEqual([to + 1, to]);
    expect(select(2, labelTo)).toEqual([2, to]);
    expect(select(labelFrom + 1, labelTo)).toEqual([labelFrom + 1, labelTo]);
    // A selection set by code is left as it is; the edit rule still covers it.
    expect(after(state, { selection: EditorSelection.range(labelTo, to + 1) }).selection.from).toBe(labelTo);
  });

  it("copies what a selection shows", () => {
    const copied = (anchor: number, head: number) => {
      const state = editor(EditorSelection.range(anchor, head));
      const [filter] = state.facet(EditorView.clipboardOutputFilter);
      return filter(state.sliceDoc(anchor, head), state);
    };

    expect(copied(labelFrom + 2, to + 1)).toBe("sta\n");
    expect(copied(labelFrom, labelTo)).toBe(link);
    expect(copied(0, labelFrom + 2)).toBe("Source: in");

    // A whole line copied from an empty selection is passed through.
    const state = editor(EditorSelection.cursor(3));
    expect(state.facet(EditorView.clipboardOutputFilter)[0](`${line}\n`, state)).toBe(`${line}\n`);
  });
});
