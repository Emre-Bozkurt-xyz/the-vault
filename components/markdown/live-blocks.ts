import { syntaxTree } from "@codemirror/language";
import {
  type ChangeSet,
  EditorSelection,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Text,
  type Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type ViewUpdate,
} from "@codemirror/view";
import katex from "katex";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MarkdownDocument } from "@/components/markdown/MarkdownDocument";
import { VisualBlock } from "@/components/markdown/visuals/VisualBlock";
import { ExtensionBlockHost } from "@/components/extensions/ExtensionBlockHost";
import { ExtensionFenceHost } from "@/components/extensions/ExtensionFenceHost";
import {
  getAssetEmbedClassName,
  getAssetEmbedStyle,
  getAssetGroupClassName,
  parseAssetEmbedSource,
  parseAssetGroupAttributes,
  renderMissingAssetEmbedHtml,
  type AssetEmbedResolutionMap,
  type AssetGroupAttributes,
  type ParsedAssetEmbed,
} from "@/lib/asset-embeds";
import {
  getWikiDocumentEmbed,
  type WikiLinkResolutionMap,
} from "@/lib/wiki-links";
import {
  createRenderContext,
  type DocumentExtensions,
} from "@/lib/extension-api";
import {
  ExtensionStateStoreProvider,
  type ExtensionStateStore,
} from "@/lib/extension-api/react";
import {
  extensionBlocks,
  extensionWidgetContainerNames,
  parseExtensionBlockLine,
} from "@/lib/extension-host/blocks";
import { scanContainerBlocks } from "@/lib/markdown/directive-blocks";
import { imageFrameHeight } from "@/lib/image-size-cache";
import { drawnFence, type DrawnFence } from "@/lib/extension-host/fences";
import type {
  LiveBlockScanContext,
  LiveBlockSpec,
  LiveBlockWidgetContext,
} from "@/lib/extensions/types";
import {
  emptyLinkAround,
  findInlineObjectAt,
  findInlineObjects,
  isInLabel,
  isInsideHiddenSyntax,
  knownBlockHeight,
  knownImageSize,
  parseStandaloneImageLine,
  rememberBlockHeight,
  rememberImageSize,
  type InlineObject,
  type StandaloneImage,
} from "@/components/markdown/live-objects";
import { codeFenceAt, codeFenceLineNumbers, isMarkdownLeafBlock } from "@/components/markdown/code-fences";
import { lineListContext } from "@/components/markdown/list-syntax";
import { firstVisibleLine, isClosedLine, nextShownLine } from "@/components/markdown/live-gaps";
import { settleLiveObjects } from "@/components/markdown/live-settle";

export type LiveAssetGroupLineKind = "first" | "middle" | "last" | "single";

export type LiveAssetGroupChild = {
  lineNumber: number;
  from: number;
  to: number;
  assetId: string;
  source: string;
  parsed: ParsedAssetEmbed;
};

export type LiveAssetGroupBlock = {
  kind: "assetGroup";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
  attributes: AssetGroupAttributes;
  children: LiveAssetGroupChild[];
};

export type LiveCalloutBlock = {
  kind: "callout";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
};

export type LiveDocumentEmbedBlock = {
  kind: "documentEmbed";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
};

export type LiveTableBlock = {
  kind: "table";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
};

export type LiveMathBlock = {
  kind: "mathBlock";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
};

/** A `:::name{…}` block claimed by an installed extension. */
export type LiveExtensionBlock = {
  kind: "extensionBlock";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
  documentMarkdown?: string;
  extensionId: string;
  name: string;
  attributes: Record<string, string>;
  /** A widget container's body as written; absent for a leaf block. */
  body?: string;
};

/**
 * A line that is only an image (asset embed, `![[https://…]]`, `![alt](url)`).
 * Unlike the other blocks it stays rendered while revealed: its source line is
 * shown *above* the picture instead of in place of it.
 */
export type LiveImageBlock = {
  kind: "image";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
  image: StandaloneImage;
  /**
   * How many list items the image line sits in (0 outside a list): an image
   * indented as an item's continuation renders inside that item's element
   * (`live-block-wrappers.ts`).
   */
  listLevel: number;
};

/** A code fence that is drawn (`lib/extension-host/fences.ts`): `svg`, `html render`, or an extension's. */
export type LiveVisualBlock = {
  kind: "visual";
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  /** The whole fence. */
  source: string;
  fence: DrawnFence;
  /** What is between the fences. */
  body: string;
};

export type LiveBlock =
  | LiveVisualBlock
  | LiveAssetGroupBlock
  | LiveCalloutBlock
  | LiveDocumentEmbedBlock
  | LiveTableBlock
  | LiveMathBlock
  | LiveExtensionBlock
  | LiveImageBlock;
export type LiveAssetGroupSelection = Pick<
  LiveAssetGroupBlock,
  "from" | "to" | "startLine" | "endLine" | "source" | "attributes"
> & {
  childCount: number;
};
export type LiveBlockOptions = {
  assetLinks: AssetEmbedResolutionMap;
  wikiLinks?: WikiLinkResolutionMap;
  onConfigureAssetGroup?: (selection: LiveAssetGroupSelection) => void;
  /**
   * The page's resolved extensions, from which extension-block widgets get
   * their context (document, `canEdit`, settings). Absent (the Den embed
   * editor), blocks render document-less and read-only.
   */
  extensions?: DocumentExtensions | null;
  /**
   * An in-memory state store for extension widgets (the extension playground).
   * Widgets mount in their own React roots, which do not inherit context, so
   * the engine provides it to each root itself.
   */
  extensionStateStore?: ExtensionStateStore | null;
  /** Whether HTML visuals with a script run without asking: the viewer's own document. */
  runScripts?: boolean;
};
type LiveBlockWidgetOptions = LiveBlockOptions & LiveBlockWidgetContext;

type SyntaxRange = {
  from: number;
  to: number;
};
type Tree = ReturnType<typeof syntaxTree>;
type TreeNode = ReturnType<Tree["resolveInner"]>;

const assetGroupFenceCapturePattern = /^:::assets(?:\s*\{([^}\n]*)\})?\s*$/i;
const calloutStartPattern = /^>\s?\[!([^\]\s]+)\]([+-])?\s*/i;
const assetGroupFirstLine = Decoration.line({
  class: "vault-cm-asset-group-source vault-cm-asset-group-source-first",
});
const assetGroupMiddleLine = Decoration.line({
  class: "vault-cm-asset-group-source vault-cm-asset-group-source-middle",
});
const assetGroupLastLine = Decoration.line({
  class: "vault-cm-asset-group-source vault-cm-asset-group-source-last",
});
const assetGroupSingleLine = Decoration.line({
  class:
    "vault-cm-asset-group-source vault-cm-asset-group-source-first vault-cm-asset-group-source-last",
});

const coreMarkdownLiveBlockSpecs = [
  {
    // Fences are excluded from every other scan, so nothing competes with it.
    id: "visual",
    priority: 5,
    scan: (state, context) => getLiveVisualBlocks(state, context.syntaxExclusions),
    widget: (block, context) => new VisualBlockWidget(block as LiveVisualBlock, context),
    activeDecorations: (_state, block, context) => [
      // Beside its open source the drawing stays, and follows the typing.
      Decoration.widget({
        block: true,
        side: 1,
        widget: new VisualBlockWidget(block as LiveVisualBlock, context, true),
      }).range(block.to),
    ],
  },
  {
    id: "assetGroup",
    priority: 10,
    scan: (state, context) =>
      getLiveAssetGroupBlocks(state, context.syntaxExclusions),
    widget: (block, context) =>
      new AssetGroupBlockWidget(block as LiveAssetGroupBlock, context),
    activeDecorations: (state, block) =>
      getAssetGroupSourceDecorations(state, block as LiveAssetGroupBlock),
  },
  {
    id: "callout",
    priority: 20,
    scan: (state, context) =>
      getLiveCalloutBlocks(state, context.occupiedRanges),
    widget: (block, context) =>
      new CalloutBlockWidget(block as LiveCalloutBlock, context),
  },
  {
    // Before document embeds: `![[asset:id|label]]` also parses as a wiki
    // embed, and an asset line must render (and format) as the image it is.
    id: "image",
    priority: 25,
    scan: (state, context) => getLiveImageBlocks(state, context.occupiedRanges),
    widget: (block, context) =>
      new ImageBlockWidget(block as LiveImageBlock, context),
    activeDecorations: (_state, block, context) => [
      // Revealed, the source line shows above the picture, which stays put.
      Decoration.widget({
        block: true,
        side: 1,
        widget: new ImageBlockWidget(block as LiveImageBlock, context, true),
      }).range(block.to),
    ],
  },
  {
    id: "documentEmbed",
    priority: 30,
    scan: (state, context) =>
      getLiveDocumentEmbedBlocks(state, context.occupiedRanges),
    widget: (block, context) =>
      new DocumentEmbedBlockWidget(block as LiveDocumentEmbedBlock, context),
  },
  {
    id: "table",
    priority: 40,
    scan: (state, context) => getLiveTableBlocks(state, context.occupiedRanges),
    widget: (block, context) =>
      new TableBlockWidget(block as LiveTableBlock, context),
  },
  {
    id: "mathBlock",
    priority: 50,
    scan: (state, context) =>
      getLiveMathBlocks(state, context.occupiedRanges),
    widget: (block, context) =>
      new MathBlockWidget(block as LiveMathBlock, context),
    activeDecorations: (_state, block, context) =>
      getActiveMathBlockPreviewDecorations(
        block as LiveMathBlock,
        context,
      ),
  },
  {
    // Every installed extension's `:::name{…}` blocks, through one spec: the
    // engine never names an extension (docs/23_EXTENSION_SDK_PLAN.md §6).
    id: "extensionBlock",
    priority: 15,
    scan: (state, context) =>
      getLiveExtensionBlocks(state, context.occupiedRanges),
    widget: (block, context) =>
      new ExtensionBlockWidget(block as LiveExtensionBlock, context),
  },
] satisfies LiveBlockSpecForEditor[];

// Extensions contribute through the one `extensionBlock` spec above, never a
// spec of their own, so this list is complete.
const liveBlockSpecs: readonly LiveBlockSpecForEditor[] = coreMarkdownLiveBlockSpecs;

type LiveBlockSpecForEditor =
  Omit<
    LiveBlockSpec<LiveBlock, LiveBlockWidgetOptions>,
    "activeExtensions" | "widget"
  > & {
    widget: (block: LiveBlock, context: LiveBlockWidgetOptions) => WidgetType;
  };
type RangeLike = ReturnType<Decoration["range"]>;

export function createLiveBlockDecorationExtension(
  options: LiveBlockOptions,
) {
  return [
    liveBlockEditField,
    liveRevealField,
    caretPlacedField,
    caretUnplacedAttributes,
    createLiveBlockDecorationField(options),
    Prec.highest(keymap.of(createLiveBlockNavigationKeymap())),
    liveObjectInputHandler,
    liveBlockClipboard,
    liveCompositionGuard,
    liveObjectMouseHandlers,
    liveObjectSelectionPlugin,
  ];
}

export function getMarkdownLiveBlocks(state: EditorState): LiveBlock[] {
  return getLiveBlocks(state);
}

export function getAssetGroupLineKinds(state: EditorState) {
  const lineKinds = new Map<number, LiveAssetGroupLineKind>();

  for (const block of getLiveAssetGroupBlocks(state)) {
    for (
      let lineNumber = block.startLine;
      lineNumber <= block.endLine;
      lineNumber += 1
    ) {
      const isFirst = lineNumber === block.startLine;
      const isLast = lineNumber === block.endLine;
      lineKinds.set(
        lineNumber,
        isFirst && isLast
          ? "single"
          : isFirst
            ? "first"
            : isLast
              ? "last"
              : "middle",
      );
    }
  }

  return lineKinds;
}

// Per block scan, so a selection-only update reuses it. Callers copy it.
const liveBlockLineNumbersByBlocks = new WeakMap<LiveBlock[], ReadonlySet<number>>();

export function getLiveBlockLineNumbers(state: EditorState): ReadonlySet<number> {
  const blocks = getLiveBlocks(state);
  const cached = liveBlockLineNumbersByBlocks.get(blocks);

  if (cached) {
    return cached;
  }

  // Blocks moved by an edit that kept every line keep their line numbers.
  const movedFrom = liveBlocksMovedFrom(blocks);
  const previous = movedFrom && liveBlockLineNumbersByBlocks.get(movedFrom);

  if (previous) {
    liveBlockLineNumbersByBlocks.set(blocks, previous);
    return previous;
  }

  const lineNumbers = new Set<number>();
  liveBlockLineNumbersByBlocks.set(blocks, lineNumbers);

  for (const block of blocks) {
    for (
      let lineNumber = block.startLine;
      lineNumber <= block.endLine;
      lineNumber += 1
    ) {
      lineNumbers.add(lineNumber);
    }
  }

  return lineNumbers;
}

// ---------------------------------------------------------------------------
// Rendered by default, source on intent.
//
// Live mode used to swap any rendered object for its source the moment the
// caret touched it, so arrowing or clicking through a document collapsed
// images, re-flowed tables and re-wrapped links: the page jumped under the
// reader. Now an object shows its source only when the author shows intent to
// edit it:
//
// - they edit its syntax (typing that creates or changes the object — but not
//   typing inside a link's visible label, which edits the label in place);
// - the caret lands inside its hidden syntax (a search jump, undo), where a
//   caret would otherwise be invisible;
// - they double-click it, step into it with ←/→, or choose "Edit source" on the
//   object toolbar (`revealLiveSource`).
//
// Each reveal is a *point* in the document, mapped through edits, that keeps
// the object containing it revealed until no caret is on that object any more.
// Navigation that only *arrives* at an object (↑/↓, a click, a selection
// spanning it) selects it instead: a ring and a toolbar, no layout change.
// ---------------------------------------------------------------------------

/** Show the source of the object containing this document position. */
export const revealLiveSource = StateEffect.define<number>();

// Defined in live-settle so small helpers can use it without this module.
export { settleLiveObjects };

export type LiveObjectAt =
  | { kind: "block"; from: number; to: number; block: LiveBlock }
  | {
      kind: "inline";
      from: number;
      to: number;
      object: InlineObject;
      lineFrom: number;
    };

/**
 * The rendered object at a document position: a Live block containing it, or
 * an inline link/wiki link/image on its line (either end inclusive).
 */
export function liveObjectAt(state: EditorState, position: number): LiveObjectAt | null {
  const block = getLiveBlocks(state).find(
    (candidate) => position >= candidate.from && position <= candidate.to,
  );

  if (block) {
    return { kind: "block", from: block.from, to: block.to, block };
  }

  const line = state.doc.lineAt(position);

  if (!line.text.includes("[") || isInsideSyntaxRange(line.from, getSyntaxExclusionRanges(state))) {
    return null;
  }

  const object = findInlineObjectAt(line.text, position - line.from);

  return object
    ? {
        kind: "inline",
        from: line.from + object.from,
        to: line.from + object.to,
        object,
        lineFrom: line.from,
      }
    : null;
}

