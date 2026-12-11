import type { EditorState, Extension, Range, StateEffect } from "@codemirror/state";
import type { Decoration, KeyBinding, WidgetType } from "@codemirror/view";
import type { ZodType } from "zod";

import type { AssetEmbedResolutionMap } from "@/lib/asset-embeds";
import type { FxRateTable } from "@/lib/fx/table";
import type { WikiLinkResolutionMap } from "@/lib/wiki-links";

export type VaultExtensionCategory =
  | "editor"
  | "document"
  | "workspace"
  | "assets"
  | "visual";

export type ExtensionPermission =
  | "document:read"
  | "document:write"
  | "document:write-extension-state"
  | "asset:read"
  | "asset:write"
  | "workspace:panel"
  | "workspace:page";

export type ExtensionStateVisibility = "private" | "public" | "editor-only";

export type ExtensionStateValue =
  | null
  | boolean
  | number
  | string
  | ExtensionStateValue[]
  | { [key: string]: ExtensionStateValue };

/**
 * State surface handed to an agent action handler. Unlike {@link ExtensionStateApi},
 * every method is pre-bound to the acting extension's id — a handler cannot name
 * (let alone touch) another extension's state. The server builds this; handlers
 * never import `db` or the permission-checked state functions directly.
 */
export type ExtensionAgentStateApi = {
  get: (stateKey?: string) => Promise<ExtensionStateValue | null>;
  set: (
    state: ExtensionStateValue,
    options?: {
      stateKey?: string;
      visibility?: ExtensionStateVisibility;
      version?: number;
    },
  ) => Promise<void>;
  list: () => Promise<
    Array<{
      stateKey: string;
      state: ExtensionStateValue;
      visibility: ExtensionStateVisibility;
      version: number;
    }>
  >;
  delete: (stateKey?: string) => Promise<void>;
};

/**
 * Read-only asset surface for an agent action. Async (unlike the client-side
 * {@link ExtensionAssetApi}, which reads a preloaded map), owner-scoped: `get`
 * resolves an asset the acting user owns, or null. Present only with `asset:read`.
 */
export type ExtensionAgentAssetApi = {
  get: (assetId: string) => Promise<{
    id: string;
    kind: "image" | "pdf" | "video" | "file";
    displayName: string;
    mimeType: string;
    visibility: "private" | "public";
  } | null>;
};

/**
 * Markdown surface for a document-scoped agent action. `read` is present with
 * `document:read`; the mutators (`append`/`insertAtHeading`/`edit`) are present
 * with `document:write` and go through the collab session (conflict-free, same
 * persistence/versioning path as the human editor).
 */
export type ExtensionAgentMarkdownApi = {
  read?: () => Promise<string>;
  append?: (markdown: string) => Promise<{ length: number }>;
  insertAtHeading?: (
    heading: string,
    markdown: string,
    position?: "section_start" | "section_end",
  ) => Promise<{ inserted: boolean }>;
  edit?: (
    edits: Array<{ oldString: string; newString: string }>,
  ) => Promise<{ applied: number }>;
};

/**
 * Document surface for a document-scoped agent action. Only the capabilities the
 * action's declared permissions allow are populated: `state` always (reads need
 * `document:read`, writes `document:write-extension-state`), `markdown.read` with
 * `document:read` and its mutators with `document:write`, `assets` with `asset:read`.
 */
export type ExtensionAgentDocumentContext = {
  id: string;
  canEdit: boolean;
  state: ExtensionAgentStateApi;
  assets?: ExtensionAgentAssetApi;
  markdown?: ExtensionAgentMarkdownApi;
};

export type ExtensionAgentWorkspaceStateEntry = {
  documentId: string;
  documentTitle: string;
  stateKey: string;
  state: ExtensionStateValue;
  visibility: ExtensionStateVisibility;
  version: number;
};

/**
 * Cross-document, owner-scoped state surface for a `scope: "workspace"` action —
 * pre-bound to the acting extension. Lets an action aggregate its own state
 * across all the user's documents (e.g. "every task in any calendar I own").
 */
export type ExtensionAgentWorkspaceStateApi = {
  listAcrossDocuments: () => Promise<ExtensionAgentWorkspaceStateEntry[]>;
};

/** One document, as an extension action sees it in a listing. */
export type ExtensionAgentDocumentSummary = {
  documentId: string;
  title: string;
  aliases: string[];
  summary: string | null;
};

