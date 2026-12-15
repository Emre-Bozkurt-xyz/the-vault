import {
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { type EditorView } from "@codemirror/view";

import { isInsideExtensionContainer } from "@/lib/extension-host/blocks";
import type { SlashCommandContribution } from "@/lib/extensions/types";

import { getFrontmatterEndLine, isInsideCode } from "./completion-context";
import { type MarkdownFormat } from "./MarkdownToolbar";

/**
 * The primitives the slash menu drives. Both come from `MarkdownEditor`, which
 * owns the editor view and the shared insertion helpers; the source itself is
 * stateless so it can be created once inside the editor's extension memo.
 *
 * - `applyFormat` routes to the same handlers the toolbar and keyboard
 *   shortcuts use, so every slash insertion behaves identically to its toolbar
 *   twin (leading-break handling, cursor placement, collab transactions).
 * - `insertBlock` is the raw block inserter for the few items that have no
 *   `MarkdownFormat` (callout, math), placing `text` on its own line and
 *   optionally seating the cursor at `cursorOffset` within it.
 * - `insertInline` is its mid-sentence twin, for contributions that belong
 *   inside a paragraph rather than beside one.
 */
export type SlashCommandActions = {
  applyFormat: (format: MarkdownFormat) => void;
  /**
   * Named capabilities the editor provides, for contributions that do something
   * other than insert Markdown (`vault.dictionary.newDefinition` creates a
   * document). An item naming a command absent from this map never reaches the
   * menu — see `buildItems`.
   */
  hostCommands?: Record<string, (view: EditorView) => void>;
  insertBlock: (
    view: EditorView,
    text: string,
    cursorOffset: number | null,
  ) => void;
  insertInline: (
    view: EditorView,
    text: string,
    cursorOffset: number | null,
  ) => void;
};

/**
 * An enabled extension's slash item, resolved to a flat client shape by the
 * editor (from the registry's `getSlashCommandContributions`, filtered to the
 * user's enabled extensions). Kept markdown-only: it inserts through one of the
 * shared `insertBlock` / `insertInline` helpers.
 */
export type ExtensionSlashCommand = {
  id: string;
  /** The `/token` shown and filtered. */
  label: string;
  /** Human name shown in the menu. */
  title: string;
  /** Tooltip section, already defaulted to the extension name by the editor. */
  section: string;
  keywords?: string;
  /** The `:::name` this item opens, when it opens one. See `SlashItem`. */
  directive?: string;
  /** A host capability to run instead of inserting Markdown. */
  run?: { command: string };
  insert?: {
    markdown: string | (() => string);
    cursorOffset?: number;
    /** Defaults to `"block"`; see `SlashCommandContribution`. */
    placement?: "block" | "inline";
  };
};

type SlashItem = {
  id: string;
  /** The `/token` (without the slash) shown as the hint and matched first. */
  label: string;
  /** Human label shown as the primary text in the tooltip. */
  detail: string;
  section: string;
  /** Extra terms (besides label/detail) used for filtering. */
  keywords?: string;
  /** CodeMirror completion `type` → `.cm-completionIcon-<type>` glyph (see components.css). */
  iconType?: string;
  /**
   * The directive name this item opens, for items that insert a `:::name` block.
   *
   * Declared rather than sniffed out of the inserted markdown, because an
   * extension may build its insertion from a factory (a calendar mints a fresh
   * id per insert) and calling one merely to read its first line would have side
   * effects. Presence here is also the *only* thing that puts an item in the
   * `:::` menu, so an extension chooses to appear there rather than being
   * conscripted by the shape of its own string.
   */
  directive?: string;
  run: (view: EditorView, actions: SlashCommandActions) => void;
};

/**
 * Per-item CodeMirror completion `type`, styled to a monochrome glyph in
 * `app/styles/components.css`. `type` is presentational only — it does not
 * affect ranking (only `section` did, which is why we don't set it).
 */
const CORE_ICON_TYPES: Record<string, string> = {
  heading1: "vault-heading",
  heading2: "vault-heading",
  heading3: "vault-heading",
  bulletList: "vault-bullet",
  orderedList: "vault-number",
  taskList: "vault-task",
  blockquote: "vault-quote",
  codeFence: "vault-code",
  table: "vault-table",
  callout: "vault-callout",
  math: "vault-math",
  region: "vault-region",
  divider: "vault-divider",
  image: "vault-image",
  assetGroup: "vault-gallery",
  wikiLink: "vault-link",
};

const SECTION_TEXT = "Text";
const SECTION_LISTS = "Lists";
const SECTION_BLOCKS = "Blocks";
const SECTION_INSERT = "Insert";

const SLASH_ITEMS: SlashItem[] = [
  {
    id: "heading1",
    label: "h1",
    detail: "Heading 1",
    section: SECTION_TEXT,
    keywords: "heading title large",
    run: (_view, actions) => actions.applyFormat("heading1"),
  },
  {
    id: "heading2",
    label: "h2",
    detail: "Heading 2",
    section: SECTION_TEXT,
    keywords: "heading subtitle",
    run: (_view, actions) => actions.applyFormat("heading2"),
  },
  {
    id: "heading3",
    label: "h3",
    detail: "Heading 3",
    section: SECTION_TEXT,
    keywords: "heading",
    run: (_view, actions) => actions.applyFormat("heading3"),
  },
  {
    id: "bulletList",
    label: "bullet",
    detail: "Bullet list",
    section: SECTION_LISTS,
    keywords: "unordered ul list dash",
    run: (_view, actions) => actions.applyFormat("bulletList"),
  },
  {
    id: "orderedList",
    label: "number",
    detail: "Numbered list",
    section: SECTION_LISTS,
    keywords: "ordered ol list",
    run: (_view, actions) => actions.applyFormat("orderedList"),
  },
  {
    id: "taskList",
    label: "todo",
    detail: "Task list",
    section: SECTION_LISTS,
    keywords: "task checkbox check tick",
    run: (_view, actions) => actions.applyFormat("taskList"),
  },
  {
    id: "blockquote",
    label: "quote",
    detail: "Quote",
    section: SECTION_BLOCKS,
    keywords: "blockquote citation",
    run: (_view, actions) => actions.applyFormat("blockquote"),
  },
  {
    id: "codeFence",
    label: "code",
    detail: "Code block",
    section: SECTION_BLOCKS,
    keywords: "fence codeblock snippet",
    run: (_view, actions) => actions.applyFormat("codeFence"),
  },
  {
    id: "table",
    label: "table",
    detail: "Table",
    section: SECTION_BLOCKS,
    keywords: "grid rows columns",
    run: (_view, actions) => actions.applyFormat("table"),
  },
  {
    id: "callout",
    label: "callout",
    detail: "Callout",
    section: SECTION_BLOCKS,
    keywords: "note admonition aside info warning",
    run: (view, actions) => {
      const text = "> [!note] Title\n> Content";
      actions.insertBlock(view, text, text.indexOf("Title"));
    },
  },
  {
    id: "math",
    label: "math",
    detail: "Math block",
    section: SECTION_BLOCKS,
    keywords: "latex katex equation formula tex",
    run: (view, actions) => {
      // `$$\n\n$$` — cursor onto the empty middle line (offset 3, past `$$\n`).
      actions.insertBlock(view, "$$\n\n$$", 3);
    },
  },
  {
    id: "svgDrawing",
    label: "svg",
    detail: "SVG drawing",
    section: SECTION_BLOCKS,
    keywords: "chart graph drawing vector picture visual plot",
    run: (_view, actions) => actions.applyFormat("svgDrawing"),
  },
  {
    id: "htmlDrawing",
    label: "html",
    detail: "HTML block",
    section: SECTION_BLOCKS,
    keywords: "render layout card interactive widget visual",
    run: (_view, actions) => actions.applyFormat("htmlDrawing"),
  },
  {
    id: "region",
    label: "region",
    detail: "Foldable region",
    section: SECTION_BLOCKS,
    keywords: "collapsible fold toggle details section",
    run: (_view, actions) => actions.applyFormat("region"),
  },
  {
    id: "divider",
    label: "divider",
    detail: "Divider",
    section: SECTION_BLOCKS,
    keywords: "hr horizontal rule separator line",
    run: (_view, actions) => actions.applyFormat("horizontalRule"),
  },
  {
    id: "image",
    label: "image",
    detail: "Upload image",
    section: SECTION_INSERT,
    keywords: "picture photo asset upload file",
    run: (_view, actions) => actions.applyFormat("imageUpload"),
  },
  {
    id: "assetGroup",
    label: "gallery",
    detail: "Asset group",
    section: SECTION_INSERT,
    keywords: "images grid assets group",
    directive: "assets",
    run: (_view, actions) => actions.applyFormat("assetGroup"),
  },
  {
    id: "wikiLink",
    label: "link",
    detail: "Wiki link",
    section: SECTION_INSERT,
    keywords: "internal document reference backlink",
    run: (view) => insertWikiLinkTrigger(view),
  },
];

/**
 * Flattens the registry's contributions into the shape the menus consume,
 * keeping only the enabled extensions'.
 *
 * Lives here rather than in the editor because it is the one place every field
 * of a contribution has to be carried across: `/def` was silently missing from
 * the menu for exactly that reason — the editor's own copy of this mapping
 * listed the fields by hand and never copied `run`, so the item arrived with
 * nothing to do and was filtered out.
 */
export function toExtensionSlashCommands(
  contributions: Array<
    SlashCommandContribution & {
      sourceExtensionId: string;
      sourceExtensionName: string;
    }
  >,
  enabledExtensionIds: Iterable<string>,
): ExtensionSlashCommand[] {
  const enabled = new Set(enabledExtensionIds);

  return contributions
    .filter((contribution) => enabled.has(contribution.sourceExtensionId))
    .map((entry) => {
      // Spread, so a field added to a contribution reaches the menu without an
      // edit here — the omission that hid `/def`. Only the registry's own
      // bookkeeping fields are dropped.
      const { sourceExtensionId, sourceExtensionName, ...contribution } = entry;
      void sourceExtensionId;

      return {
        ...contribution,
        section: contribution.section ?? sourceExtensionName,
      };
    });
}

/**
 * Options shared by the two menus this module serves. Both draw from one item
 * list so that `/calcblock` and `:::calc` can never insert different things.
 */
export type InsertionMenuOptions = {
  applyFormat: SlashCommandActions["applyFormat"];
  insertBlock: SlashCommandActions["insertBlock"];
  insertInline: SlashCommandActions["insertInline"];
  hostCommands?: SlashCommandActions["hostCommands"];
  /** Slash items from the user's enabled extensions (empty when none). */
  extensionCommands?: ExtensionSlashCommand[];
};

function toActions(options: InsertionMenuOptions): SlashCommandActions {
  return {
    applyFormat: options.applyFormat,
    insertBlock: options.insertBlock,
    insertInline: options.insertInline,
    hostCommands: options.hostCommands,
  };
}

function buildItems(options: InsertionMenuOptions): SlashItem[] {
  // Core items first, then extension items — declaration order is the tie-break
  // CodeMirror falls back to when the query is empty or scores are equal.
  return [
    ...SLASH_ITEMS.map((item) => ({
      ...item,
      iconType: CORE_ICON_TYPES[item.id] ?? "vault-block",
    })),
    // A `run` item is dropped when the host has no such capability, so an
    // extension can advertise `/def` without the editor having to pretend it
    // works everywhere a document is rendered.
    ...(options.extensionCommands ?? [])
      .filter((command) =>
        command.run
          ? Boolean(options.hostCommands?.[command.run.command])
          : Boolean(command.insert),
      )
      .map(toExtensionItem),
  ];
}

// The slash items this browser used last, most recent first: they lead an
// empty `/` menu and get a nudge among close matches. Per browser, like a
// remembered tab; a convenience that is fine to lose.
const recentSlashKey = "vault.slash-recent";
const recentSlashMax = 6;

export function readRecentSlashItems(): string[] {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(recentSlashKey) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string").slice(0, recentSlashMax)
      : [];
  } catch {
    return [];
  }
}