/**
 * The rendered (unrevealed) inline objects on the line containing `position`,
 * with line-relative offsets, for the caret rules in `live-objects.ts`. Empty
 * inside code or other syntax Live mode leaves alone, and objects whose
 * source is showing are left out (they behave as plain text then).
 */
export function renderedInlineObjectsAt(state: EditorState, position: number) {
  const line = state.doc.lineAt(position);

  if (!line.text.includes("[") || isInsideSyntaxRange(line.from, getSyntaxExclusionRanges(state))) {
    return { lineFrom: line.from, objects: [] as InlineObject[] };
  }

  if (getLiveBlocks(state).some((block) => line.from >= block.from && line.from <= block.to)) {
    return { lineFrom: line.from, objects: [] as InlineObject[] };
  }

  const objects = findInlineObjects(line.text).filter(
    (object) => !isLiveSourceRevealed(state, line.from + object.from, line.from + object.to),
  );

  return { lineFrom: line.from, objects };
}

/**
 * The empty-label link `[](url)` whose brackets hold `position`, in document
 * positions, or null. Never inside code or a rendered block.
 */
export function emptyLinkAt(state: EditorState, position: number) {
  const line = state.doc.lineAt(position);

  if (
    isInsideSyntaxRange(line.from, getSyntaxExclusionRanges(state)) ||
    getLiveBlocks(state).some((block) => line.from >= block.from && line.from <= block.to)
  ) {
    return null;
  }

  const span = emptyLinkAround(line.text, position - line.from);
  return span ? { from: line.from + span.from, to: line.from + span.to } : null;
}

function isRevealWorthyEdit(transaction: Transaction) {
  // Typing and deleting only: a toolbar command, a collaborator's change, an
  // upload, an accepted completion, or a block's own UI writing its body
  // (`input.extension`, a pantry's "Used up") should leave the object
  // rendered. The last matters when the caret rests on a block's edge, as it
  // does by default in a document that starts with one.
  return (
    (transaction.isUserEvent("input") &&
      !transaction.isUserEvent("input.complete") &&
      !transaction.isUserEvent("input.extension")) ||
    transaction.isUserEvent("delete")
  );
}

function isCaretInsideHiddenSyntax(target: LiveObjectAt, position: number) {
  if (target.kind === "block") {
    return position > target.from && position < target.to;
  }

  return isInsideHiddenSyntax(target.object, position - target.lineFrom);
}

/**
 * Whether the edit changed something inside the object, not just beside it:
 * typing right before or after a link writes plain text and leaves it rendered.
 */
function editTouchesInside(transaction: Transaction, object: LiveObjectAt) {
  let inside = false;
  transaction.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    if (fromB < object.to && toB > object.from) inside = true;
  });
  return inside;
}

/** Whether an edit only changed a link's visible label, leaving it intact. */
function isLabelEdit(transaction: Transaction, after: LiveObjectAt) {
  if (after.kind !== "inline" || after.object.kind === "image") {
    return false;
  }

  const head = transaction.state.selection.main.head;
  const startHead = transaction.startState.selection.main.head;
  const before = liveObjectAt(transaction.startState, startHead);

  // A caret on the link's outside edge counts too: Backspace just after a
  // link removes its label's last character (`deletionAroundInlineObjects`).
  return Boolean(
    before &&
      before.kind === "inline" &&
      before.object.kind === after.object.kind &&
      (isInLabel(before.object, startHead - before.lineFrom) ||
        startHead === before.from ||
        startHead === before.to) &&
      isInLabel(after.object, head - after.lineFrom),
  );
}

/**
 * The links an edit finished, which show rendered even though the caret is
 * still on them: the ones a `settleLiveObjects` edit touched, or the link whose
 * closing `)` or `]]` the author just typed (or typed over), leaving the caret
 * just past it. Its source showed while it was being written; once it is
 * complete it renders, with the link toolbar under it.
 */
function settledLinks(transaction: Transaction): Array<{ from: number; to: number }> {
  const state = transaction.state;
  const links: Array<{ from: number; to: number }> = [];
  const addLinkAt = (position: number) => {
    const target = liveObjectAt(state, position);
    if (target?.kind === "inline" && target.object.kind !== "image" && !links.some((link) => link.from === target.from)) {
      links.push({ from: target.from, to: target.to });
    }
  };

  if (transaction.annotation(settleLiveObjects)) {
    transaction.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      addLinkAt(fromB);
      if (toB !== fromB) addLinkAt(toB);
    });
    return links;
  }

  const selection = state.selection.main;

  if (!transaction.isUserEvent("input") || !selection.empty || state.selection.ranges.length > 1) {
    return links;
  }

  const target = liveObjectAt(state, selection.head);

  if (target?.kind !== "inline" || target.object.kind === "image" || selection.head !== target.to) {
    return links;
  }

  const before = transaction.changes.mapPos(transaction.startState.selection.main.head, -1);

  if (before > target.from && before < target.to) {
    links.push({ from: target.from, to: target.to });
  }

  return links;
}

export const liveRevealField = StateField.define<readonly number[]>({
  create: () => [],
  update(points, transaction) {
    const hasRevealEffect = transaction.effects.some((effect) =>
      effect.is(revealLiveSource),
    );

    if (!transaction.docChanged && !transaction.selection && !hasRevealEffect) {
      return points;
    }

    const state = transaction.state;
    const next = transaction.docChanged
      ? points.map((point) => transaction.changes.mapPos(point, -1))
      : [...points];

    for (const effect of transaction.effects) {
      if (effect.is(revealLiveSource)) {
        next.push(Math.min(Math.max(effect.value, 0), state.doc.length));
      }
    }

    if (transaction.docChanged && isRevealWorthyEdit(transaction)) {
      const head = state.selection.main.head;
      const edited = liveObjectAt(state, head);

      if (edited && editTouchesInside(transaction, edited) && !isLabelEdit(transaction, edited)) {
        next.push(head);
      }
    }

    const settled = settledLinks(transaction);

    if (settled.length) {
      const remaining = next.filter((point) => !settled.some((link) => point >= link.from && point <= link.to));
      next.length = 0;
      next.push(...remaining);
    }

    for (const range of state.selection.ranges) {
      const target = liveObjectAt(state, range.head);

      if (target && isCaretInsideHiddenSyntax(target, range.head)) {
        next.push(range.head);
      }
    }

    // Keep one point per object, and only while a caret is still on it.
    const kept: number[] = [];
    const seen = new Set<number>();

    for (const point of next) {
      const target = liveObjectAt(state, point);

      if (
        !target ||
        seen.has(target.from) ||
        !state.selection.ranges.some(
          (range) => range.head >= target.from && range.head <= target.to,
        )
      ) {
        continue;
      }

      seen.add(target.from);
      kept.push(point);
    }

    return kept.length === points.length &&
      kept.every((point, index) => point === points[index])
      ? points
      : kept;
  },
});

/** Reveal points, for the inline Live preview pass in `MarkdownEditor`. */
export function liveRevealPoints(state: EditorState): readonly number[] {
  return state.field(liveRevealField, false) ?? [];
}

/** Whether the object spanning `from..to` is showing its source. */
export function isLiveSourceRevealed(state: EditorState, from: number, to: number) {
  return liveRevealPoints(state).some((point) => point >= from && point <= to);
}

/**
 * Whether anything has set the selection since the editor opened. Until then
 * the caret is CodeMirror's default, position 0, which is the top edge of a
 * block that starts the document: that block is not "selected" (no ring, no
 * toolbar) until someone puts the caret there.
 */
export const caretPlacedField = StateField.define<boolean>({
  create: () => false,
  update: (placed, transaction) => placed || transaction.selection !== undefined,
});

/**
 * False only while the caret is still the editor's untouched default. Until
 * then nothing is "where the caret is": no block is selected, no line shows
 * its source (a document's first heading keeps its `#` hidden) and the
 * active-line band is not drawn.
 */
export function isCaretPlaced(state: EditorState) {
  return state.field(caretPlacedField, false) !== false;
}
const caretPlaced = isCaretPlaced;

const caretUnplacedAttributes = EditorView.editorAttributes.compute([caretPlacedField], (state): Record<string, string> =>
  state.field(caretPlacedField) ? {} : { class: "vault-cm-caret-unplaced" },
);

/**
 * The Live block the caret has selected as an object: an empty caret on one of
 * its edges, or a selection that is exactly the block. Null while revealed,
 * and before the caret has been placed at all (`caretPlacedField`).
 */
export function selectedLiveBlock(state: EditorState): LiveBlock | null {
  if (!caretPlaced(state)) return null;
  const selection = state.selection.main;

  for (const block of getLiveBlocks(state)) {
    const onEdge = selection.empty
      ? selection.head === block.from || selection.head === block.to
      : selection.from === block.from && selection.to === block.to;

    if (onEdge && !isBlockActive(state, block)) {
      return block;
    }
  }

  return null;
}

function createLiveBlockDecorationField(options: LiveBlockOptions) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildLiveBlockDecorations(state, options);
    },
    update(decorations, transaction) {
      if (
        !transaction.docChanged &&
        !transaction.selection &&
        transaction.startState.field(liveRevealField, false) ===
          transaction.state.field(liveRevealField, false)
      ) {
        return decorations;
      }

      return buildLiveBlockDecorations(transaction.state, options);
    },
    provide(field) {
      return EditorView.decorations.from(field);
    },
  });
}

function buildLiveBlockDecorations(
  state: EditorState,
  options: LiveBlockOptions,
) {
  const ranges = [];

  for (const block of getLiveBlocks(state)) {
    const spec = getLiveBlockSpec(block);
    const isActive = spec.isActive?.(state, block) ?? isBlockActive(state, block);

    if (!isActive) {
      ranges.push(
        Decoration.replace({
          block: true,
          widget: spec.widget(block, options),
        }).range(block.from, block.to),
      );
      continue;
    }

    ranges.push(...(spec.activeDecorations?.(state, block, options) ?? []));
  }

  return Decoration.set(ranges, true);
}

function createLiveBlockNavigationKeymap() {
  return [
    {
      key: "ArrowDown",
      run: (view: EditorView) => moveVerticallyAroundLiveBlocks(view, true),
    },
    {
      key: "ArrowUp",
      run: (view: EditorView) => moveVerticallyAroundLiveBlocks(view, false),
    },
    // ←/→ from a selected block's edge step *into* its source.
    { key: "ArrowRight", run: (view: EditorView) => stepIntoSelectedBlock(view, true) },
    { key: "ArrowLeft", run: (view: EditorView) => stepIntoSelectedBlock(view, false) },
    { key: "Enter", run: insertLineBesideSelectedBlock },
    { key: "Backspace", run: (view: EditorView) => deleteAroundLiveBlock(view, false) },
    { key: "Delete", run: (view: EditorView) => deleteAroundLiveBlock(view, true) },
  ];
}

function inactiveBlockStartingAt(state: EditorState, blocks: LiveBlock[], lineNumber: number) {
  return blocks.find(
    (block) => block.startLine === lineNumber && !isBlockActive(state, block),
  );
}

function inactiveBlockEndingAt(state: EditorState, blocks: LiveBlock[], lineNumber: number) {
  return blocks.find(
    (block) => block.endLine === lineNumber && !isBlockActive(state, block),
  );
}

/**
 * ↑/↓ treat a rendered block as one stop: arriving selects it, the next press
 * leaves it. CodeMirror's own vertical motion would put the caret on the
 * block's far edge (a press that visibly does nothing) or skip the line next
 * to it.
 */