/**
 * Document services for extension actions (`docs/23_EXTENSION_SDK_PLAN.md` §8).
 *
 * Handlers may not import `db`, so document lookup and creation arrive here,
 * pre-bound to the acting user and generic: the dictionary builds definitions
 * out of these without the host knowing what a definition is. `listByTag`
 * needs `document:read`; `findOwnedByTitle` and `create` need `document:write`.
 */
export type ExtensionAgentDocumentsApi = {
  /** Documents carrying a tag that the user can read. */
  listByTag: (tagSlug: string) => Promise<ExtensionAgentDocumentSummary[]>;
  /** A document the user owns with this title (case-insensitive), or null. */
  findOwnedByTitle?: (
    title: string,
  ) => Promise<{ documentId: string; title: string } | null>;
  /**
   * Creates a document the user owns, in the first of `folderIds` they may add
   * to (each is permission-checked), else at their vault root. `folder` (an id
   * or a display path such as "Food/Mains") names one folder instead, and
   * throws when the user cannot see it or add to it. With `inTemplate`, a
   * folder template that applies (the nearest `.template` the user can read)
   * is filled and `markdown` placed at its `{{cursor}}`.
   */
  create?: (input: {
    title: string;
    markdown: string;
    folderIds?: ReadonlyArray<string | null | undefined>;
    folder?: string;
    inTemplate?: boolean;
  }) => Promise<{ documentId: string; title: string; path: string }>;
  /**
   * Documents the user can open, with their Markdown: all of them, or those
   * under `folder` (an id or a display path such as "Food/Pantry"),
   * subfolders included unless `recursive` is false. Throws when the folder is
   * not visible to the user.
   */
  listWithMarkdown?: (input?: {
    folder?: string;
    recursive?: boolean;
  }) => Promise<ExtensionAgentFolderDocument[]>;
  /** One document the user can open, with its Markdown; null otherwise. */
  read?: (documentId: string) => Promise<ExtensionAgentFolderDocument | null>;
  /**
   * Read-modify-write on the live document (with `document:write`): `update`
   * receives the Markdown as the collaboration session holds it and returns
   * the new text, applied as a minimal change in one transaction, so it never
   * overwrites a concurrent edit. Throws when the user cannot edit it.
   */
  update?: (
    documentId: string,
    update: (markdown: string) => string,
  ) => Promise<{ changed: boolean }>;
};

/** A document as `documents.listWithMarkdown` / `documents.read` return it. */
export type ExtensionAgentFolderDocument = {
  documentId: string;
  title: string;
  /** Folder display path, or null at the root or when not visible. */
  folderPath: string | null;
  /** `folderPath/title`. */
  path: string;
  markdown: string;
  canEdit: boolean;
};

export type ExtensionAgentWorkspaceContext = {
  /** Present with `document:read`. */
  state?: ExtensionAgentWorkspaceStateApi;
};

/** Owner-scoped Markdown tasks, backed by the disposable task index and live write path. */
export type ExtensionAgentTasksApi = {
  list: (input: {
    from?: string; to?: string; includeDone?: boolean; limit?: number;
    /** Folder id or display path ("Courses/CS101"); subfolders included unless `recursive` is false. */
    folder?: string; recursive?: boolean;
    /** Case-insensitive substring of the task text. */
    text?: string;
  }) => Promise<Array<{
    documentId: string; documentTitle: string;
    /** Folder display path, or null at the root; `path` is `folderPath/documentTitle`. */
    folderPath: string | null; path: string;
    /** Nearest heading above the task. */
    heading: string | null;
    ordinal: number; line: number; rawLine: string;
    status: "open" | "in_progress" | "done" | "cancelled"; text: string;
    dueDay: string | null; dueTime: string | null; doneDay: string | null;
    priority: "high" | "medium" | "low" | null;
    repeat: string | null;
  }>>;
  add?: (input: { text: string; today: string; documentId?: string; documentTitle?: string }) => Promise<{
    documentId: string; line: number; rawLine: string; text: string; dueDay: string | null;
  }>;
  change?: (input: {
    documentId: string; ordinal: number; today: string;
    change: { type: "status"; status: "open" | "in_progress" | "done" | "cancelled" }
      | { type: "due"; day: string | null; time?: string | null }
      | { type: "priority"; priority: "high" | "medium" | "low" | null }
      | { type: "repeat"; repeat: string | null }
      | { type: "text"; text: string };
  }) => Promise<void>;
  /** Deletes a task with its note and subtasks. */
  remove?: (input: { documentId: string; ordinal: number; today: string }) => Promise<void>;
  /** Moves a task (with its note and subtasks) to the end of another document the user can edit. */
  move?: (input: {
    documentId: string; ordinal: number; today: string; targetDocumentId: string;
  }) => Promise<{ targetTitle: string | null }>;
};

