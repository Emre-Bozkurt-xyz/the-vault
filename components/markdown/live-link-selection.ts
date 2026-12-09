import {
  EditorSelection,
  EditorState,
  Transaction,
  type ChangeSpec,
  type Extension,
  type SelectionRange,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { renderedInlineObjectsAt } from "@/components/markdown/live-blocks";
import {
  labelRenameForSelection,
  selectedPiecesAroundInlineObjects,
  selectionAroundInlineObjects,
  type InlineObject,
} from "@/components/markdown/live-objects";

/**
 * Selections around rendered links in Live mode (2026-12-07).
 *
 * A rendered link shows only its label, and each of its visual edges is two
 * document positions. A selection that ended on the inside one held hidden
 * syntax the author could not see: selecting from the end of a link to the
 * next line and pressing Backspace removed `](url)` with the line break and
 * left `[label` behind.
 *
 * The rule, in `live-objects.ts`: a selection takes the text the author sees.
 * A link's hidden syntax goes along exactly when its whole label is selected;
 * with part of the label selected the link stays a link, with a shorter
 * label. Three places apply it, so they cannot disagree:
 *
 * - a selection made by the author settles on the spans the rule gives;
 * - deleting, cutting, typing or pasting over a selection removes only those
 *   pieces, however the selection came about;
 * - copying, cutting or dragging takes the same pieces.
 *
 * A link whose source is showing is plain text and is left alone.
 *
 * Typing or pasting over a selection that is exactly one link renames it
 * instead (2026-12-08, `labelRenameForSelection`): the text becomes its label
 * and the link keeps its address, as in Google Docs or Notion.
 */

/** The rendered objects on the lines holding the two ends, in document positions. */
function renderedObjectsAround(state: EditorState, from: number, to: number): InlineObject[] {
  const lines = [renderedInlineObjectsAt(state, from)];
  if (to > state.doc.lineAt(from).to) lines.push(renderedInlineObjectsAt(state, to));

  return lines.flatMap(({ lineFrom, objects }) =>
    objects.map((object) => ({
      kind: object.kind,
      from: lineFrom + object.from,
      to: lineFrom + object.to,
      labelFrom: lineFrom + object.labelFrom,
      labelTo: lineFrom + object.labelTo,
    })),
  );
}

const selectionSettles = EditorState.transactionFilter.of((transaction) => {
  const selection = transaction.selection;

  if (transaction.docChanged || !selection || !transaction.isUserEvent("select")) {
    return transaction;
  }

  if (selection.ranges.every((range) => range.empty)) {
    return transaction;
  }

  const state = transaction.state;
  let moved = false;
  const ranges = selection.ranges.map((range): SelectionRange => {
    if (range.empty) return range;
    const span = selectionAroundInlineObjects(renderedObjectsAround(state, range.from, range.to), range.from, range.to);
    if (span.from === range.from && span.to === range.to) return range;
    moved = true;
    return range.anchor <= range.head
      ? EditorSelection.range(span.from, span.to)
      : EditorSelection.range(span.to, span.from);
  });

  return moved
    ? [transaction, { selection: EditorSelection.create(ranges, selection.mainIndex), sequential: true }]
    : transaction;
});

/**
 * Edits the author makes over a selection. Commands that rewrite source by
 * position (a completion, find and replace, a toolbar action) are left as
 * they are: they name exact source ranges, not what a selection shows.
 */
function replacesSelection(transaction: Transaction) {
  const event = transaction.annotation(Transaction.userEvent);

  return (
    event === "input" ||
    event === "move.drop" ||
    (event !== undefined &&
      /^(?:input\.(?:type|paste|drop)|delete\.(?:selection|backward|forward|cut))(?:\.|$)/.test(event))
  );
}

/** Typing or pasting: text written over a selection, which may rename a link. */
function writesText(transaction: Transaction) {
  const event = transaction.annotation(Transaction.userEvent);
  return event === "input" || (event !== undefined && /^input\.(?:type|paste)(?:\.|$)/.test(event));
}

const editsKeepHiddenSyntax = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged || !replacesSelection(transaction)) {
    return transaction;
  }

  // From an empty selection the edit names its own range (Backspace beside a
  // link takes exactly a label character, or the whole label), not what a
  // selection showed.
  if (transaction.startState.selection.ranges.every((range) => range.empty)) {
    return transaction;
  }

  const writing = writesText(transaction);

  const state = transaction.startState;
  const changes: ChangeSpec[] = [];
  /** Where each change's inserted text starts, and how long it is. */
  const carets: Array<{ at: number; length: number }> = [];
  let adjusted = false;

  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA === toA) {
      changes.push({ from: fromA, insert: inserted });
      carets.push({ at: fromA, length: inserted.length });
      return;
    }

    const objects = renderedObjectsAround(state, fromA, toA);
    const rename = writing ? labelRenameForSelection(objects, fromA, toA, inserted.toString()) : null;

    if (rename) {
      adjusted = true;
      changes.push(rename);
      carets.push({ at: rename.from, length: rename.insert.length });
      return;
    }

    const { pieces, caret } = selectedPiecesAroundInlineObjects(objects, fromA, toA);
    carets.push({ at: caret, length: inserted.length });

    if (pieces.length === 1 && pieces[0].from === fromA && pieces[0].to === toA && caret === fromA) {
      changes.push({ from: fromA, to: toA, insert: inserted });
      return;
    }

    adjusted = true;
    // The caret never lies past the first piece, so the insertion and the
    // deletions cannot overlap.
    if (inserted.length && pieces[0]?.from !== caret) changes.push({ from: caret, insert: inserted });
    pieces.forEach((piece, index) =>
      changes.push(index === 0 && piece.from === caret ? { ...piece, insert: inserted } : piece),
    );
  });

  if (!adjusted) {
    return transaction;
  }

  const next = state.changes(changes);
  const before = transaction.selection;
  // One caret per change is the shape of a deletion or of typing; anything
  // else (a drop selects what it moved) is carried over by position.
  const selection = !before
    ? undefined
    : before.ranges.length === carets.length && before.ranges.every((range) => range.empty)
      ? EditorSelection.create(
          carets.map(({ at, length }) => EditorSelection.cursor(next.mapPos(at, -1) + length)),
          before.mainIndex,
        )
      : EditorSelection.create(
          before.ranges.map((range) => {
            const through = (position: number, assoc: number) =>
              next.mapPos(transaction.changes.invertedDesc.mapPos(position, assoc), assoc);
            return range.empty
              ? EditorSelection.cursor(through(range.head, 1))
              : EditorSelection.range(
                  through(range.anchor, range.anchor <= range.head ? -1 : 1),
                  through(range.head, range.anchor <= range.head ? 1 : -1),
                );
          }),
          before.mainIndex,
        );
  const userEvent = transaction.annotation(Transaction.userEvent);

  return {
    changes: next,
    selection,
    effects: transaction.effects,
    scrollIntoView: transaction.scrollIntoView,
    annotations: userEvent === undefined ? undefined : Transaction.userEvent.of(userEvent),
  };
});

/** The text of `from..to` as the rule has it: without the hidden syntax of a partly selected link. */
function visibleSlice(state: EditorState, from: number, to: number) {
  return selectedPiecesAroundInlineObjects(renderedObjectsAround(state, from, to), from, to)
    .pieces.map((piece) => state.sliceDoc(piece.from, piece.to))
    .join("");
}

const copiesWhatIsSelected = EditorView.clipboardOutputFilter.of((text, state) => {
  const ranges = state.selection.ranges.filter((range) => !range.empty);
  // A copy joins every range; a drag takes one of them. Anything else (a
  // whole line copied from an empty selection) is not a selection's text.
  const copied = ranges.map((range) => state.sliceDoc(range.from, range.to));

  if (copied.join(state.lineBreak) === text) {
    return ranges.map((range) => visibleSlice(state, range.from, range.to)).join(state.lineBreak);
  }

  const dragged = ranges[copied.indexOf(text)];
  return dragged ? visibleSlice(state, dragged.from, dragged.to) : text;
});

export function createLiveLinkSelectionExtension(): Extension {
  return [selectionSettles, editsKeepHiddenSyntax, copiesWhatIsSelected];
}