function moveVerticallyAroundLiveBlocks(view: EditorView, forward: boolean) {
  const { state } = view;
  const selection = state.selection.main;

  if (!selection.empty) {
    return false;
  }

  const blocks = getLiveBlocks(state);
  const doc = state.doc;
  const selected = selectedLiveBlock(state);

  if (selected) {
    if (forward) {
      if (selected.endLine >= doc.lines) {
        return true;
      }

      const nextLine = nextShownLine(state, selected.endLine, true) ?? doc.line(selected.endLine + 1);
      const nextBlock = inactiveBlockStartingAt(state, blocks, nextLine.number);
      view.dispatch({
        selection: EditorSelection.cursor(nextBlock ? nextBlock.from : nextLine.from),
        scrollIntoView: true,
        userEvent: "select",
      });
      return true;
    }

    if (selected.startLine <= firstVisibleLine(state)) {
      return true;
    }

    const previousLine = nextShownLine(state, selected.startLine, false) ?? doc.line(selected.startLine - 1);
    const previousBlock = inactiveBlockEndingAt(state, blocks, previousLine.number);
    let target = previousBlock?.to ?? previousLine.from;

    if (!previousBlock) {
      // The last visual row of a wrapped paragraph, not its first.
      const predicted = view.moveVertically(EditorSelection.cursor(selected.from), false);

      if (predicted.head >= previousLine.from && predicted.head <= previousLine.to) {
        target = predicted.head;
      }
    }

    view.dispatch({
      selection: EditorSelection.cursor(target),
      scrollIntoView: true,
      userEvent: "select",
    });
    return true;
  }

  const line = doc.lineAt(selection.head);
  const predicted = view.moveVertically(selection, forward);
  const predictedLine = doc.lineAt(predicted.head);

  if (predictedLine.number === line.number) {
    // Still inside a wrapped line: ordinary motion.
    return false;
  }

  const nextLine = nextShownLine(state, line.number, forward);

  if (!nextLine) {
    const top = firstVisibleLine(state);

    // CodeMirror stepped up into the hidden frontmatter: stop at the top.
    if (!forward && predictedLine.number < top) {
      view.dispatch({
        selection: EditorSelection.cursor(doc.line(top).from),
        scrollIntoView: true,
        userEvent: "select",
      });
      return true;
    }

    return false;
  }

  const adjacent = forward
    ? inactiveBlockStartingAt(state, blocks, nextLine.number)
    : inactiveBlockEndingAt(state, blocks, nextLine.number);

  if (adjacent) {
    view.dispatch({
      selection: EditorSelection.cursor(forward ? adjacent.from : adjacent.to),
      scrollIntoView: true,
      userEvent: "select",
    });
    return true;
  }

  if (predictedLine.number === nextLine.number) {
    return false;
  }

  // CodeMirror's motion skipped a line (a replaced range in between) or
  // stopped on a closed gap: land on the next line instead, on the row
  // nearest (a wrapped paragraph's last, going up), keeping the column.
  const x =
    predicted.goalColumn === undefined
      ? view.coordsAtPos(selection.head)?.left
      : view.contentDOM.getBoundingClientRect().left + predicted.goalColumn;
  const edge = forward ? view.coordsAtPos(nextLine.from, 1) : view.coordsAtPos(nextLine.to, -1);
  let target = x === undefined || !edge ? null : view.posAtCoords({ x, y: (edge.top + edge.bottom) / 2 }, false);

  if (target === null || target < nextLine.from || target > nextLine.to) {
    target = Math.min(nextLine.to, nextLine.from + selection.head - line.from);
  }

  view.dispatch({
    selection: EditorSelection.cursor(target, undefined, undefined, predicted.goalColumn),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

function stepIntoSelectedBlock(view: EditorView, forward: boolean) {
  const selection = view.state.selection.main;
  const selected = selection.empty ? selectedLiveBlock(view.state) : null;

  if (!selected) {
    return false;
  }

  // → from the top edge, ← from the bottom edge: into the block. The other
  // direction leaves it like any line end.
  if (forward ? selection.head !== selected.from : selection.head !== selected.to) {
    return false;
  }

  view.dispatch({
    effects: revealLiveSource.of(selected.from),
    selection: EditorSelection.cursor(selection.head),
    scrollIntoView: true,
  });
  return true;
}

/**
 * A new paragraph beside a block, holding `text`, with a blank line between
 * it and the block and between it and whatever follows. A line written right
 * against a table, callout or quote would join it in Markdown (a table row, a
 * lazy quote line); against an image line it would make one paragraph.
 */
export function paragraphBesideBlock(
  state: EditorState,
  block: Pick<LiveBlock, "from" | "to">,
  below: boolean,
  text: string,
) {
  const doc = state.doc;

  if (below) {
    const end = doc.lineAt(block.to);
    const next = end.number < doc.lines ? doc.line(end.number + 1) : null;
    const insert = `\n\n${text}${next && next.text.trim() ? "\n" : ""}`;
    return {
      changes: { from: end.to, insert },
      selection: EditorSelection.cursor(end.to + 2 + text.length),
    };
  }

  const start = doc.lineAt(block.from);
  const previous = start.number > 1 ? doc.line(start.number - 1) : null;
  const prefix = previous && previous.text.trim() ? "\n" : "";
  return {
    changes: { from: start.from, insert: `${prefix}${text}\n\n` },
    selection: EditorSelection.cursor(start.from + prefix.length + text.length),
  };
}

/** Enter on a selected block opens a new paragraph after it (before it, from the top edge). */
function insertLineBesideSelectedBlock(view: EditorView) {
  const selection = view.state.selection.main;
  const selected = selection.empty ? selectedLiveBlock(view.state) : null;

  if (!selected) {
    return false;
  }

  const atTop = selection.head === selected.from && selected.from !== selected.to;
  view.dispatch({
    ...paragraphBesideBlock(view.state, selected, !atTop, ""),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

/**
 * Backspace/Delete around rendered blocks, without ever merging a paragraph
 * into a block's hidden last line (which turns `![[image]]` into
 * `![[image]]text` and the image back into source):
 *
 * - on a selected block, they delete the block;
 * - next to one, an empty line is removed and a non-empty one selects the
 *   block instead of joining onto it.
 */
function deleteAroundLiveBlock(view: EditorView, forward: boolean) {
  const { state } = view;
  const selection = state.selection.main;

  const beside = selectionRangeBesideBlocks(state);
  if (beside) {
    view.dispatch(
      beside.from === beside.to
        ? { selection: EditorSelection.cursor(beside.from), userEvent: "select" }
        : {
            changes: { from: beside.from, to: beside.to },
            selection: EditorSelection.cursor(beside.from),
            scrollIntoView: true,
            userEvent: forward ? "delete.forward" : "delete.backward",
          },
    );
    return true;
  }

  if (!selection.empty && !selectedLiveBlock(state)) {
    return false;
  }

  const selected = selectedLiveBlock(state);

  if (selected) {
    view.dispatch(deleteBlockTransaction(state, selected));
    return true;
  }

  const doc = state.doc;
  const line = doc.lineAt(selection.head);
  const blocks = getLiveBlocks(state);
  const top = firstVisibleLine(state);
  // A closed blank line can't be seen, so deleting it alone would seem to do
  // nothing: the deletion reaches what is on its other side.
  const closedBlank = (number: number) => {
    const gap = doc.line(number);
    return /^\s*$/.test(gap.text) && isClosedLine(state, gap);
  };
  // Lines whose text means something only on a line of its own: joining onto
  // or from one would break the fence, rule or heading it makes.
  const standsAlone = (number: number) =>
    codeFenceLineNumbers(state).all.has(number) ||
    /^\s{0,3}(:{3,}|(=+|-+)\s*$|([*_-])(\s*\3){2,}\s*$)/.test(doc.line(number).text);

  if (!forward && selection.head === line.from) {
    // Never into the hidden frontmatter.
    if (line.number <= top && top > 1) return true;

    if (line.number > top + 1 && closedBlank(line.number - 1)) {
      const gapLine = doc.line(line.number - 1);
      const beforeGap = doc.line(gapLine.number - 1);
      const above = inactiveBlockEndingAt(state, blocks, beforeGap.number);

      if (above) {
        view.dispatch(
          line.length === 0
            ? {
                changes: { from: gapLine.to, to: line.to },
                selection: EditorSelection.cursor(above.to),
                userEvent: "delete.backward",
              }
            : { selection: EditorSelection.cursor(above.to), userEvent: "select" },
        );
        return true;
      }

      if (/^\s*$/.test(beforeGap.text)) {
        // One of the blank lines on show goes, and the text moves up.
        view.dispatch({
          changes: { from: beforeGap.from, to: gapLine.from },
          scrollIntoView: true,
          userEvent: "delete.backward",
        });
      } else if (line.length > 0 && (standsAlone(beforeGap.number) || standsAlone(line.number))) {
        view.dispatch({ selection: EditorSelection.cursor(beforeGap.to), scrollIntoView: true, userEvent: "select" });
      } else {
        view.dispatch({
          changes: { from: beforeGap.to, to: line.from },
          selection: EditorSelection.cursor(beforeGap.to),
          scrollIntoView: true,
          userEvent: "delete.backward",
        });
      }
      return true;
    }
  }

  if (forward && selection.head === line.to && line.number + 1 < doc.lines && closedBlank(line.number + 1)) {
    const gapLine = doc.line(line.number + 1);
    const afterGap = doc.line(gapLine.number + 1);
    const below = inactiveBlockStartingAt(state, blocks, afterGap.number);
    // Where what follows the gap ends up once this line is taken out.
    const moved = gapLine.from - line.from;

    if (below) {
      view.dispatch(
        line.length === 0
          ? {
              changes: { from: line.from, to: gapLine.from },
              selection: EditorSelection.cursor(below.from - moved),
              userEvent: "delete.forward",
            }
          : { selection: EditorSelection.cursor(below.from), userEvent: "select" },
      );
    } else if (line.length === 0) {
      view.dispatch({
        changes: { from: line.from, to: gapLine.from },
        selection: EditorSelection.cursor(afterGap.from - moved),
        scrollIntoView: true,
        userEvent: "delete.forward",
      });
    } else if (standsAlone(line.number) || standsAlone(afterGap.number)) {
      view.dispatch({ selection: EditorSelection.cursor(afterGap.from), scrollIntoView: true, userEvent: "select" });
    } else {
      view.dispatch({
        changes: { from: line.to, to: afterGap.from },
        selection: EditorSelection.cursor(line.to),
        scrollIntoView: true,
        userEvent: "delete.forward",
      });
    }
    return true;
  }

  if (!forward && selection.head === line.from && line.number > 1) {
    const above = inactiveBlockEndingAt(state, blocks, line.number - 1);

    if (!above) {
      return false;
    }

    view.dispatch(
      line.length === 0
        ? {
            changes: { from: above.to, to: line.to },
            selection: EditorSelection.cursor(above.to),
            userEvent: "delete.backward",
          }
        : { selection: EditorSelection.cursor(above.to), userEvent: "select" },
    );
    return true;
  }

  if (forward && selection.head === line.to && line.number < doc.lines) {
    const below = inactiveBlockStartingAt(state, blocks, line.number + 1);

    if (!below) {
      return false;
    }

    view.dispatch(
      line.length === 0
        ? {
            changes: { from: line.from, to: below.from },
            selection: EditorSelection.cursor(line.from),
            userEvent: "delete.forward",
          }
        : { selection: EditorSelection.cursor(below.from), userEvent: "select" },
    );
    return true;
  }

  return false;
}

/** Removes a block and one of the line breaks around it. */
export function deleteBlockTransaction(state: EditorState, block: Pick<LiveBlock, "from" | "to">) {
  const doc = state.doc;
  const from = block.to < doc.length ? block.from : Math.max(0, block.from - 1);
  let to = block.to < doc.length ? block.to + 1 : block.to;
  // A blank line on both sides: drop one too, so one blank line (not two)
  // separates what was above from what was below.
  if (
    block.to < doc.length &&
    doc.sliceString(Math.max(0, block.from - 2), block.from) === "\n\n" &&
    doc.sliceString(block.to, block.to + 2) === "\n\n"
  ) {
    to += 1;
  }

  return {
    changes: { from, to },
    selection: EditorSelection.cursor(Math.min(from, doc.length - (to - from))),
    scrollIntoView: true,
    userEvent: "delete",
  };
}

/**
 * The part of a text selection to edit when it ends where a rendered block
 * starts, or starts where one ends: the selection minus the line breaks
 * between the text and the block, so typing over it or deleting it keeps the
 * block on its own lines. Deleting those breaks too would glue the block onto
 * the paragraph (`Intro pa> [!note]`, no longer a callout); worse, the
 * browser's own selection runs over the block's widget, so native typing
 * removed the whole block. Null when the selection touches no block edge.
 */
export function selectionRangeBesideBlocks(state: EditorState): { from: number; to: number } | null {
  const selection = state.selection.main;
  if (selection.empty) return null;

  const blocks = getLiveBlocks(state).filter((block) => !isBlockActive(state, block));
  const doc = state.doc;
  let { from, to } = selection;
  let touched = false;

  if (blocks.some((block) => block.from === to && block.from > from)) {
    touched = true;
    while (to > from && doc.sliceString(to - 1, to) === "\n") to -= 1;
  }
  if (blocks.some((block) => block.to === from && block.to < to)) {
    touched = true;
    while (from < to && doc.sliceString(from, from + 1) === "\n") from += 1;
  }

  return touched ? { from, to } : null;
}

/**
 * Copy and cut on a rendered block: a click selects it as a cursor on its
 * edge, and CodeMirror copies the whole line under an empty selection, which
 * for a table is just its last row. Copy takes the block's Markdown, and cut
 * removes the block too. A cut of a text selection that ends at a block keeps
 * the block's line breaks (`selectionRangeBesideBlocks`).
 */
const liveBlockClipboard = EditorView.domEventHandlers({
  copy: (event, view) => blockClipboard(event, view, false),
  cut: (event, view) => blockClipboard(event, view, true),
});

function blockClipboard(event: ClipboardEvent, view: EditorView, cut: boolean) {
  const { state } = view;
  const selection = state.selection.main;
  if (!event.clipboardData) return false;

  if (selection.empty) {
    const block = selectedLiveBlock(state);
    if (!block) return false;
    event.clipboardData.setData("text/plain", state.doc.sliceString(block.from, block.to));
    event.preventDefault();
    if (cut) view.dispatch({ ...deleteBlockTransaction(state, block), userEvent: "delete.cut" });
    return true;
  }

  const beside = cut ? selectionRangeBesideBlocks(state) : null;
  if (!beside) return false;
  event.clipboardData.setData("text/plain", state.doc.sliceString(selection.from, selection.to));
  event.preventDefault();
  view.dispatch({
    changes: { from: beside.from, to: beside.to },
    selection: EditorSelection.cursor(beside.from),
    userEvent: "delete.cut",
  });
  return true;
}

/**
 * Typing on a selected block starts a new paragraph beside it rather than
 * appending text to the block's hidden source line. Typing over a selection
 * that ends at a block replaces only its text (`selectionRangeBesideBlocks`).
 */
const liveObjectInputHandler = EditorView.inputHandler.of((view, from, to, text) => {
  if (!view.composing && !text.includes("\n")) {
    const beside = selectionRangeBesideBlocks(view.state);
    if (beside) {
      view.dispatch({
        changes: { from: beside.from, to: beside.to, insert: text },
        selection: EditorSelection.cursor(beside.from + text.length),
        scrollIntoView: true,
        userEvent: "input.type",
      });
      return true;
    }
  }

  if (from !== to || view.composing || text.includes("\n")) {
    return false;
  }

  const selection = view.state.selection.main;
  // A rendered block has no text for the browser's own caret, which sits on
  // a line beside it (below it even when the top edge is selected): input
  // landing anywhere from just above to just below the block is typing on it.
  const selected = selection.empty ? selectedLiveBlock(view.state) : null;

  if (!selected || from < selected.from - 1 || from > selected.to + 1) {
    return false;
  }

  const atTop = selection.head === selected.from && selected.from !== selected.to;
  view.dispatch({
    ...paragraphBesideBlock(view.state, selected, !atTop, text),
    scrollIntoView: true,
    userEvent: "input.type",
  });
  return true;
});

/**
 * Phone keyboards type through composition, which `liveObjectInputHandler`
 * must leave alone (redirecting text mid-composition breaks the keyboard's
 * own state). So when a composition that started with a block selected ends
 * with its text touching that block (on the block's own last or first line,
 * or on the line right beside it with no blank line between), the text is
 * moved into a paragraph of its own then, once the browser is done with it.
 */
const liveCompositionGuard = ViewPlugin.fromClass(
  class {
    block: { from: number; to: number } | null = null;
    inserted: { from: number; to: number } | null = null;
    /** The block was selected on its top edge: the text belongs above it. */
    atTop = false;

    constructor(readonly view: EditorView) {}

    update(update: ViewUpdate) {
      if (!this.block || !update.docChanged) return;
      const changes = update.changes;
      this.block = { from: changes.mapPos(this.block.from, 1), to: changes.mapPos(this.block.to, -1) };
      let inserted = this.inserted
        ? { from: changes.mapPos(this.inserted.from, -1), to: changes.mapPos(this.inserted.to, 1) }
        : null;
      changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
        inserted = inserted ? { from: Math.min(inserted.from, fromB), to: Math.max(inserted.to, toB) } : { from: fromB, to: toB };
      });
      this.inserted = inserted;
    }

    fix() {
      const { block, inserted, view } = this;
      this.block = null;
      this.inserted = null;
      if (!block || !inserted || inserted.to <= inserted.from) return;
      const doc = view.state.doc;
      const text = doc.sliceString(inserted.from, inserted.to);
      if (!text.trim() || text.includes("\n")) return;

      const lastLine = doc.lineAt(block.to);
      const firstLine = doc.lineAt(block.from);
      const changes: { from: number; to?: number; insert: string }[] = [];

      // Selected from above, but the browser's caret (below the block) took
      // the text: move it above, as typing on a hardware keyboard would.
      if (this.atTop && inserted.from > block.to) {
        const previous = firstLine.number > 1 ? doc.line(firstLine.number - 1) : null;
        const prefix = previous?.text.trim() ? "\n" : "";
        view.dispatch({
          changes: [
            { from: firstLine.from, insert: `${prefix}${text}\n\n` },
            { from: inserted.from, to: inserted.to, insert: "" },
          ],
          selection: { anchor: firstLine.from + prefix.length + text.length },
          userEvent: "input.type",
          scrollIntoView: true,
        });
        return;
      }

      if (inserted.from === block.to) {
        // Appended to the block's hidden last line.
        changes.push({ from: inserted.from, insert: "\n\n" });
        const next = lastLine.number < doc.lines ? doc.line(lastLine.number + 1) : null;
        if (next?.text.trim()) changes.push({ from: inserted.to, insert: "\n" });
      } else if (inserted.to === block.from) {
        // Typed at the start of the block's first line.
        changes.push({ from: inserted.to, insert: "\n\n" });
        const previous = firstLine.number > 1 ? doc.line(firstLine.number - 1) : null;
        if (previous?.text.trim()) changes.push({ from: inserted.from, insert: "\n" });
      } else if (lastLine.number < doc.lines && doc.lineAt(inserted.from).number === lastLine.number + 1) {
        // On the line right under the block: open a blank line between them,
        // and one under the text if it now touches what follows.
        const line = doc.lineAt(inserted.from);
        changes.push({ from: line.from, insert: "\n" });
        const next = line.number < doc.lines ? doc.line(line.number + 1) : null;
        if (next?.text.trim() && line.text.trim() === text.trim()) changes.push({ from: line.to, insert: "\n" });
      } else if (firstLine.number > 1 && doc.lineAt(inserted.to).number === firstLine.number - 1) {
        // On the line right above it.
        changes.push({ from: doc.lineAt(inserted.to).to, insert: "\n" });
      } else {
        return;
      }

      view.dispatch({ changes, userEvent: "input.type", scrollIntoView: true });
    }
  },
  {
    eventHandlers: {
      compositionstart() {
        const selected = selectedLiveBlock(this.view.state);
        const head = this.view.state.selection.main.head;
        this.block = selected ? { from: selected.from, to: selected.to } : null;
        this.atTop = Boolean(selected && head === selected.from && selected.from !== selected.to);
        this.inserted = null;
      },
      compositionend() {
        if (!this.block) return;
        // CodeMirror applies the composition's last change after this event.
        window.setTimeout(() => this.fix(), 0);
      },
    },
  },
);

/** The kind of pointer that last pressed in an editor (touch is handled on `click`). */
let lastPointerType = "mouse";

/** Blocks a click selects as a whole (apart from the links drawn in them). */
const clickSelectableKinds = new Set<LiveBlock["kind"]>(["table", "callout", "mathBlock", "image", "documentEmbed", "visual"]);

/**
 * What a press inside a rendered block belongs to instead of the block:
 * controls, and links (`data-href`, `data-wiki-target`), which
 * `live-link-open.ts` follows.
 */
const blockOwnTargets = "a, button, input, select, textarea, [data-href], [data-wiki-target]";

/**
 * The rendered block under a pointer, found by its on-screen extent: tables
 * and callouts don't take pointer events, and near their edges the pointer's
 * text position can belong to the line beside them.
 */
function renderedBlockAtPointer(view: EditorView, event: MouseEvent) {
  const content = view.contentDOM.getBoundingClientRect();
  if (event.clientX < content.left || event.clientX > content.right) return null;
  const y = event.clientY - view.documentTop;

  return (
    getLiveBlocks(view.state).find((block) => {
      if (isBlockActive(view.state, block)) return false;
      const top = view.lineBlockAt(block.from).top;
      const bottom = view.lineBlockAt(block.to).bottom;
      return y >= top && y <= bottom;
    }) ?? null
  );
}

/** The rendered element of an inactive block, if it is in the DOM. */
function renderedBlockElement(view: EditorView, block: LiveBlock) {
  for (const element of view.contentDOM.querySelectorAll<HTMLElement>("[data-live-block]")) {
    try {
      if (view.posAtDOM(element) === block.from) return element;
    } catch {
      // Detached mid-update.
    }
  }

  return null;
}

/**
 * The text position under the pointer inside a rendered block. The widgets
 * are `pointer-events: none` (clicks belong to the editor), which also hides
 * them from caret hit-testing, so they take pointer events for the lookup.
 */
function renderedCaretAt(element: HTMLElement, x: number, y: number): Range | null {
  const previous = element.style.pointerEvents;
  element.style.pointerEvents = "auto";
  const descendants = Array.from(element.querySelectorAll<HTMLElement>("*"));
  const saved = descendants.map((node) => node.style.pointerEvents);
  for (const node of descendants) node.style.pointerEvents = "auto";

  try {
    const doc = element.ownerDocument as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    let range: Range | null = null;

    if (typeof doc.caretPositionFromPoint === "function") {
      const position = doc.caretPositionFromPoint(x, y);
      if (position) {
        range = doc.createRange();
        range.setStart(position.offsetNode, position.offset);
      }
    } else if (typeof doc.caretRangeFromPoint === "function") {
      range = doc.caretRangeFromPoint(x, y);
    }

    return range && element.contains(range.startContainer) ? range : null;
  } finally {
    element.style.pointerEvents = previous;
    descendants.forEach((node, index) => {
      node.style.pointerEvents = saved[index];
    });
  }
}

/** The rendered text of `root` before a caret position. */
function renderedTextBefore(root: Node, range: Range) {
  const before = root.ownerDocument!.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString();
}

/**
 * Where rendered text ends in its Markdown source: the rendered characters
 * are found in order in the source, skipping syntax (`**`, `>`, pipes)
 * between them. A character missing nearby (a default callout title, a
 * replaced entity) is skipped rather than searched for to the end.
 */
export function sourceOffsetForRenderedText(source: string, rendered: string) {
  let offset = 0;

  for (const char of rendered) {
    if (/\s/.test(char)) continue;
    const found = source.indexOf(char, offset);
    if (found === -1 || found - offset > 24) continue;
    offset = found + 1;
  }

  return offset;
}

/**
 * Where the `[[…]]` starting at `index` ends (just past `]]`), or -1. The pipe
 * in `[[target|label]]` belongs to the link, not the table: Read mode turns
 * wiki links into plain links before it looks for cells.
 */
function wikiLinkEnd(line: string, index: number) {
  if (line[index] !== "[" || line[index + 1] !== "[") return -1;
  const close = line.indexOf("]]", index + 2);
  return close === -1 ? -1 : close + 2;
}

/** Cell ranges (offsets inside the line, trimmed) of a Markdown table row. */
export function markdownTableCells(line: string) {
  const pipes: number[] = [];
  let inCode = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const wikiEnd = inCode ? -1 : wikiLinkEnd(line, index);
    if (wikiEnd !== -1) {
      index = wikiEnd - 1;
    } else if (char === "\\") {
      index += 1;
    } else if (char === "`") {
      inCode = !inCode;
    } else if (char === "|" && !inCode) {
      pipes.push(index);
    }
  }

  // Cells lie between consecutive edges; outer pipes are optional.
  const leading = pipes.length > 0 && line.slice(0, pipes[0]).trim() === "";
  const trailing = pipes.length > 0 && line.slice(pipes[pipes.length - 1] + 1).trim() === "";
  const edges = leading ? [...pipes] : [-1, ...pipes];
  if (!trailing) edges.push(line.length);
  const cells: Array<{ from: number; to: number }> = [];

  for (let index = 0; index + 1 < edges.length; index += 1) {
    let from = edges[index] + 1;
    let to = edges[index + 1];
    while (from < to && line[from] === " ") from += 1;
    while (to > from && line[to - 1] === " ") to -= 1;
    cells.push({ from, to });
  }

  return cells;
}

/**
 * The source position a double-click on a rendered block should reveal its
 * Markdown at: the clicked table cell, or the clicked text in a callout,
 * instead of the block's first character. Null when the point can't be
 * mapped (padding, math), so the caller keeps its default.
 */
function sourcePositionAtPointer(view: EditorView, block: LiveBlock, event: MouseEvent): number | null {
  if (block.kind !== "table" && block.kind !== "callout") return null;
  const element = renderedBlockElement(view, block);
  if (!element) return null;
  const caret = renderedCaretAt(element, event.clientX, event.clientY);
  const doc = view.state.doc;

  if (block.kind === "table") {
    const cell = (caret?.startContainer.parentElement ?? null)?.closest("th, td");
    const row = cell?.closest("tr");
    if (!cell || !row || !caret) return null;
    const rows = Array.from(element.querySelectorAll("tr"));
    const rowIndex = rows.indexOf(row);
    const columnIndex = Array.from(row.children).indexOf(cell);
    // Rendered row 0 is the header; the source has the delimiter row next.
    const lineNumber = doc.lineAt(block.from).number + (rowIndex === 0 ? 0 : rowIndex + 1);
    if (rowIndex < 0 || lineNumber > doc.lineAt(block.to).number) return null;
    const line = doc.line(lineNumber);
    const range = markdownTableCells(line.text)[columnIndex];
    if (!range) return line.to;
    const text = line.text.slice(range.from, range.to);
    return line.from + range.from + sourceOffsetForRenderedText(text, renderedTextBefore(cell, caret));
  }

  if (!caret) return null;
  const markdown = element.querySelector(".callout") ?? element;
  const source = doc.sliceString(block.from, block.to);
  // The title line's `> [!type]` marker has no rendered text; start after it.
  const marker = source.match(/^>\s?\[![^\]\s]+\][+-]?\s*/)?.[0].length ?? 0;
  const offset = marker + sourceOffsetForRenderedText(source.slice(marker), renderedTextBefore(markdown, caret));
  return Math.min(block.to, block.from + offset);
}

/** Reveals a block's Markdown on double-click, with the caret where it was clicked. */
function revealBlockAtPointer(view: EditorView, block: LiveBlock, event: MouseEvent) {
  const fallback = block.kind === "image" ? block.to : block.from;
  const position = sourcePositionAtPointer(view, block, event) ?? fallback;

  view.dispatch({
    effects: revealLiveSource.of(block.from),
    selection: EditorSelection.cursor(position),
    scrollIntoView: true,
    userEvent: "select.pointer",
  });
}

/**
 * Open/closed state of foldable callouts (`> [!note]-`) the reader toggled,
 * by source, so a widget rebuilt for an unrelated reason keeps it. Like Read
 * mode, folding is a view state: the `+`/`-` in the Markdown is unchanged.
 */
const calloutFoldState = new Map<string, boolean>();

function rememberCalloutFold(source: string, open: boolean) {
  calloutFoldState.delete(source);
  calloutFoldState.set(source, open);
  if (calloutFoldState.size > 300) {
    calloutFoldState.delete(calloutFoldState.keys().next().value!);
  }
}

/** The `<details>` of a foldable callout whose title is under the pointer. */
function calloutFoldAtPointer(view: EditorView, block: LiveBlock, event: MouseEvent) {
  if (block.kind !== "callout") return null;
  const summary = renderedBlockElement(view, block)?.querySelector("summary");
  if (!summary) return null;
  const rect = summary.getBoundingClientRect();
  const inside =
    event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
  return inside ? (summary.parentElement as HTMLDetailsElement) : null;
}

const liveObjectMouseHandlers = EditorView.domEventHandlers({
  /**
   * A click on a rendered table, callout, math block, image or embed selects
   * it with the caret on its bottom edge, so typing or Enter continues below
   * it (never on the blank line beside it, where text would merge into it).
   * The second press of a double-click shows its source, before CodeMirror's
   * word selection can select a character of it.
   */
  pointerdown(event) {
    lastPointerType = event.pointerType;
    return false;
  },
  mousedown(event, view) {
    // A tap's compatibility mousedown: the `click` handler below has it.
    if (lastPointerType === "touch") {
      return false;
    }

    if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
      return false;
    }

    const target = event.target;

    if (
      !(target instanceof Element) ||
      target.closest(`${blockOwnTargets}, .cm-tooltip, .vault-block-handle`)
    ) {
      return false;
    }

    const block = renderedBlockAtPointer(view, event);

    if (!block || !clickSelectableKinds.has(block.kind)) {
      return false;
    }

    event.preventDefault();
    const fold = calloutFoldAtPointer(view, block, event);

    if (fold) {
      // A folded callout's title toggles it, as in Read mode. The second
      // press of a double-click does nothing, so it reads as one toggle.
      if (event.detail < 2) {
        fold.open = !fold.open;
        rememberCalloutFold(block.source, fold.open);
        view.requestMeasure();
      }
      return true;
    }

    if (event.detail >= 2) {
      revealBlockAtPointer(view, block, event);
    } else {
      view.dispatch({ selection: EditorSelection.cursor(block.to), userEvent: "select.pointer" });
    }

    view.focus();
    return true;
  },
  /**
   * A tap on a phone: the browser places its own caret from the touch (on the
   * line beside the block), which `mousedown` can't prevent, and a phone
   * keyboard types through composition, which the typing guard above can't
   * redirect. So, as in Notion, a tapped table, callout, math block, image or
   * embed is selected with the keyboard put away: there is nothing in it to
   * type into, and text can't land glued against it. Tapping text again types.
   */
  click(event, view) {
    if ((event as PointerEvent).pointerType !== "touch") {
      return false;
    }

    const target = event.target;

    if (!(target instanceof Element) || target.closest(`${blockOwnTargets}, .cm-tooltip`)) {
      return false;
    }

    const block = renderedBlockAtPointer(view, event);

    if (!block || !clickSelectableKinds.has(block.kind)) {
      return false;
    }

    event.preventDefault();
    const fold = calloutFoldAtPointer(view, block, event);

    if (fold) {
      fold.open = !fold.open;
      rememberCalloutFold(block.source, fold.open);
      view.requestMeasure();
      return true;
    }

    view.dispatch({ selection: EditorSelection.cursor(block.to), userEvent: "select.pointer" });
    view.contentDOM.blur();
    return true;
  },
  dblclick(event, view) {
    const target = event.target;

    if (!(target instanceof Element) || target.closest(blockOwnTargets)) {
      return false;
    }

    // Rendered callouts and tables are `pointer-events: none`, so the event
    // lands on the content behind them; the coordinates still name the block.
    const element = target.closest<HTMLElement>("[data-live-block]");
    const position =
      element && view.contentDOM.contains(element)
        ? view.posAtDOM(element)
        : view.posAtCoords({ x: event.clientX, y: event.clientY });

    if (position === null) {
      return false;
    }

    const block = getLiveBlocks(view.state).find(
      (candidate) =>
        position >= candidate.from &&
        position <= candidate.to &&
        !isBlockActive(view.state, candidate),
    );

    if (!block) {
      return false;
    }

    event.preventDefault();
    if (calloutFoldAtPointer(view, block, event)) return true;
    revealBlockAtPointer(view, block, event);
    view.focus();
    return true;
  },
});

/**
 * Marks selected blocks (`vault-cm-live-object-selected`) and tells the editor
 * root whether the caret is "on" an object, so the caret line is hidden while
 * the ring stands in for it. Classes only: no layout changes, and CodeMirror
 * ignores DOM changes inside widgets.
 */
const liveObjectSelectionPlugin = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      this.schedule();
    }

    update(update: ViewUpdate) {
      if (
        update.selectionSet ||
        update.docChanged ||
        update.viewportChanged ||
        update.focusChanged ||
        update.startState.field(liveRevealField, false) !==
          update.state.field(liveRevealField, false)
      ) {
        this.schedule();
      }
    }

    schedule() {
      this.view.requestMeasure({
        key: this,
        read: () => null,
        write: () => this.apply(),
      });
    }

    apply() {
      const { view } = this;
      const state = view.state;
      const blocks = getLiveBlocks(state).filter((block) => !isBlockActive(state, block));
      const selected = new Set<number>();

      for (const range of caretPlaced(state) ? state.selection.ranges : []) {
        for (const block of blocks) {
          const covered = range.empty
            ? range.head === block.from || range.head === block.to
            : range.from <= block.from && range.to >= block.to;

          if (covered) selected.add(block.from);
        }
      }

      for (const element of view.contentDOM.querySelectorAll<HTMLElement>("[data-live-block]")) {
        let position = -1;

        try {
          position = view.posAtDOM(element);
        } catch {
          // Detached mid-update; the next pass will catch it.
        }

        element.classList.toggle("vault-cm-live-object-selected", selected.has(position));
      }

      const caretOnObject =
        state.selection.main.empty && selected.size > 0;
      view.dom.classList.toggle("vault-cm-object-caret", caretOnObject);
    }

    destroy() {
      this.view.dom.classList.remove("vault-cm-object-caret");
    }
  },
);