/**
 * The sandbox a {@link VaultExtensionAgentAction} handler runs against. The
 * server constructs it per call after resolving the acting user, the target
 * document (for document-scoped actions), and the action's permissions.
 */
export type ExtensionAgentActionContext = {
  user: { id: string };
  /**
   * Daily FX rates, for actions that report converted money.
   *
   * Deliberately behind no permission: `fx_rates` is provider-sourced public
   * reference data with no owner, so gating it would be theatre. Lazy so an
   * action that never converts pays nothing for it, and it resolves to null
   * rather than throwing when no rates are available.
   */
  fx?: { getTable: () => Promise<FxRateTable | null> };
  /**
   * Documents the acting user can read, and (with `document:write`) ways to
   * find and create their own. Top-level rather than under `document`/
   * `workspace` because it is user-scoped either way — the same reasoning as
   * `fx`, except this one *is* permission-gated.
   */
  documents?: ExtensionAgentDocumentsApi;
  /** Present with document:read; mutators require document:write. */
  tasks?: ExtensionAgentTasksApi;
  /**
   * The acting user's settings for this extension (schema defaults when they
   * have none stored).
   */
  settings: Record<string, unknown>;
  /**
   * Present for mutating actions of an extension with settings: merges
   * `patch` into the acting user's settings for this extension, validated by
   * the manifest's schema, and returns the result. For choices a person makes
   * in the extension's own UI or through an agent ("I'm cooking at …").
   */
  updateSettings?: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Present for `scope: "document"` actions. */
  document?: ExtensionAgentDocumentContext;
  /** Present for `scope: "workspace"` actions. */
  workspace?: ExtensionAgentWorkspaceContext;
};

export type ExtensionAgentActionResult = {
  /** Optional structured payload returned to the caller. Serialized to JSON for the model, so it must be JSON-safe. */
  data?: unknown;
  /** Optional human/agent-readable summary of what happened. */
  message?: string;
};

export type ExtensionAgentActionScope = "document" | "workspace";

/**
 * An agent-invokable operation an extension exposes. The `input` schema is both
 * validated server-side and surfaced to the model as JSON Schema (discovery).
 * The `handler` is a pure function of `(input, ctx)` — it must not import
 * server-only modules; all capabilities arrive via the sandboxed `ctx`.
 */
export type VaultExtensionAgentAction<TInput = unknown> = {
  /** Globally unique, namespaced under the extension id (e.g. "vault.calendar.addEntry"). */
  id: string;
  title: string;
  description: string;
  scope: ExtensionAgentActionScope;
  /** Whether the action mutates state. Document-scoped mutating actions require edit access. */
  mutates?: boolean;
  /**
   * Whether MCP agents may discover and run this action. Defaults to true.
   * `false` keeps an action for the extension's own UI only
   * (`docs/23_EXTENSION_SDK_PLAN.md` §16 decision 3).
   */
  agent?: boolean;
  /**
   * Capabilities the handler needs. Must be a subset of the extension's own
   * `permissions`; the registry asserts this. Gates which `ctx` surfaces exist.
   */
  permissions?: ExtensionPermission[];
  input: ZodType<TInput>;
  /**
   * Optional schema for the handler's `data`. When present it is surfaced to the
   * model as JSON Schema (so returns are self-describing) and the dispatcher
   * validates `result.data` against it after the handler runs.
   */
  output?: ZodType;
  handler: (
    input: TInput,
    context: ExtensionAgentActionContext,
  ) => Promise<ExtensionAgentActionResult>;
};

export type LiveBlockInstance = {
  kind: string;
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  source: string;
};

export type LiveBlockScanContext = {
  syntaxExclusions: Array<{ from: number; to: number }>;
  occupiedRanges: Array<{ from: number; to: number }>;
};

export type LiveBlockWidgetContext = {
  assetLinks: AssetEmbedResolutionMap;
  wikiLinks?: WikiLinkResolutionMap;
};

export type LiveBlockSpec<
  TBlock extends LiveBlockInstance = LiveBlockInstance,
  TContext extends LiveBlockWidgetContext = LiveBlockWidgetContext,