export function rememberSlashItem(id: string) {
  try {
    const next = [id, ...readRecentSlashItems().filter((recent) => recent !== id)].slice(0, recentSlashMax);
    globalThis.localStorage?.setItem(recentSlashKey, JSON.stringify(next));
  } catch {
    // Storage blocked: the menu keeps its usual order.
  }
}

/** Ranking boost for a slash item: high for recent ones on an empty query, a nudge otherwise. */
export function recentSlashBoost(id: string, recent: readonly string[], emptyQuery: boolean): number {
  const index = recent.indexOf(id);
  if (index < 0) return 0;
  return emptyQuery ? 90 - index * 5 : 6 - index;
}

/**
 * Slash menu completion source. Registered alongside the html/wiki-link/asset
 * sources in the editor's `autocompletion({ override })`. Returns null (so the
 * tooltip never opens) unless a `/query` sits at the cursor at a line start or
 * after whitespace, outside frontmatter and code.
 */
export function createSlashCommandCompletionSource(
  options: InsertionMenuOptions,
): CompletionSource {
  const actions = toActions(options);
  const items = buildItems(options);

  return (context: CompletionContext): CompletionResult | null => {
    const slash = findSlashQuery(context.state, context.pos);

    if (!slash) {
      return null;
    }

    const line = context.state.doc.lineAt(context.pos);

    if (line.number <= getFrontmatterEndLine(context.state.doc)) {
      return null;
    }

    if (isInsideCode(context.state, slash.from)) {
      return null;
    }

    const recent = readRecentSlashItems();

    return {
      // `from` sits just after the slash, so CodeMirror filters the typed query
      // (not the leading `/`) against each option's label natively — which keeps
      // selection, Enter/Tab acceptance, and match highlighting working the way
      // they do for the wiki-link and asset sources. `validFor` re-filters as
      // the user types and closes the menu once a non-word char (e.g. a space)
      // ends the query.
      from: slash.from + 1,
      to: context.pos,
      // The empty menu's list is only good while nothing is typed: its
      // ranking differs (see `boost` below), so the first letter asks again.
      validFor: context.pos === slash.from + 1 ? /^$/ : /^[\w-]*$/,
      options: items.map((item) => {
        const completion = toCompletion(item, actions);
        const emptyQuery = context.pos === slash.from + 1;
        // With nothing typed every score ties, so the keyword offset would
        // reorder the menu: there it keeps declaration order (and recents).
        const boost = clampBoost(
          (emptyQuery ? 0 : (completion.boost ?? 0)) + recentSlashBoost(item.id, recent, emptyQuery),
        );
        return { ...completion, boost };
      }),
    };
  };
}