function getLiveBlockSpec(block: LiveBlock): LiveBlockSpecForEditor {
  const spec = liveBlockSpecs.find((candidate) => candidate.id === block.kind);

  if (!spec) {
    throw new Error(`No live block spec registered for ${block.kind}`);
  }

  return spec;
}

function getAssetGroupLineDecoration(kind: LiveAssetGroupLineKind) {
  if (kind === "first") {
    return assetGroupFirstLine;
  }

  if (kind === "last") {
    return assetGroupLastLine;
  }

  if (kind === "single") {
    return assetGroupSingleLine;
  }

  return assetGroupMiddleLine;
}

class AssetGroupBlockWidget extends WidgetType {
  constructor(
    private readonly block: LiveAssetGroupBlock,
    private readonly options: LiveBlockOptions,
  ) {
    super();
  }

  eq(widget: AssetGroupBlockWidget) {
    return (
      widget.block.source === this.block.source &&
      widget.options.assetLinks === this.options.assetLinks &&
      widget.options.onConfigureAssetGroup === this.options.onConfigureAssetGroup
    );
  }

  toDOM() {
    const figure = document.createElement("figure");
    figure.className = [
      getAssetGroupClassName(this.block.attributes),
      "vault-cm-asset-group-rendered",
    ].join(" ");
    applyStableBlockWidgetSpacing(figure);
    figure.dataset.liveBlock = "assetGroup";

    const configureButton = document.createElement("button");
    configureButton.className = "vault-cm-asset-group-configure";
    configureButton.type = "button";
    configureButton.setAttribute("aria-label", "Configure asset group");
    configureButton.title = "Configure asset group";
    configureButton.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>';
    configureButton.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    configureButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.options.onConfigureAssetGroup?.({
        from: this.block.from,
        to: this.block.to,
        startLine: this.block.startLine,
        endLine: this.block.endLine,
        source: this.block.source,
        attributes: this.block.attributes,
        childCount: this.block.children.length,
      });
    });

    const grid = document.createElement("div");
    grid.className = "vault-asset-group-grid";

    for (const child of this.block.children) {
      const item = document.createElement("div");
      item.className = "vault-asset-group-item";
      const asset = this.options.assetLinks[child.assetId];

      if (!asset) {
        item.append(createMissingAssetCard(child.parsed.label));
        grid.append(item);
        continue;
      }

      if (asset.kind !== "image") {
        item.append(createAssetFileCard(asset, child.parsed.label));
        grid.append(item);
        continue;
      }

      const imageFigure = document.createElement("figure");
      imageFigure.className = getAssetEmbedClassName(
        child.parsed.attributes,
        "vault-asset-embed vault-asset-embed--image",
      );
      const imageStyle = getAssetEmbedStyle(child.parsed.attributes);

      if (imageStyle) {
        imageFigure.setAttribute("style", imageStyle);
      }

      const frame = document.createElement("span");
      frame.className = "vault-md-image-frame";

      const image = document.createElement("img");
      image.className = "vault-md-img vault-asset-embed-image";
      image.src = asset.displayUrl ?? asset.url;
      // A display copy that fails (storage hiccup) falls back to the original.
      image.addEventListener("error", () => {
        if (image.src !== new URL(asset.url, window.location.href).href) image.src = asset.url;
      }, { once: true });
      image.alt =
        child.parsed.attributes.alt ||
        asset.altText ||
        child.parsed.label ||
        asset.displayName;
      image.loading = "lazy";
      image.decoding = "async";
      image.addEventListener(
        "error",
        () => {
          frame.dataset.imageState = "error";
        },
        { once: true },
      );

      const fallback = document.createElement("figcaption");
      fallback.className = "vault-md-image-fallback";
      fallback.textContent = "Image unavailable";

      frame.append(image, fallback);
      imageFigure.append(frame);

      if (child.parsed.attributes.caption) {
        const caption = document.createElement("figcaption");
        caption.className = "vault-asset-embed-caption";
        caption.textContent = child.parsed.attributes.caption;
        imageFigure.append(caption);
      }

      item.append(imageFigure);
      grid.append(item);
    }

    figure.append(configureButton, grid);

    if (this.block.attributes.caption) {
      const caption = document.createElement("figcaption");
      caption.className = "vault-asset-group-caption";
      caption.textContent = this.block.attributes.caption;
      figure.append(caption);
    }

    return figure;
  }

  ignoreEvent(event: Event) {
    const target = event.target;

    return target instanceof Element
      ? Boolean(target.closest(".vault-cm-asset-group-configure"))
      : false;
  }
}