> = {
  id: TBlock["kind"];
  priority: number;
  scan: (state: EditorState, context: LiveBlockScanContext) => TBlock[];
  isActive?: (state: EditorState, block: TBlock) => boolean;
  widget: (block: TBlock, context: TContext) => WidgetType;
  activeDecorations?: (
    state: EditorState,
    block: TBlock,
    context: TContext,
  ) => Range<Decoration>[];
  activeExtensions?: (state: EditorState, block: TBlock, context: TContext) => Extension[];
  effects?: (state: EditorState, block: TBlock, context: TContext) => StateEffect<unknown>[];
};

/**
 * An item an extension adds to the in-editor `/` slash menu. Kept deliberately
 * markdown-only (no editor `MarkdownFormat` coupling): an item inserts a block
 * of markdown, so `lib/extensions` stays independent of `components/markdown`.
 * `markdown` may be a factory to allow per-insert dynamic content (e.g. a fresh
 * calendar id), so the whole contribution stays client-importable and never
 * needs to cross the RSC boundary as a prop.
 */
export type SlashCommandContribution = {
  /** Globally unique, namespaced under the extension id. */
  id: string;
  /** The `/token` (without the slash) that filters/selects the item. */
  label: string;
  /** Human name shown in the menu, e.g. "Calendar". */
  title: string;
  /** Extra terms (besides label/title) used for fuzzy filtering. */
  keywords?: string;
  /** Tooltip section; defaults to the source extension's name. */
  section?: string;
  /**
   * The `:::name` this item opens, for contributions that insert a directive
   * block. Declaring it also lists the item in the editor's `:::` menu, where
   * `:::cal` reaches the same insertion `/calcblock` does.
   *
   * Declared rather than read back out of `insert.markdown`, because that may be
   * a factory whose output is not free to inspect — a calendar mints a fresh id
   * on every call.
   */
  directive?: string;
  /**
   * Instead of inserting Markdown, run a named capability the host editor
   * provides (`/def` creates a document, which no `insert` shape can express).
   *
   * The host owns the implementation and an unknown name means the item is
   * filtered out of the menu, so an extension can never advertise something the
   * editor cannot actually do. Exactly one of `insert` or `run` must be present.
   */
  run?: { command: string };
  insert?: {
    /** Markdown to insert; a factory runs per insertion. */
    markdown: string | (() => string);
    /** Cursor offset within the inserted text; omitted → cursor after it. */
    cursorOffset?: number;
    /**
     * `"block"` (the default) puts the text on its own line, breaking the
     * paragraph if the cursor is mid-line. `"inline"` drops it at the cursor
     * untouched, for contributions that belong *inside* a sentence — an inline
     * `:calc[…]` typed after "The total is " must not become its own paragraph.
     */
    placement?: "block" | "inline";
  };
};

export type DocumentOverlayContribution = {
  id: string;
};

export type CommandContribution = {
  id: string;
  label: string;
  description?: string;
  /**
   * Running it puts something new into the document: Markdown at the cursor, or
   * an object on the page. Inserting belongs to the editor, so the command
   * palette leaves these out; give each one a `slashCommands` item, or the `/`
   * menu cannot reach it either. Defaults to false.
   */
  inserts?: boolean;
  sourceExtensionId?: string;
  defaultKeymap?: KeyBinding[];
  keymap?: KeyBinding[];
};

export type ExtensionSettingsSection = {
  id: string;
  label: string;
  fields: ExtensionSettingsField[];
};

export type ExtensionSettingsField =
  | {
      type: "toggle";
      key: string;
      label: string;
      description?: string;
    }
  | {
      type: "select";
      key: string;
      label: string;
      description?: string;
      options: Array<{ label: string; value: string }>;
    }
  | {
      type: "number";
      key: string;
      label: string;
      description?: string;
      min?: number;
      max?: number;
      step?: number;
    }
  | {
      type: "text";
      key: string;
      label: string;
      description?: string;
      placeholder?: string;
    }
  /**
   * One of the user's own folders, or none. A *host-rendered* field: the options
   * are the user's folders, which an extension cannot supply itself — fields must
   * stay plain data, both to reach the client settings form and so an extension
   * never needs a data-loading function of its own. Stored as a folder id or
   * null, and meant to be re-validated wherever it is used (a folder can be
   * deleted after it was chosen).
   */
  | {
      type: "folder";
      key: string;
      label: string;
      description?: string;
      /** Label for the "no folder chosen" option, e.g. "Same folder as the document". */
      emptyLabel: string;
    }
  /** An owned, non-deleted document id, checked again by the host on save. */
  | {
      type: "document";
      key: string;
      label: string;
      description?: string;
      emptyLabel: string;
    };