function clampBoost(value: number) {
  return Math.max(-99, Math.min(99, value));
}

/**
 * `:::` menu completion source. The same items the slash menu offers, narrowed
 * to those that open a directive block and reached by typing the fence itself —
 * `:::cal` finds the calc block the same way `/calc` does, and inserts exactly
 * the same markdown, because it runs exactly the same item.
 *
 * Triggers only on a line whose entire content so far is `:::` plus an optional
 * partial name: a directive fence is line-level, so `:::` mid-sentence is prose.
 */
export function createDirectiveCompletionSource(
  options: InsertionMenuOptions,
): CompletionSource {
  const actions = toActions(options);
  const items = buildItems(options).filter((item) => item.directive);

  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const beforeCursor = context.state.sliceDoc(line.from, context.pos);

    if (!/^:::[A-Za-z][\w-]*$|^:::$/.test(beforeCursor)) {
      return null;
    }

    if (line.number <= getFrontmatterEndLine(context.state.doc)) {
      return null;
    }

    if (isInsideCode(context.state, line.from)) {
      return null;
    }

    // Below an open container (`:::calc`), a `:::` is how you *close* the
    // block — and the menu's own Enter key would turn that into a nested one.
    // Suppressing it here is what makes the fence safe to type.
    if (isInsideExtensionContainer(context.state.doc.toString(), line.number)) {
      return null;
    }

    return {
      // Just past the `:::`, so the typed name filters natively and the fence
      // stays put while the menu is open.
      from: line.from + 3,
      to: context.pos,
      validFor: /^[\w-]*$/,
      options: items.map((item) => toDirectiveCompletion(item, actions)),
    };
  };
}