class CalloutBlockWidget extends WidgetType {
  private root: Root | null = null;
  private releaseHeight: (() => void) | null = null;

  get estimatedHeight() {
    return knownBlockHeight(liveBlockHeightKey(this.block));
  }

  constructor(
    private readonly block: LiveCalloutBlock,
    private readonly options: LiveBlockOptions,
  ) {
    super();
  }

  eq(widget: CalloutBlockWidget) {
    return (
      widget.block.source === this.block.source &&
      widget.options.assetLinks === this.options.assetLinks &&
      widget.options.wikiLinks === this.options.wikiLinks
    );
  }

  toDOM(view: EditorView) {
    const container = document.createElement("div");
    container.className = "vault-cm-callout-rendered";
    applyStableBlockWidgetSpacing(container);
    container.dataset.liveBlock = "callout";
    this.root = createRoot(container);
    this.releaseHeight = holdWidgetHeight(container, liveBlockHeightKey(this.block), view);
    this.root.render(
      createElement(MarkdownDocument, {
        markdown: this.block.source,
        assetLinks: this.options.assetLinks,
        wikiLinks: this.options.wikiLinks,
        contained: false,
        disableLinks: true,
        className: "vault-cm-callout-rendered-markdown",
      }),
    );

    // Reapply a fold the reader toggled once React has rendered the callout.
    const open = calloutFoldState.get(this.block.source);
    if (open !== undefined) {
      const apply = () => {
        const details = container.querySelector("details");
        if (!details) return false;
        details.open = open;
        return true;
      };
      const observer = new MutationObserver(() => {
        if (apply()) observer.disconnect();
      });
      observer.observe(container, { childList: true, subtree: true });
      window.setTimeout(() => observer.disconnect(), 2000);
    }

    return container;
  }

  destroy() {
    this.releaseHeight?.();
    this.releaseHeight = null;
    const root = this.root;
    this.root = null;

    if (root) {
      window.setTimeout(() => root.unmount(), 0);
    }
  }

  ignoreEvent() {
    return false;
  }
}

class DocumentEmbedBlockWidget extends WidgetType {
  private root: Root | null = null;
  private releaseHeight: (() => void) | null = null;

  get estimatedHeight() {
    return knownBlockHeight(liveBlockHeightKey(this.block));
  }

  constructor(
    private readonly block: LiveDocumentEmbedBlock,
    private readonly options: LiveBlockOptions,
  ) {
    super();
  }

  eq(widget: DocumentEmbedBlockWidget) {
    return (
      widget.block.source === this.block.source &&
      widget.options.assetLinks === this.options.assetLinks &&
      widget.options.wikiLinks === this.options.wikiLinks
    );
  }

  toDOM(view: EditorView) {
    const container = document.createElement("div");
    container.className = "vault-cm-document-embed-preview";
    applyStableBlockWidgetSpacing(container);
    container.dataset.liveBlock = "documentEmbed";
    this.root = createRoot(container);
    this.releaseHeight = holdWidgetHeight(container, liveBlockHeightKey(this.block), view);
    this.root.render(
      createElement(MarkdownDocument, {
        markdown: this.block.source,
        assetLinks: this.options.assetLinks,
        wikiLinks: this.options.wikiLinks,
        contained: false,
        // Links are drawn as text that says where it goes; the editor follows
        // a click on one itself (`live-link-open.ts`), as in tables and callouts.
        disableLinks: true,
        className: "vault-cm-document-embed-markdown",
      }),
    );

    return container;
  }

  destroy() {
    this.releaseHeight?.();
    this.releaseHeight = null;
    const root = this.root;
    this.root = null;

    if (root) {
      window.setTimeout(() => root.unmount(), 0);
    }
  }

  ignoreEvent() {
    return false;
  }
}

class TableBlockWidget extends WidgetType {
  private root: Root | null = null;
  private releaseHeight: (() => void) | null = null;

  get estimatedHeight() {
    return knownBlockHeight(liveBlockHeightKey(this.block));
  }

  constructor(
    private readonly block: LiveTableBlock,
    private readonly options: LiveBlockOptions,
  ) {
    super();
  }

  eq(widget: TableBlockWidget) {
    return (
      widget.block.source === this.block.source &&
      widget.options.assetLinks === this.options.assetLinks &&
      widget.options.wikiLinks === this.options.wikiLinks
    );
  }

  toDOM(view: EditorView) {
    const container = document.createElement("div");
    container.className = "vault-cm-table-rendered";
    applyStableBlockWidgetSpacing(container);
    container.dataset.liveBlock = "table";
    this.root = createRoot(container);
    this.releaseHeight = holdWidgetHeight(container, liveBlockHeightKey(this.block), view);
    this.root.render(
      createElement(MarkdownDocument, {
        markdown: this.block.source,
        assetLinks: this.options.assetLinks,
        wikiLinks: this.options.wikiLinks,
        contained: false,
        disableLinks: true,
        className: "vault-cm-table-rendered-markdown",
      }),
    );

    return container;
  }

  destroy() {
    this.releaseHeight?.();
    this.releaseHeight = null;
    const root = this.root;
    this.root = null;

    if (root) {
      window.setTimeout(() => root.unmount(), 0);
    }
  }

  ignoreEvent() {
    return false;
  }
}

class MathBlockWidget extends WidgetType {
  private root: Root | null = null;
  private releaseHeight: (() => void) | null = null;

  get estimatedHeight() {
    return knownBlockHeight(liveBlockHeightKey(this.block));
  }

  constructor(
    private readonly block: LiveMathBlock,
    private readonly options: LiveBlockOptions,
  ) {
    super();
  }

  eq(widget: MathBlockWidget) {
    return (
      widget.block.source === this.block.source &&
      widget.options.assetLinks === this.options.assetLinks &&
      widget.options.wikiLinks === this.options.wikiLinks
    );
  }

  toDOM(view: EditorView) {
    const container = document.createElement("div");
    container.className = "vault-cm-math-rendered";
    applyStableBlockWidgetSpacing(container);
    container.dataset.liveBlock = "mathBlock";
    this.root = createRoot(container);
    this.releaseHeight = holdWidgetHeight(container, liveBlockHeightKey(this.block), view);
    this.root.render(
      createElement(MarkdownDocument, {
        markdown: this.block.source,
        assetLinks: this.options.assetLinks,
        wikiLinks: this.options.wikiLinks,
        contained: false,
        disableLinks: true,
        className: "vault-cm-math-rendered-markdown",
      }),
    );

    return container;
  }

  destroy() {
    this.releaseHeight?.();
    this.releaseHeight = null;
    const root = this.root;
    this.root = null;

    if (root) {
      window.setTimeout(() => root.unmount(), 0);
    }
  }

  ignoreEvent() {
    return false;
  }
}

/** Each drawn visual's React root and height hold, by its DOM (see `extensionBlockMounts`). */
const visualBlockMounts = new WeakMap<HTMLElement, { root: Root; releaseHeight: () => void }>();

/**
 * A drawn fence. A picture takes no pointer events: WebKit gives the page none
 * from inside a script-free frame, so clicks go to the editor, which finds the
 * block by its place on screen. A visual running a script keeps its clicks and
 * has a button for its source.
 */
class VisualBlockWidget extends WidgetType {
  constructor(
    private readonly block: LiveVisualBlock,
    private readonly options: LiveBlockOptions,
    /** Drawn under the fence's open source. */
    private readonly preview = false,
  ) {
    super();
  }

  get estimatedHeight() {
    return knownBlockHeight(liveBlockHeightKey(this.block));
  }

  eq(widget: VisualBlockWidget) {
    return (
      widget.preview === this.preview &&
      widget.block.fence.name === this.block.fence.name &&
      widget.block.body === this.block.body &&
      widget.options.runScripts === this.options.runScripts &&
      widget.options.extensions === this.options.extensions
    );
  }

  toDOM(view: EditorView) {
    const container = document.createElement("div");
    container.className = this.preview ? "vault-cm-visual-rendered vault-cm-visual-preview" : "vault-cm-visual-rendered";
    container.contentEditable = "false";
    applyStableBlockWidgetSpacing(container, this.preview ? "0.5rem" : "0");
    // The preview belongs to its source; only the drawn block is an object.
    if (!this.preview) container.dataset.liveBlock = "visual";
    visualBlockMounts.set(container, {
      root: createRoot(container),
      releaseHeight: holdWidgetHeight(container, liveBlockHeightKey(this.block), view),
    });
    this.render(container, view);
    return container;
  }

  /** Typing in the open source redraws in the same frame instead of a new one. */
  updateDOM(dom: HTMLElement, view: EditorView, from?: WidgetType) {
    if (!(from instanceof VisualBlockWidget) || !visualBlockMounts.has(dom)) return false;
    if (!this.preview || !from.preview || from.block.fence.name !== this.block.fence.name) return false;
    this.render(dom, view);
    return true;
  }

  private render(container: HTMLElement, view: EditorView) {
    const { fence, body } = this.block;
    visualBlockMounts.get(container)?.root.render(
      fence.owner === null
        ? createElement(VisualBlock, {
            kind: fence.name,
            source: body,
            scripts: this.options.runScripts ? "run" : "ask",
            showSource: !this.preview,
            onEditSource: this.preview
              ? undefined
              : () => {
                  const from = view.posAtDOM(container);
                  view.dispatch({
                    effects: revealLiveSource.of(from),
                    selection: EditorSelection.cursor(from),
                    scrollIntoView: true,
                  });
                  view.focus();
                },
          })
        : createElement(ExtensionFenceHost, {
            ctx: createRenderContext(this.options.extensions, fence.owner),
            name: fence.name,
            source: body,
            showSource: !this.preview,
          }),
    );
  }

  destroy(dom: HTMLElement) {
    const mount = visualBlockMounts.get(dom);
    if (!mount) return;
    visualBlockMounts.delete(dom);
    mount.releaseHeight();
    window.setTimeout(() => mount.root.unmount(), 0);
  }

  /** Its own buttons work; every other click is the editor's. */
  ignoreEvent(event: Event) {
    return event.target instanceof Element && event.target.closest("button") !== null;
  }
}

/**
 * Each drawn extension block's React root and height hold, kept with its DOM
 * rather than with one widget instance: when a rebuild yields an equal widget,
 * CodeMirror swaps that instance in without calling `toDOM`, so the widget it
 * later hands to `updateDOM` or `destroy` need not be the one that drew the
 * block. Keyed by instance, a block's own edit then found no root, drew the
 * block afresh (losing its state) and left the old one's `editBody` (a
 * pending Undo) pointing at detached DOM.
 */
const extensionBlockMounts = new WeakMap<HTMLElement, { root: Root; releaseHeight: () => void }>();

class ExtensionBlockWidget extends WidgetType {

  get estimatedHeight() {
    return knownBlockHeight(liveBlockHeightKey(this.block));
  }

  constructor(
    private readonly block: LiveExtensionBlock,
    private readonly options: LiveBlockOptions,
  ) {
    super();
  }

  eq(widget: ExtensionBlockWidget) {
    return (
      widget.block.source === this.block.source &&
      widget.block.documentMarkdown === this.block.documentMarkdown &&
      widget.block.body === this.block.body &&
      widget.block.extensionId === this.block.extensionId &&
      widget.options.extensions === this.options.extensions &&
      widget.options.extensionStateStore === this.options.extensionStateStore &&
      widget.options.assetLinks === this.options.assetLinks &&
      widget.options.wikiLinks === this.options.wikiLinks
    );
  }

  toDOM(view: EditorView) {
    const container = document.createElement("div");
    container.className = `vault-cm-extension-block vault-cm-${this.block.name}-rendered`;
    container.contentEditable = "false";
    applyStableBlockWidgetSpacing(container);
    container.dataset.liveBlock = "extensionBlock";

    extensionBlockMounts.set(container, {
      root: createRoot(container),
      releaseHeight: holdWidgetHeight(container, liveBlockHeightKey(this.block), view),
    });
    this.render(container, view);

    return container;
  }

  /**
   * The same block with new text (a widget container's body after an edit, a
   * changed attribute): re-render into the existing React root instead of
   * building a new one, so the component keeps its state (an open dialog, a
   * half-typed search) across its own edits. Only for the same block in the
   * same place; anything else is drawn fresh.
   */
  updateDOM(dom: HTMLElement, view: EditorView, from?: WidgetType) {
    if (!(from instanceof ExtensionBlockWidget) || !extensionBlockMounts.has(dom)) return false;
    const previous = from.block;
    if (
      previous.extensionId !== this.block.extensionId ||
      previous.name !== this.block.name ||
      previous.from !== this.block.from
    ) {
      return false;
    }

    this.render(dom, view);
    return true;
  }

  private render(container: HTMLElement, view: EditorView) {
    const ctx = createRenderContext(this.options.extensions, this.block.extensionId);
    const isContainer = this.block.body !== undefined;
    const host = createElement(ExtensionBlockHost, {
        // Live mode is where blocks are edited, so the widget carries the
        // page's own `canEdit` (Read mode always renders them read-only).
        ctx,
        name: this.block.name,
        attributes: this.block.attributes,
        source: this.block.source,
        documentMarkdown: this.block.documentMarkdown,
        body: isContainer ? this.block.body : null,
        editBody:
          isContainer && ctx.canEdit
            ? (update: (body: string) => string) =>
                editWidgetContainerBody(view, container, this.block.name, update)
            : undefined,
        links: {
          wikiLinks: this.options.wikiLinks,
          assetLinks: this.options.assetLinks,
        },
      });
    const store = this.options.extensionStateStore;
    extensionBlockMounts.get(container)?.root.render(
      store ? createElement(ExtensionStateStoreProvider, { value: store }, host) : host,
    );
  }

  destroy(dom: HTMLElement) {
    const mount = extensionBlockMounts.get(dom);
    if (!mount) return;
    extensionBlockMounts.delete(dom);
    mount.releaseHeight();
    window.setTimeout(() => mount.root.unmount(), 0);
  }

  // Let the embedded React UI handle all interaction so clicks/typing inside
  // the block never fall through to CodeMirror selection handling.
  ignoreEvent() {
    return true;
  }
}

/**
 * A standalone image line, drawn as a block that reserves its height before
 * the picture arrives: an asset's stored pixel size, or the natural size this
 * tab saw last time, sets the frame's aspect ratio, so neither loading nor
 * scrolling it back into view moves the text below.
 */
class ImageBlockWidget extends WidgetType {
  constructor(
    private readonly block: LiveImageBlock,
    private readonly options: LiveBlockOptions,
    /** Drawn under the revealed source line rather than in place of it. */
    private readonly preview = false,
  ) {
    super();
  }

  private get asset() {
    const { image } = this.block;
    return image.variant === "asset" ? this.options.assetLinks[image.parsed.assetId] ?? null : null;
  }

  private get src() {
    const { image } = this.block;

    if (image.variant === "external") {
      return image.src;
    }

    const asset = this.asset;
    return asset ? asset.displayUrl ?? asset.url : "";
  }

  private get heightKey() {
    return `${this.block.source}\u0000${this.src}\u0000${this.preview ? "p" : "b"}\u0000${this.block.listLevel}`;
  }

  eq(widget: ImageBlockWidget) {
    // Compare the one resolution this block shows, not the map's identity:
    // the map is replaced whenever any asset resolves.
    const mine = this.asset;
    const theirs = widget.asset;

    return (
      widget.block.source === this.block.source &&
      widget.block.listLevel === this.block.listLevel &&
      widget.preview === this.preview &&
      widget.src === this.src &&
      (mine?.kind ?? null) === (theirs?.kind ?? null) &&
      (mine?.url ?? null) === (theirs?.url ?? null)
    );
  }

  get estimatedHeight() {
    const known = knownBlockHeight(this.heightKey);
    const { image } = this.block;
    // Off-screen blocks are laid out from this estimate, so a jump to a
    // heading below them lands where the drawn page will put it.
    return known > 0 || image.variant !== "external"
      ? known
      : estimateExternalImageBlockHeight(image.src, this.preview);
  }

  toDOM(view: EditorView) {
    const wrapper = document.createElement("div");
    wrapper.className = this.preview
      ? "vault-cm-image-block vault-cm-image-block-preview"
      : "vault-cm-image-block";

    if (!this.preview) {
      wrapper.dataset.liveBlock = "image";
    }

    // Inside a list item: the item's element places it at the content column.
    if (this.block.listLevel > 0) wrapper.classList.add("vault-cm-list-nested-block");

    const remember = () => {
      const height = wrapper.getBoundingClientRect().height;
      rememberBlockHeight(this.heightKey, height);
      if (wrapper.clientWidth > 0) imageColumnWidth = wrapper.clientWidth;
      view.requestMeasure();
    };
    const { image } = this.block;

    if (image.variant === "external") {
      wrapper.append(this.createImage(image.src, image.src, image.alt, null, remember));
      return wrapper;
    }

    const asset = this.asset;

    if (!asset) {
      wrapper.append(createMissingAssetCard(image.parsed.label));
      return wrapper;
    }

    if (asset.kind !== "image") {
      wrapper.append(createAssetFileCard(asset, image.parsed.label));
      return wrapper;
    }

    const attributes = image.parsed.attributes;
    const figure = document.createElement("figure");
    figure.className = getAssetEmbedClassName(
      attributes,
      "vault-cm-wiki-image-preview vault-asset-embed vault-asset-embed--image",
    );
    const figureStyle = getAssetEmbedStyle(attributes);

    if (figureStyle) {
      figure.setAttribute("style", figureStyle);
    }

    const frameAndImage = this.createImage(
      asset.displayUrl ?? asset.url,
      asset.url,
      attributes.alt || asset.altText || image.parsed.label || asset.displayName,
      asset.width && asset.height ? { width: asset.width, height: asset.height } : null,
      remember,
    );
    figure.append(frameAndImage);

    if (attributes.caption) {
      const caption = document.createElement("figcaption");
      caption.className = "vault-asset-embed-caption";
      caption.textContent = attributes.caption;
      figure.append(caption);
    }

    wrapper.append(figure);
    return wrapper;
  }

  private createImage(
    src: string,
    original: string,
    alt: string,
    storedSize: { width: number; height: number } | null,
    onSettled: () => void,
  ) {
    const frame = document.createElement("span");
    frame.className = "vault-md-image-frame";

    const image = document.createElement("img");
    image.className = "vault-md-img vault-asset-embed-image";
    image.alt = alt;
    image.decoding = "async";
    // CodeMirror already only draws what is near the viewport; lazy loading on
    // top of that only delays the picture the reader scrolled to.
    image.loading = "eager";
    image.draggable = false;

    const size = storedSize ?? knownImageSize(src);

    if (size) {
      image.width = size.width;
      image.height = size.height;
      frame.dataset.sized = "true";
      frame.style.setProperty("--vault-image-ratio", `${size.width} / ${size.height}`);
    }

    image.addEventListener("load", () => {
      rememberImageSize(src, image.naturalWidth, image.naturalHeight);

      if (!frame.dataset.sized && image.naturalWidth > 0) {
        image.width = image.naturalWidth;
        image.height = image.naturalHeight;
        frame.dataset.sized = "true";
        frame.style.setProperty(
          "--vault-image-ratio",
          `${image.naturalWidth} / ${image.naturalHeight}`,
        );
      }

      onSettled();
    });

    let retried = false;
    image.addEventListener("error", () => {
      // A display copy that fails (storage hiccup) falls back to the original.
      if (!retried && original && original !== src) {
        retried = true;
        image.src = original;
        return;
      }

      frame.dataset.imageState = "error";
      onSettled();
    });

    image.src = src;

    const fallback = document.createElement("span");
    fallback.className = "vault-md-image-fallback";
    fallback.textContent = "Image unavailable";

    frame.append(image, fallback);
    return frame;
  }

  ignoreEvent(event: Event) {
    // A file card's Open link works; everything else selects the block.
    return event.target instanceof Element && Boolean(event.target.closest("a"));
  }
}

/** Width image blocks were last drawn at; 0 until one has been measured. */
let imageColumnWidth = 0;
let rootFontSize = 0;

/**
 * Height an external image block will have when drawn: its frame scaled from
 * the natural size this browser saw last time (`imageSizeCache`), or the
 * placeholder frame for an image never seen, plus the block's padding
 * (`.vault-cm-image-block`). Without it CodeMirror counts every off-screen
 * image as one line of text.
 */
function estimateExternalImageBlockHeight(src: string, preview: boolean) {
  if (typeof window === "undefined") return -1;

  if (!rootFontSize) {
    rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  }

  const rem = rootFontSize;
  const viewportWidth = window.innerWidth;

  if (!imageColumnWidth) {
    const content = document.querySelector<HTMLElement>(".vault-markdown-editor-live .cm-line");
    imageColumnWidth = content?.clientWidth ?? 0;
  }

  const columnWidth = imageColumnWidth || Math.min(viewportWidth - 2 * rem, 48 * rem);
  const padding = (preview ? 0.65 : 0.7) * rem;

  return (
    imageFrameHeight({ size: knownImageSize(src), columnWidth, viewportWidth, rem }) + padding
  );
}

class ActiveMathBlockPreviewWidget extends WidgetType {
  constructor(private readonly block: LiveMathBlock) {
    super();
  }

  eq(widget: ActiveMathBlockPreviewWidget) {
    return widget.block.source === this.block.source;
  }

  toDOM() {
    const container = document.createElement("div");
    container.className = "vault-cm-math-active-preview";
    applyStableBlockWidgetSpacing(container, "0.3rem");

    const frame = document.createElement("div");
    frame.className = "vault-cm-math-active-preview-frame";

    const source = getMathPreviewSource(this.block.source);

    if (source) {
      try {
        katex.render(source, frame, {
          displayMode: true,
          output: "html",
          throwOnError: false,
          trust: false,
          strict: "ignore",
        });
      } catch {
        frame.textContent = source;
      }
    }

    container.append(frame);

    return container;
  }

  ignoreEvent() {
    return false;
  }
}

function liveBlockHeightKey(block: LiveBlock) {
  return `${block.kind} ${block.source}`;
}

/**
 * React-rendered block widgets (callouts, tables, math, embeds) fill in a beat
 * after CodeMirror inserts and measures them. Without this, a block scrolling
 * back into view was first measured as an empty, padding-only box and then
 * grew, shifting everything below. Hold the height it had last time until its
 * content has arrived, then let it size itself and remember the new height.
 */
function holdWidgetHeight(container: HTMLElement, key: string, view: EditorView) {
  const known = knownBlockHeight(key);

  if (known > 0) {
    container.style.minHeight = `${known}px`;
  }

  const observer = new ResizeObserver(() => {
    if (!container.isConnected || container.childElementCount === 0) {
      return;
    }

    container.style.minHeight = "";
    rememberBlockHeight(key, container.getBoundingClientRect().height);
    view.requestMeasure();
  });
  observer.observe(container);

  // Content that renders at exactly the held height never resizes the box,
  // so also settle once React has committed.
  const settle = window.setTimeout(() => {
    if (container.isConnected && container.childElementCount > 0) {
      container.style.minHeight = "";
      rememberBlockHeight(key, container.getBoundingClientRect().height);
    }
  }, 250);

  return () => {
    observer.disconnect();
    window.clearTimeout(settle);
  };
}

/**
 * A block widget has no vertical space of its own: the wrapper around it
 * (`live-block-wrappers.ts`) spaces it like any other block, as in Read mode.
 */
function applyStableBlockWidgetSpacing(
  element: HTMLElement,
  paddingBlock = "0",
) {
  element.style.boxSizing = "border-box";
  element.style.marginBlock = "0";
  element.style.paddingBlock = paddingBlock;
}