function toExtensionItem(command: ExtensionSlashCommand): SlashItem {
  return {
    id: command.id,
    label: command.label,
    detail: command.title,
    section: command.section,
    keywords: command.keywords,
    directive: command.directive,
    iconType: "vault-extension",
    run: (view, actions) => {
      const hostCommand = command.run;

      if (hostCommand) {
        actions.hostCommands?.[hostCommand.command]?.(view);
        return;
      }

      if (!command.insert) {
        return;
      }

      const markdown =
        typeof command.insert.markdown === "function"
          ? command.insert.markdown()
          : command.insert.markdown;
      const insert =
        command.insert.placement === "inline"
          ? actions.insertInline
          : actions.insertBlock;

      insert(view, markdown, command.insert.cursorOffset ?? null);
    },
  };
}

function toCompletion(
  item: SlashItem,
  actions: SlashCommandActions,
): Completion {
  return {
    // Keywords ride in the (hidden) label so CodeMirror's fuzzy filter matches
    // them; `displayLabel` is what the user actually sees.
    label: item.keywords ? `${item.label} ${item.keywords}` : item.label,
    displayLabel: item.detail,
    // CodeMirror's score drops by one per label character, so the hidden
    // keywords would rank "h3" (few keywords) above "h1" for `/head`. Hand the
    // keywords' length back so only the visible label counts.
    ...(item.keywords ? { boost: clampBoost(item.keywords.length + 1) } : {}),
    detail: `/${item.label}`,
    // `type` drives the tooltip glyph via `.cm-completionIcon-<type>` (see
    // components.css). Intentionally NO `section`: CodeMirror orders sections by
    // their position in the options array (core items first), which overrides
    // match score — a fully typed "calendar" would still rank under the "Blocks"
    // section. Left flat, options rank purely by CodeMirror's fuzzy score.
    // (`item.section` is retained on the item for a future grouped empty-state.)
    type: item.iconType,
    apply: (view, _completion, from, to) => {
      // `from` is just past the slash, so `from - 1` reaches back over it: drop
      // the whole `/query` first, then run the insertion at the cleaned cursor
      // so the shared helpers see the same state a toolbar click would.
      view.dispatch({
        changes: { from: from - 1, to },
        selection: EditorSelection.cursor(from - 1),
      });
      rememberSlashItem(item.id);
      item.run(view, actions);
    },
  };
}