function getActiveMathBlockPreviewDecorations(
  block: LiveMathBlock,
  _options: LiveBlockOptions,
): RangeLike[] {
  return [
    Decoration.widget({
      block: true,
      side: 1,
      widget: new ActiveMathBlockPreviewWidget(block),
    }).range(block.to),
  ];
}

function getMathPreviewSource(source: string) {
  const trimmed = source.trim();

  if (trimmed.startsWith("$$") && trimmed.endsWith("$$")) {
    return trimmed.slice(2, -2).trim();
  }

  const lines = source.split(/\r?\n/);

  if (lines[0]?.trim().startsWith("$$")) {
    lines.shift();
  }

  if (lines.at(-1)?.trim().endsWith("$$")) {
    lines.pop();
  }

  return lines.join("\n").trim();
}

/** The card for an embed whose asset doesn't resolve (shared with Read mode). */
function createMissingAssetCard(label: string | null) {
  const template = document.createElement("template");
  template.innerHTML = renderMissingAssetEmbedHtml(label);
  return template.content.firstElementChild as HTMLElement;
}

function createAssetFileCard(
  asset: AssetEmbedResolutionMap[string],
  label: string | null,
) {
  const kindLabel = asset.kind === "pdf" ? "PDF" : asset.kind === "video" ? "Video" : "File";
  const card = document.createElement("span");
  card.className = [
    "vault-asset-embed",
    "vault-asset-embed--file",
    `vault-asset-embed--${asset.kind}`,
  ].join(" ");
  card.setAttribute("role", "group");

  const icon = document.createElement("span");
  icon.className = "vault-asset-file-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = kindLabel;

  const body = document.createElement("span");
  body.className = "vault-asset-file-body";

  const title = document.createElement("span");
  title.className = "vault-asset-file-title";
  title.textContent = label || asset.displayName;

  const meta = document.createElement("span");
  meta.className = "vault-asset-file-meta";
  meta.textContent = [kindLabel, formatAssetFileSize(asset.sizeBytes)]
    .filter(Boolean)
    .join(" - ");

  const action = document.createElement("a");
  action.className = "vault-asset-file-action";
  action.href = asset.url;
  action.target = "_blank";
  action.rel = "noreferrer";
  action.textContent = "Open";

  body.append(title, meta);
  card.append(icon, body, action);

  return card;
}

function formatAssetFileSize(sizeBytes: number) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return "";
  }

  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }

  if (sizeBytes < 1024 * 1024) {
    return `${Math.round(sizeBytes / 1024)} KiB`;
  }

  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * Whether a block shows its source. A caret merely *on* a block's edge, or a
 * selection covering it whole, selects it instead (see `liveRevealField`).
 */
export function isBlockActive(state: EditorState, block: Pick<LiveBlock, "from" | "to">) {
  if (isLiveSourceRevealed(state, block.from, block.to)) {
    return true;
  }

  return state.selection.ranges.some((range) => {
    if (range.empty) {
      return range.head > block.from && range.head < block.to;
    }

    // A selection that starts or ends inside the block selects source text.
    return (
      (range.from > block.from && range.from < block.to) ||
      (range.to > block.from && range.to < block.to)
    );
  });
}

// Scans are pure functions of the document and its syntax tree. The reveal
// field, the decoration field, the selection ring and the Live preview pass all
// ask for the same state's blocks within one update, and a selection-only or
// effect-only transaction keeps both, so its state reuses the scan of the state
// before it (performance plan, slice 4). A parser that advances without an
// edit produces a new tree, and so a fresh scan.
const liveBlocksByState = new WeakMap<EditorState, LiveBlock[]>();
const liveBlocksByDoc = new WeakMap<Text, LiveBlockAnalysis>();

/** A document's blocks, and the tree and code ranges they were found with. */
type LiveBlockAnalysis = {
  tree: Tree;
  blocks: LiveBlock[];
  exclusions: SyntaxRange[];
};

function getLiveBlocks(state: EditorState): LiveBlock[] {
  const cached = liveBlocksByState.get(state);

  if (cached) {
    return cached;
  }

  const tree = syntaxTree(state);
  const byDoc = liveBlocksByDoc.get(state.doc);
  let blocks: LiveBlock[];

  if (byDoc?.tree === tree) {
    blocks = byDoc.blocks;
  } else {
    // Makes sure this transaction's edit is recorded, whatever the field order.
    state.field(liveBlockEditField, false);
    const exclusions = getSyntaxExclusionRanges(state);
    const edit = liveBlockEdits.get(state.doc);
    const moved = mapLiveBlocksThroughEdit(edit, exclusions);

    if (moved && edit) {
      blocksMovedFrom.set(moved, edit.previous.blocks);
    }

    blocks = moved ?? scanLiveBlocks(state);
    liveBlocksByDoc.set(state.doc, { tree, blocks, exclusions });
  }

  liveBlocksByState.set(state, blocks);
  return blocks;
}

// ---------------------------------------------------------------------------
// Typing in a paragraph or heading cannot change any block: no line is added
// or removed, and the edited line holds no block syntax before or after. Then
// the blocks of the document before the edit, moved by it, are the blocks of
// the document after it, and the per-keystroke scan of every line is skipped.
// Anything else (a line break, `|`, `$`, `![`, a `>` or `:` line start, an
// edit inside or at the edge of a block or code block, or code blocks that
// moved differently from the text) scans the whole document as before.
// ---------------------------------------------------------------------------

type LiveBlockEdit = {
  previous: LiveBlockAnalysis;
  changes: ChangeSet;
  /** The edited lines, in the document before the edit. */
  editedLines: Array<{ from: number; to: number }>;
};

/** Keyed by the document after the edit; holds no earlier document. */
const liveBlockEdits = new WeakMap<Text, LiveBlockEdit>();
const blocksMovedFrom = new WeakMap<LiveBlock[], LiveBlock[]>();

/**
 * The previous revision's blocks, when `blocks` are those blocks moved by an
 * edit that kept every line and touched no block, code fence or directive
 * syntax (see `isInertLine`). Every line keeps its number and its role, so
 * anything derived per line from the previous revision still holds.
 */
export function liveBlocksMovedFrom(blocks: LiveBlock[]): LiveBlock[] | undefined {
  return blocksMovedFrom.get(blocks);
}

/**
 * Records an edit that might leave every block in place, with the previous
 * document's blocks, for `getLiveBlocks`. Its value is nothing.
 */
export const liveBlockEditField = StateField.define<null>({
  create: () => null,
  update(value, transaction) {
    if (!transaction.docChanged) {
      return value;
    }

    const previous = liveBlocksByDoc.get(transaction.startState.doc);
    const editedLines = previous
      ? editedInertLines(transaction.startState.doc, transaction.newDoc, transaction.changes)
      : null;

    if (previous && editedLines) {
      liveBlockEdits.set(transaction.newDoc, {
        previous,
        changes: transaction.changes,
        editedLines,
      });
    }

    return value;
  },
});

/**
 * A line no block scanner reads as block syntax: it has none of the
 * characters tables, math, images and embeds need, and does not start like a
 * callout, a quote continuation, an asset group, an extension block or
 * container, or a code fence (which the directive scan reads as text).
 */
function isInertLine(text: string) {
  return !/[|$]|!\[/.test(text) && !/^\s*[>:`~]/.test(text);
}

/** The lines an edit changed, if it kept every line and left them all inert. */
function editedInertLines(before: Text, after: Text, changes: ChangeSet) {
  const lines: Array<{ from: number; to: number }> = [];
  let inert = true;

  changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
    if (!inert) {
      return;
    }

    const lineBefore = before.lineAt(fromA);
    const lineAfter = after.lineAt(fromB);
    inert =
      inserted.lines === 1 &&
      toA <= lineBefore.to &&
      isInertLine(lineBefore.text) &&
      isInertLine(lineAfter.text);
    lines.push({ from: lineBefore.from, to: lineBefore.to });
  });

  return inert ? lines : null;
}

function mapLiveBlocksThroughEdit(
  edit: LiveBlockEdit | undefined,
  exclusions: SyntaxRange[],
): LiveBlock[] | null {
  if (!edit) {
    return null;
  }

  const { previous, changes, editedLines } = edit;
  const touches = (from: number, to: number) =>
    editedLines.some((line) => from <= line.to && to >= line.from);
  const touchesBoundary = (position: number) =>
    editedLines.some((line) => position >= line.from && position <= line.to);

  // Code ranges decide which lines every scanner skips: they must be the old
  // ones, moved with the text, with no boundary on an edited line.
  if (
    exclusions.length !== previous.exclusions.length ||
    previous.exclusions.some(
      (range, index) =>
        touchesBoundary(range.from) ||
        touchesBoundary(range.to) ||
        changes.mapPos(range.from) !== exclusions[index].from ||
        changes.mapPos(range.to) !== exclusions[index].to,
    )
  ) {
    return null;
  }

  // An edited block changes its source; an extension block that carries the
  // whole document needs the new one.
  if (
    previous.blocks.some(
      (block) =>
        touches(block.from, block.to) ||
        (block.kind === "extensionBlock" && block.documentMarkdown !== undefined),
    )
  ) {
    return null;
  }

  return previous.blocks.map((block) => {
    const from = changes.mapPos(block.from);

    if (from === block.from) {
      return block;
    }

    const to = changes.mapPos(block.to);

    return block.kind === "assetGroup"
      ? {
          ...block,
          from,
          to,
          children: block.children.map((child) => ({
            ...child,
            from: changes.mapPos(child.from),
            to: changes.mapPos(child.to),
          })),
        }
      : { ...block, from, to };
  });
}

function scanLiveBlocks(state: EditorState): LiveBlock[] {
  const syntaxExclusions = getSyntaxExclusionRanges(state);
  const blocks: LiveBlock[] = [];
  const occupiedRanges: SyntaxRange[] = [...syntaxExclusions];

  for (const spec of [...liveBlockSpecs].sort((a, b) => a.priority - b.priority)) {
    const foundBlocks = spec.scan(state, {
      syntaxExclusions,
      occupiedRanges,
    } satisfies LiveBlockScanContext);

    blocks.push(...foundBlocks);
    occupiedRanges.push(
      ...foundBlocks.map((block) => ({
        from: block.from,
        to: block.to,
      })),
    );
  }

  return blocks.sort((a, b) => a.from - b.from);
}

type ScanLine = { from: number; to: number; text: string };
/** The parts of `Text` the scanners use, with every line read out once. */
type ScanDocument = Pick<Text, "lines" | "sliceString" | "toString"> & {
  line(lineNumber: number): ScanLine;
};

const scanDocumentsByDoc = new WeakMap<Text, ScanDocument>();

/**
 * Each scanner walks every line; `Text.line` descends the document tree for
 * each one. Reading the lines out once per revision makes those walks array
 * lookups.
 */
function getScanDocument(doc: Text): ScanDocument {
  const cached = scanDocumentsByDoc.get(doc);

  if (cached) {
    return cached;
  }

  const lines: ScanLine[] = [];
  let from = 0;

  for (const iterator = doc.iterLines(); !iterator.next().done; ) {
    lines.push({ from, to: from + iterator.value.length, text: iterator.value });
    from += iterator.value.length + 1;
  }

  const scanDocument: ScanDocument = {
    lines: lines.length,
    line: (lineNumber) => {
      const line = lines[lineNumber - 1];

      if (!line) {
        throw new RangeError(`Invalid line number ${lineNumber} in ${lines.length}-line document`);
      }

      return line;
    },
    sliceString: (sliceFrom, sliceTo, lineSep) => doc.sliceString(sliceFrom, sliceTo, lineSep),
    toString: () => doc.toString(),
  };
  scanDocumentsByDoc.set(doc, scanDocument);
  return scanDocument;
}

/**
 * `isInsideSyntaxRange` for a scan that asks once per line: a binary search
 * over the ranges sorted by start, with the furthest end reached so far,
 * instead of a pass over every range for every line. Ranges may overlap (a
 * callout around a fence); the running maximum covers that.
 */
function createRangeLookup(ranges: readonly SyntaxRange[]) {
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  const furthestTo: number[] = [];
  let furthest = -Infinity;

  for (const range of sorted) {
    furthest = Math.max(furthest, range.to);
    furthestTo.push(furthest);
  }

  return (position: number) => {
    let low = 0;
    let high = sorted.length - 1;
    let last = -1;

    while (low <= high) {
      const middle = (low + high) >> 1;

      if (sorted[middle].from <= position) {
        last = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }

    return last >= 0 && furthestTo[last] > position;
  };
}

function getAssetGroupSourceDecorations(
  state: EditorState,
  block: LiveAssetGroupBlock,
) {
  const ranges: RangeLike[] = [];

  for (
    let lineNumber = block.startLine;
    lineNumber <= block.endLine;
    lineNumber += 1
  ) {
    const line = state.doc.line(lineNumber);
    const kind =
      lineNumber === block.startLine && lineNumber === block.endLine
        ? "single"
        : lineNumber === block.startLine
          ? "first"
          : lineNumber === block.endLine
            ? "last"
            : "middle";
    ranges.push(getAssetGroupLineDecoration(kind).range(line.from));
  }

  return ranges;
}

function getLiveAssetGroupBlocks(
  state: EditorState,
  syntaxExclusions = getSyntaxExclusionRanges(state),
): LiveAssetGroupBlock[] {
  const blocks: LiveAssetGroupBlock[] = [];
  const doc = getScanDocument(state.doc);
  const isExcluded = createRangeLookup(syntaxExclusions);
  let openGroup: {
    startLine: number;
    from: number;
    attributes: AssetGroupAttributes;
    children: LiveAssetGroupChild[];
  } | null = null;

  for (let lineNumber = 1; lineNumber <= doc.lines; lineNumber += 1) {
    const line = doc.line(lineNumber);
    const trimmed = line.text.trim();

    if (isExcluded(line.from)) {
      continue;
    }

    if (!openGroup) {
      const fenceMatch = trimmed.match(assetGroupFenceCapturePattern);

      if (fenceMatch) {
        openGroup = {
          startLine: lineNumber,
          from: line.from,
          attributes: parseAssetGroupAttributes(fenceMatch[1]),
          children: [],
        };
      }

      continue;
    }

    const parsedAsset = parseAssetEmbedSource(trimmed);

    if (parsedAsset) {
      openGroup.children.push({
        lineNumber,
        from: line.from,
        to: line.to,
        assetId: parsedAsset.assetId,
        source: trimmed,
        parsed: parsedAsset,
      });
    }

    if (trimmed === ":::") {
      if (openGroup.children.length > 0) {
        blocks.push({
          kind: "assetGroup",
          from: openGroup.from,
          to: line.to,
          startLine: openGroup.startLine,
          endLine: lineNumber,
          source: doc.sliceString(openGroup.from, line.to),
          attributes: openGroup.attributes,
          children: openGroup.children,
        });
      }

      openGroup = null;
    }
  }

  return blocks;
}

function getLiveCalloutBlocks(
  state: EditorState,
  excludedRanges: SyntaxRange[],
): LiveCalloutBlock[] {
  const blocks: LiveCalloutBlock[] = [];
  const doc = getScanDocument(state.doc);
  const isExcluded = createRangeLookup(excludedRanges);
  let lineNumber = 1;

  while (lineNumber <= doc.lines) {
    const line = doc.line(lineNumber);

    if (
      isExcluded(line.from) ||
      !calloutStartPattern.test(line.text)
    ) {
      lineNumber += 1;
      continue;
    }

    let endLineNumber = lineNumber;

    while (
      endLineNumber < doc.lines &&
      /^>\s?/.test(doc.line(endLineNumber + 1).text)
    ) {
      endLineNumber += 1;
    }

    while (
      endLineNumber > lineNumber &&
      /^>\s*$/.test(doc.line(endLineNumber).text)
    ) {
      endLineNumber -= 1;
    }

    const endLine = doc.line(endLineNumber);
    blocks.push({
      kind: "callout",
      from: line.from,
      to: endLine.to,
      startLine: lineNumber,
      endLine: endLineNumber,
      source: doc.sliceString(line.from, endLine.to),
    });
    lineNumber = endLineNumber + 1;
  }

  return blocks;
}

function getLiveDocumentEmbedBlocks(
  state: EditorState,
  excludedRanges: SyntaxRange[],
): LiveDocumentEmbedBlock[] {
  const blocks: LiveDocumentEmbedBlock[] = [];
  const doc = getScanDocument(state.doc);
  const isExcluded = createRangeLookup(excludedRanges);

  for (let lineNumber = 1; lineNumber <= doc.lines; lineNumber += 1) {
    const line = doc.line(lineNumber);

    if (isExcluded(line.from)) {
      continue;
    }

    const source = line.text.trim();

    if (!source || !getWikiDocumentEmbed(source)) {
      continue;
    }

    blocks.push({
      kind: "documentEmbed",
      from: line.from,
      to: line.to,
      startLine: lineNumber,
      endLine: lineNumber,
      source,
    });
  }

  return blocks;
}

function getLiveExtensionBlocks(
  state: EditorState,
  excludedRanges: SyntaxRange[],
): LiveExtensionBlock[] {
  const blocks: LiveExtensionBlock[] = [];
  const doc = getScanDocument(state.doc);
  const isExcluded = createRangeLookup(excludedRanges);
  let documentMarkdown: string | null = null;
  const containerLines = new Set<number>();

  // Widget containers (`syntax.widgetContainers`) replace all their lines,
  // like a multi-line leaf. Unclosed ones stay source: their extent is a guess.
  if (extensionWidgetContainerNames.length > 0) {
    for (const container of scanContainerBlocks(doc.toString(), extensionWidgetContainerNames)) {
      if (!container.closed || isExcluded(container.from)) continue;
      const definition = extensionBlocks.get(container.name.toLowerCase());
      if (!definition) continue;

      for (let line = container.startLine; line <= container.endLine; line += 1) {
        containerLines.add(line);
      }
      blocks.push({
        kind: "extensionBlock",
        from: container.from,
        to: container.to,
        startLine: container.startLine,
        endLine: container.endLine,
        source: doc.line(container.startLine).text.trim(),
        extensionId: definition.extensionId,
        name: definition.name,
        attributes: container.attributes,
        body: container.body.map((line) => line.text).join("\n"),
      });
    }
  }

  for (let lineNumber = 1; lineNumber <= doc.lines; lineNumber += 1) {
    const line = doc.line(lineNumber);

    if (isExcluded(line.from) || containerLines.has(lineNumber)) {
      continue;
    }

    const parsed = parseExtensionBlockLine(line.text);

    if (!parsed) {
      continue;
    }

    blocks.push({
      kind: "extensionBlock",
      documentMarkdown: parsed.includeDocumentSource
        ? (documentMarkdown ??= doc.toString())
        : undefined,
      from: line.from,
      to: line.to,
      startLine: lineNumber,
      endLine: lineNumber,
      ...parsed,
    });
  }

  return containerLines.size > 0 ? blocks.sort((a, b) => a.from - b.from) : blocks;
}

/**
 * Applies a widget container's `editBody`: finds the container where its
 * widget sits now (positions move as others type), hands `update` the body
 * the editor holds, and dispatches only the changed span, so the edit is one
 * undo step and merges with collaborators like typing would.
 */
function editWidgetContainerBody(
  view: EditorView,
  dom: HTMLElement,
  name: string,
  update: (body: string) => string,
) {
  let position: number;
  try {
    position = view.posAtDOM(dom);
  } catch {
    return;
  }

  const doc = view.state.doc;
  const startLine = doc.lineAt(position).number;
  const container = scanContainerBlocks(doc.toString(), [name]).find(
    (candidate) => candidate.startLine === startLine && candidate.closed,
  );
  if (!container) return;

  const bodyFrom = doc.line(container.startLine).to + 1;
  const bodyTo = container.body.length > 0 ? container.body[container.body.length - 1].to : bodyFrom - 1;
  const current = container.body.map((line) => line.text).join("\n");
  const next = update(current);
  if (next === current) return;

  if (container.body.length === 0) {
    view.dispatch({ changes: { from: bodyFrom - 1, insert: `\n${next}` }, userEvent: "input.extension" });
    return;
  }

  let prefix = 0;
  const max = Math.min(current.length, next.length);
  while (prefix < max && current[prefix] === next[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < max - prefix &&
    current[current.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  view.dispatch({
    changes: {
      from: bodyFrom + prefix,
      to: bodyTo - suffix,
      insert: next.slice(prefix, next.length - suffix),
    },
    userEvent: "input.extension",
  });
}

function getLiveTableBlocks(
  state: EditorState,
  excludedRanges: SyntaxRange[],
): LiveTableBlock[] {
  const blocks: LiveTableBlock[] = [];
  const doc = getScanDocument(state.doc);
  const isExcluded = createRangeLookup(excludedRanges);
  let lineNumber = 1;

  while (lineNumber < doc.lines) {
    const headerLine = doc.line(lineNumber);
    const delimiterLine = doc.line(lineNumber + 1);

    if (
      isExcluded(headerLine.from) ||
      isExcluded(delimiterLine.from) ||
      !isPotentialTableRow(headerLine.text) ||
      !isTableDelimiterRow(delimiterLine.text)
    ) {
      lineNumber += 1;
      continue;
    }

    const headerCells = splitTableRow(headerLine.text);
    const delimiterCells = splitTableRow(delimiterLine.text);

    if (
      headerCells.length < 2 ||
      delimiterCells.length < 2 ||
      headerCells.length !== delimiterCells.length
    ) {
      lineNumber += 1;
      continue;
    }

    let endLineNumber = lineNumber + 1;

    while (endLineNumber < doc.lines) {
      const nextLine = doc.line(endLineNumber + 1);

      if (
        isExcluded(nextLine.from) ||
        !isPotentialTableRow(nextLine.text)
      ) {
        break;
      }

      const nextCells = splitTableRow(nextLine.text);

      if (nextCells.length < 2) {
        break;
      }

      endLineNumber += 1;
    }

    const endLine = doc.line(endLineNumber);
    blocks.push({
      kind: "table",
      from: headerLine.from,
      to: endLine.to,
      startLine: lineNumber,
      endLine: endLineNumber,
      source: doc.sliceString(headerLine.from, endLine.to),
    });
    lineNumber = endLineNumber + 1;
  }

  return blocks;
}

/**
 * Top-level fences to draw. One inside a list item or a quote stays source
 * here (Read mode draws it), and so does one not closed or still empty.
 */
function getLiveVisualBlocks(state: EditorState, codeRanges: SyntaxRange[]): LiveVisualBlock[] {
  const blocks: LiveVisualBlock[] = [];

  for (const range of codeRanges) {
    let node: ReturnType<Tree["resolveInner"]> | null = syntaxTree(state).resolveInner(range.from, 1);
    while (node && node.name !== "FencedCode") node = node.parent;
    if (!node || !drawableFencePlace(state, node)) continue;

    const fence = codeFenceAt(state, range.from + 1);
    if (!fence?.closed || fence.from !== range.from || fence.formatError || !fence.source.trim()) continue;
    const drawn = drawnFence(fence.info);
    if (!drawn) continue;

    const opening = state.doc.lineAt(range.from);
    // On a list marker's own line (`- ```svg`) the drawing would hide the marker.
    if (!/^[\s>]*$/.test(fence.prefix) || !/^[\s>]*$/.test(state.doc.sliceString(opening.from, range.from))) continue;

    const closing = state.doc.lineAt(fence.to);
    blocks.push({
      kind: "visual",
      from: opening.from,
      to: closing.to,
      startLine: opening.number,
      endLine: closing.number,
      source: state.doc.sliceString(opening.from, closing.to),
      fence: drawn,
      body: fence.source,
    });
  }

  return blocks;
}

/**
 * A fence Live draws: at the top level, or inside list items and quotes
 * (where Read draws it too). Not inside a callout, whose own widget draws its
 * body.
 */
function drawableFencePlace(state: EditorState, fence: TreeNode): boolean {
  let quote: TreeNode | null = null;
  for (let node = fence.parent; node; node = node.parent) {
    if (node.name === "Document") {
      return !quote || !calloutStartPattern.test(state.doc.lineAt(quote.from).text.trimStart());
    }
    if (node.name === "Blockquote") quote = node;
    else if (node.name !== "ListItem" && node.name !== "BulletList" && node.name !== "OrderedList") return false;
  }
  return false;
}

function getLiveMathBlocks(
  state: EditorState,
  excludedRanges: SyntaxRange[],
): LiveMathBlock[] {
  const blocks: LiveMathBlock[] = [];
  const doc = getScanDocument(state.doc);
  const isExcluded = createRangeLookup(excludedRanges);
  let lineNumber = 1;

  while (lineNumber <= doc.lines) {
    const startLine = doc.line(lineNumber);
    const trimmed = startLine.text.trim();

    if (
      isExcluded(startLine.from) ||
      !trimmed.startsWith("$$")
    ) {
      lineNumber += 1;
      continue;
    }

    if (trimmed.length > 2 && trimmed.endsWith("$$")) {
      blocks.push({
        kind: "mathBlock",
        from: startLine.from,
        to: startLine.to,
        startLine: lineNumber,
        endLine: lineNumber,
        source: startLine.text,
      });
      lineNumber += 1;
      continue;
    }

    let endLineNumber = lineNumber + 1;

    while (endLineNumber <= doc.lines) {
      const endLine = doc.line(endLineNumber);

      if (
        !isExcluded(endLine.from) &&
        endLine.text.trim().endsWith("$$")
      ) {
        blocks.push({
          kind: "mathBlock",
          from: startLine.from,
          to: endLine.to,
          startLine: lineNumber,
          endLine: endLineNumber,
          source: doc.sliceString(startLine.from, endLine.to),
        });
        lineNumber = endLineNumber + 1;
        break;
      }

      endLineNumber += 1;
    }

    if (endLineNumber > doc.lines) {
      lineNumber += 1;
    }
  }

  return blocks;
}

function isPotentialTableRow(text: string) {
  const trimmed = text.trim();

  return trimmed.includes("|") && splitTableRow(trimmed).length >= 2;
}

function isTableDelimiterRow(text: string) {
  const cells = splitTableRow(text);

  if (cells.length < 2) {
    return false;
  }

  // GFM (and so Read mode) takes any run of hyphens: `| - |` is a table too.
  return cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
}

function splitTableRow(text: string) {
  let trimmed = text.trim();

  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }

  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  let escaped = false;

  for (let index = 0; index < trimmed.length; index += 1) {
    const character = trimmed[index];

    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }

    const wikiEnd = wikiLinkEnd(trimmed, index);

    if (wikiEnd !== -1) {
      current += trimmed.slice(index, wikiEnd);
      index = wikiEnd - 1;
      continue;
    }

    if (character === "\\") {
      current += character;
      escaped = true;
      continue;
    }

    if (character === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }

    current += character;
  }

  cells.push(current.trim());

  return cells;
}

function getLiveImageBlocks(
  state: EditorState,
  excludedRanges: SyntaxRange[],
): LiveImageBlock[] {
  const blocks: LiveImageBlock[] = [];
  const doc = getScanDocument(state.doc);
  const isExcluded = createRangeLookup(excludedRanges);

  for (let lineNumber = 1; lineNumber <= doc.lines; lineNumber += 1) {
    const line = doc.line(lineNumber);

    if (!line.text.includes("![") || isExcluded(line.from)) {
      continue;
    }

    const image = parseStandaloneImageLine(line.text);

    if (!image) {
      continue;
    }

    blocks.push({
      kind: "image",
      from: line.from,
      to: line.to,
      startLine: lineNumber,
      endLine: lineNumber,
      source: line.text.trim(),
      image,
      listLevel: /^[ \t]/.test(line.text) ? lineListContext(state, line).levels : 0,
    });
  }

  return blocks;
}

// One walk per syntax tree, like the block scan: selection-only transactions
// keep the tree.
const syntaxExclusionsByTree = new WeakMap<Tree, { doc: Text; ranges: SyntaxRange[] }>();

function getSyntaxExclusionRanges(state: EditorState): SyntaxRange[] {
  const tree = syntaxTree(state);
  const cached = syntaxExclusionsByTree.get(tree);

  if (cached?.doc === state.doc) {
    return cached.ranges;
  }

  const ranges = scanSyntaxExclusionRanges(state);
  syntaxExclusionsByTree.set(tree, { doc: state.doc, ranges });
  return ranges;
}

function scanSyntaxExclusionRanges(state: EditorState): SyntaxRange[] {
  const ranges: SyntaxRange[] = [];

  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === "FencedCode" || node.name === "CodeBlock") {
        ranges.push({
          from: node.from,
          to: node.to,
        });
        // Anything nested (a mounted grammar's tree) is excluded already.
        return false;
      }

      // Inline content holds no code blocks: skipping it is most of the walk.
      return isMarkdownLeafBlock(node.name) ? false : undefined;
    },
  });

  return ranges.sort((a, b) => a.from - b.from);
}

function isInsideSyntaxRange(position: number, ranges: SyntaxRange[]) {
  return ranges.some((range) => position >= range.from && position < range.to);
}

/**
 * Whether `position` lies inside a block Live mode is showing rendered (not
 * as source). False outside Live mode. Tools that anchor to the caret, such as
 * the code toolbar, stay hidden there: the caret's line is hidden, so they
 * would float wherever its stand-in coordinates land (over the side panel).
 */
export function isInsideRenderedLiveBlock(state: EditorState, position: number) {
  if (state.field(liveRevealField, false) === undefined) return false;
  return getLiveBlocks(state).some(
    (block) => position >= block.from && position <= block.to && !isBlockActive(state, block),
  );
}