function toDirectiveCompletion(
  item: SlashItem,
  actions: SlashCommandActions,
): Completion {
  const directive = item.directive as string;

  return {
    // Matched on the directive name, which is what the author is typing after
    // the fence; keywords still ride along so `:::money` finds calc.
    label: item.keywords ? `${directive} ${item.keywords}` : directive,
    displayLabel: item.detail,
    detail: `:::${directive}`,
    type: item.iconType,
    apply: (view, _completion, from, to) => {
      // `from` is just past the `:::`, so `from - 3` reaches back over the fence
      // the author typed. Clearing it first leaves an empty line, which is what
      // `insertBlock` expects — otherwise the item's own `:::name` would land
      // after the partial fence and produce `::::::calc`.
      view.dispatch({
        changes: { from: from - 3, to },
        selection: EditorSelection.cursor(from - 3),
      });
      item.run(view, actions);
    },
  };
}

/**
 * Locates an open `/query` immediately before the cursor. Only matches when the
 * slash follows start-of-line or whitespace, so `either/or` and `https://` in
 * prose never trigger the menu. Returns the slash's position.
 */
function findSlashQuery(
  state: EditorState,
  pos: number,
): { from: number } | null {
  const line = state.doc.lineAt(pos);
  const beforeCursor = state.sliceDoc(line.from, pos);
  const match = /(?:^|\s)\/([\w-]*)$/.exec(beforeCursor);

  if (!match) {
    return null;
  }

  return { from: pos - match[1].length - 1 };
}

function insertWikiLinkTrigger(view: EditorView) {
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: "[[" },
    selection: EditorSelection.cursor(from + 2),
  });
  view.focus();
  // Chain straight into the wiki-link completion source so picking "Wiki link"
  // lands the cursor in a live document search.
  startCompletion(view);
}
