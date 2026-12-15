"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { todayDayKey } from "@/lib/tasks/dates";
import { toggleReadCheckboxAction } from "@/server/tasks";
import {
  autocompletion,
  closeCompletion,
  type Completion,
  type CompletionContext,
  completionStatus,
  pickedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { redo } from "@codemirror/commands";
import { html } from "@codemirror/lang-html";
import {
  deleteMarkupBackward,
  insertNewlineContinueMarkupCommand,
  markdown as markdownLanguage,
} from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Prec,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  type KeyBinding,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { HocuspocusProvider } from "@hocuspocus/provider";
import {
  IDLE_DISCONNECT_MS,
  PRESENCE_HIDDEN_GRACE_MS,
  accessRevokedMessage,
  parseAccessRevokedReason,
  type AccessRevokedKind,
} from "@/lib/collab-access";
import { collabTokenNeedsRefresh } from "@/lib/collab-token-expiry";
import { inAppHrefFromClick } from "@/lib/in-app-link";
import katex from "katex";
import CodeMirror from "@uiw/react-codemirror";
import {
  AlertCircle,
  BookOpenText,
  CheckCircle2,
  Eye,
  FileCode2,
  Grid3x3,
  Loader2,
  PanelRightClose,
  SlidersHorizontal,
  Save,
  Tags,
  X,
} from "lucide-react";
import * as Y from "yjs";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import { liveRemoteBlockPresence } from "@/components/markdown/live-remote-blocks";

import { UploadProgressList } from "@/components/assets/UploadProgressList";
import { useAssetUploads } from "@/components/assets/useAssetUploads";
import { DocumentOverlayHost } from "@/components/extensions/DocumentOverlayHost";
import { createEditorAnchorSurface } from "@/components/markdown/editor-anchor-surface";
import { ExtensionOverlayLayer } from "@/components/extensions/ExtensionOverlays";
import { ContentPickerDialog } from "@/components/content-picker-dialog";
import { DocumentCanvas } from "@/components/markdown/DocumentCanvas";
import { EditorOutline } from "@/components/markdown/EditorOutline";
import { MarkdownDocument } from "@/components/markdown/MarkdownDocument";
import { createCodeBlockExtension } from "@/components/markdown/code-block-extension";
import { fencedCodeLanguage } from "@/components/markdown/code-languages";
import { codeFenceAt, codeFenceLineNumbers } from "@/components/markdown/code-fences";
import { createCodeCompletionSource, fenceBodyAt } from "@/components/markdown/completions/code-source";
import { colorSwatch, completionKeys, completionMenuState } from "@/components/markdown/completions/menu";
import { getFrontmatterEndLine, getHiddenFrontmatterEndLine } from "@/components/markdown/completion-context";
import { codeLanguageCompletionSource } from "@/components/markdown/code-language-completions";
import {
  createLiveBlockDecorationExtension,
  getLiveBlockLineNumbers,
  getMarkdownLiveBlocks,
  isCaretPlaced,
  selectedLiveBlock,
  liveBlocksMovedFrom,
  liveRevealField,
  liveRevealPoints,
  emptyLinkAt,
  renderedInlineObjectsAt,
  settleLiveObjects,
  type LiveAssetGroupSelection,
  type LiveBlock,
} from "@/components/markdown/live-blocks";
import { createLiveObjectToolsExtension } from "@/components/markdown/live-object-tools";
import {
  deletionAroundInlineObjects,
  wordDeletionAroundInlineObjects,
  knownImageSize,
  outsideEdgeOffset,
  rememberImageSize,
  stepAroundInlineObjects,
  wikiLinkVisibleRange,
} from "@/components/markdown/live-objects";
import {
  MarkdownToolbar,
  type MarkdownFormat,
} from "@/components/markdown/MarkdownToolbar";
import {
  clearBlockStyle,
  createToolbarCaretStore,
  toolbarCaretSync,
} from "@/components/markdown/toolbar-state";
import {
  createDirectiveCompletionSource,
  createSlashCommandCompletionSource,
  toExtensionSlashCommands,
  type ExtensionSlashCommand,
} from "@/components/markdown/slash-commands";
import { BacklinksChip } from "@/components/markdown/DocumentBacklinks";
import { DocumentPageArt } from "@/components/markdown/DocumentPageArt";
import { BoardBar, boardProgress } from "@/components/markdown/board/BoardBar";
import { BOARD_USER_EVENT, boardFlashExtension } from "@/components/markdown/board/board-flash";
import { DocumentBoard } from "@/components/markdown/board/DocumentBoard";
import { BlockMenu } from "@/components/markdown/BlockMenu";
import { createBlockHandleExtension, type BlockMenuRequest } from "@/components/markdown/block-handle";
import { isBoardDocument, parseBoard } from "@/lib/board/markdown-board";
import { htmlPasteFor, insertHtmlPaste, notePlainPasteShortcut } from "@/components/markdown/paste-html";
import { linkSelectionWithPastedUrl } from "@/components/markdown/paste-link";
import { createLinkPanelExtension, openLinkPanel } from "@/components/markdown/link-panel";
import { createLiveBlockWrappers, type LiveDrawnLines } from "@/components/markdown/live-block-wrappers";
import { createLiveGapExtension, firstVisibleLine } from "@/components/markdown/live-gaps";
import { startsListItem } from "@/components/markdown/list-syntax";
import {
  bareUrlRanges,
  createLiveLinkOpenExtension,
  refreshUnresolvedLinks,
  type LiveLinkTarget,
} from "@/components/markdown/live-link-open";
import { useRouter } from "next/navigation";
import { DocumentExcerptPreview } from "@/components/markdown/DocumentExcerptPreview";
import { WebLinkOpen, WebLinkPreview } from "@/components/markdown/WebLinkPreview";
import { showWorkspaceToast } from "@/lib/workspace-toast";
import { localTimestampOf } from "@/lib/template-macros";
import { isTemplateAuthoringDocument } from "@/lib/document-templates";
import {
  templateMacroAuthoring,
  templateMacroCompletionSource,
} from "@/components/markdown/template-macro-completions";
import { claimNewDocumentCaret, type NewDocumentCaret } from "@/lib/new-document-caret";
import { DocumentFolderPath } from "@/components/markdown/DocumentFolderPath";
import {
  LinkCardOpenLink,
  LinkHoverCard,
} from "@/components/markdown/LinkPreviewCard";
import {
  createLinkHoverExtension,
  linkCompletionFilterAt,
  linkCompletionScopeField,
  narrowLinkCompletion,
  type LinkHoverTarget,
} from "@/components/markdown/live-link-hover";
import { createLiveLinkSelectionExtension } from "@/components/markdown/live-link-selection";
import { InheritedTagList } from "@/components/inherited-tag-list";
import { TagAutocompleteInput } from "@/components/tag-autocomplete-input";
import { Button } from "@/components/ui/button";
import {
  dispatchWorkspaceDocumentChanged,
  dispatchWorkspaceOpenTab,
  subscribeToWorkspaceDocumentChanges,
} from "@/components/workspace/workspace-events";
import {
  extractAssetEmbedIds,
  formatAssetEmbedSource,
  formatAssetGroupFence,
  parseAssetEmbedSource,
  type AssetEmbedAttributes,
  type AssetEmbedResolutionMap,
  type AssetEmbedWidthPreset,
  type AssetGroupAttributes,
  type AssetGroupAlign,
  type AssetGroupColumns,
  type AssetGroupGap,
  type AssetGroupWidth,
  type ParsedAssetEmbed,
} from "@/lib/asset-embeds";
import { withRendition } from "@/lib/asset-renditions";
import { subscribeToDocumentCommand } from "@/lib/document-command-events";
import {
  consumeEditorJump,
  subscribeToEditorJumps,
} from "@/lib/editor-jump-events";
import {
  applyEditorJump,
  editorJumpHighlight,
} from "@/components/markdown/editor-jump";
import {
  TaskCheckboxWidget,
  TaskProgressWidget,
  addTaskDateDecorations,
  subtaskProgress,
  taskAuthoringEnabled,
  recurringTaskCompletion,
  taskDateCompletionSource,
} from "@/components/markdown/live-tasks";
import {
  continueTaskMarkup,
  createLiveListLayoutExtension,
  createTaskShorthandInput,
  deleteTaskBoxBackward,
  indentListItems,
  insertBlockInListItem,
  toggleTaskCommand,
} from "@/components/markdown/live-lists";
import { planListStyleToggle, type ListStyleTarget } from "@/lib/markdown/lists";
import { visualStarters, type VisualStarter } from "@/lib/visuals/starters";
import { useKeybindings } from "@/components/shortcuts/KeybindingsProvider";
import { shortcutsByScope } from "@/lib/shortcuts/registry";
import type { ResolvedKeybindings } from "@/lib/shortcuts/resolve";
import { useExtensionHost } from "@/components/extensions/ExtensionHostProvider";
import { useLiveContributions } from "@/components/extensions/use-live-contributions";
import {
  createRenderContext,
  type DocumentExtensions,
  type EditorModule,
  type JsonValue,
  type PickedAsset,
  type WikiLinkInfo,
} from "@/lib/extension-api";
import { scanExtensionContainers } from "@/lib/extension-host/blocks";
import { resolveLinkPreview } from "@/lib/extension-host/links";
import {
  insertBlock,
  insertInline,
  runExtensionCommand,
} from "@/lib/extension-host/editor-handle";
import { getSlashCommandContributions } from "@/lib/extension-host/manifests";
import {
  formatTagInput,
  parseDocumentAppearance,
  parseDocumentMetadata,
  setFrontmatterField,
  updateDocumentMetadataFrontmatter,
  type ParsedDocumentMetadata,
} from "@/lib/content-metadata";
import { sanitizeInlineStyle } from "@/lib/html-style";
import { isValidSnippetScope, snippetScopeAttribute } from "@/lib/snippets/scope";
import { cn } from "@/lib/utils";
import { usePublishLiveTasks } from "@/components/tasks/use-live-tasks";
import {
  escapeWikiLinkLabel,
  extractWikiEmbedKeys,
  wikiDocKey,
  wikiKeyForTarget,
  wikiTitleKey,
  type WikiLinkAnchor,
  type WikiLinkResolution,
  type WikiLinkResolutionMap,
} from "@/lib/wiki-links";
import {
  createDocumentFromLinkAction,
  saveDocumentTitleAction,
  saveMarkdownDocumentAction,
} from "@/server/documents";
import type { PickerAsset } from "@/server/asset-picker-actions";

type MarkdownEditorProps = {
  /**
   * What the page resolved about extensions (`resolveDocumentExtensions`): which
   * the user enabled, their settings, and render data such as the FX table
   * (without it an author would see `missing-rate` in the preview while readers
   * see converted values). Omitted in the Den embed editor, where every
   * extension's authoring is off.
   */
  extensions?: DocumentExtensions | null;
  documentId: string;
  title: string;
  markdown: string;
  /**
   * Display path of the folder holding this document ("Work/Specs"), or null at
   * the vault root. Shown above the title because the tab strip only has room
   * for a name, and two documents can legitimately share one.
   */
  folderPath?: string | null;
  /** The document's folder, so `/def` can file a new definition beside it. */
  folderId?: string | null;
  /**
   * Tags this document picks up from its folders (see `lib/folder-tags.ts`).
   * Read-only here: they are not part of the Markdown, so the Properties panel
   * shows them but the tag field never contains them.
   */
  inheritedTags?: string[];
  shareLinkId?: string | null;
  collaboration?: {
    url: string;
    token: string;
    user: {
      name: string;
      email: string | null;
      image: string | null;
    };
  } | null;
  wikiLinks?: WikiLinkResolutionMap;
  assetLinks?: AssetEmbedResolutionMap;
  /**
   * Bearer token for `/embed/editor/[docId]` (docs/DEN_EMBED_BRIDGE.md). When
   * present, saving and the cookie-dependent editor fetches (asset
   * completions/link/upload, wiki-link lookups) authenticate with this
   * bearer instead of the Vault session cookie, which the cross-origin embed
   * iframe never receives. Absent in the normal `/docs/[docId]` editor, whose
   * behavior is unchanged.
   */
  embedSessionToken?: string | null;
  /** Whether the in-editor `/` slash command menu is active (user preference). */
  slashMenuEnabled?: boolean;
  /** Whether completions open by themselves in code blocks (Settings → Editor). */
  codeSuggestionsEnabled?: boolean;
  /**
   * The viewer owns this document, so its live tasks may join their personal
   * agenda while it is open (docs/24_TASKS_AND_AGENDA_PLAN.md §5.4).
   */
  ownedByViewer?: boolean;
  /**
   * Compiled snippet CSS for the Read preview and Live mode (scoped to
   * `.cm-content`); never applied in Source mode.
   */
  snippetCss?: string;
  snippetNonce?: string;
};

type EditorMode = "source" | "live" | "read";
type CollabStatus = "off" | "connecting" | "connected" | "disconnected";
type RangeLike = ReturnType<Decoration["range"]>;
type CollabSession = {
  ydoc: Y.Doc;
  ytext: Y.Text;
  undoManager: Y.UndoManager;
  provider: HocuspocusProvider;
};
type CollabPresenceUser = {
  clientId: number;
  name: string;
  email: string | null;
  image: string | null;
  color: string;
  colorLight: string;
};
type WikiCompletionRegion = {
  markerFrom: number;
  markerTo: number;
  contentTo: number;
  hasClosingMarker: boolean;
  query: string;
  headingFrom: number | null;
};
type WikiCompletionDismissal = {
  markerFrom: number;
};
type WikiCompletionDismissalStore = {
  get: () => WikiCompletionDismissal | null;
  set: (dismissal: WikiCompletionDismissal) => void;
  clear: () => void;
};
type WikiLinkMapStore = {
  get: () => WikiLinkResolutionMap;
  set: (wikiLinks: WikiLinkResolutionMap) => void;
};
type AssetCompletionItem = {
  id: string;
  kind: "image" | "pdf" | "video" | "file";
  displayName: string;
  description: string | null;
  altText: string | null;
  mimeType: string;
  sizeBytes: number;
  visibility: "private" | "public";
  ownerUsername: string | null;
  scope: "mine" | "document";
  url: string;
  markdown: string;
};
type SelectedAssetEmbed = {
  from: number;
  to: number;
  parsed: ParsedAssetEmbed;
  asset: AssetEmbedResolutionMap[string] | null;
};

/**
 * Embed-session sibling of `saveDocumentTitleAction`/`saveMarkdownDocumentAction`
 * (docs/DEN_EMBED_BRIDGE.md) — used instead of those server actions when
 * `embedSessionToken` is set, since the embed editor is framed cross-origin
 * and never carries the Vault session cookie the actions rely on. Hits
 * `POST /api/embed/documents/[id]/content` with the bearer token and
 * normalizes the response into the same `{ok, ...}` shape the actions return
 * so `saveDocument` doesn't need two result-handling branches.
 */
async function saveDocumentViaEmbedSession({
  documentId,
  token,
  title,
  markdown,
}: {
  documentId: string;
  token: string;
  title: string;
  markdown: string | undefined;
}): Promise<{ ok: true; updatedAt: string } | { ok: false; message: string }> {
  try {
    const response = await fetch(`/api/embed/documents/${documentId}/content`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(
        markdown === undefined ? { title } : { title, markdown },
      ),
    });

    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      updatedAt?: string;
      message?: string;
    } | null;

    if (!response.ok || !payload?.ok || !payload.updatedAt) {
      return {
        ok: false,
        message: payload?.message ?? "This document could not be saved.",
      };
    }

    return { ok: true, updatedAt: payload.updatedAt };
  } catch {
    return { ok: false, message: "This document could not be saved." };
  }
}

export function MarkdownEditor({
  documentId,
  title,
  markdown,
  folderPath = null,
  folderId = null,
  inheritedTags,
  shareLinkId = null,
  collaboration = null,
  wikiLinks,
  assetLinks,
  embedSessionToken = null,
  slashMenuEnabled = true,
  codeSuggestionsEnabled = true,
  ownedByViewer = false,
  snippetCss = "",
  snippetNonce,
  // Aliased: `extensions` is this component's CodeMirror extension list.
  extensions: documentExtensions = null,
}: MarkdownEditorProps) {
  // Ids of the user's enabled extensions, used to gate extension slash items.
  const enabledExtensionIds = documentExtensions?.enabledIds;
  // Editor modules of those extensions, as the workspace host loads them
  // (docs/23_EXTENSION_SDK_PLAN.md §7, §9). None in the Den embed editor, which
  // has no host. Authoring only: this component mounts only for editors.
  const extensionHost = useExtensionHost();
  const hostModules = extensionHost?.modules;
  const editorModules = useMemo(
    () =>
      (enabledExtensionIds ?? [])
        .map((id) => hostModules?.[id]?.editor as EditorModule | undefined)
        .filter((editorModule): editorModule is EditorModule => Boolean(editorModule)),
    [enabledExtensionIds, hostModules],
  );
  // Live-mode rendering follows content (the document's render set) and, for
  // what the author is typing, enablement.
  const liveExtensionIds = useMemo(
    () => [
      ...new Set([
        ...(documentExtensions?.renderIds ?? []),
        ...(enabledExtensionIds ?? []),
      ]),
    ],
    [documentExtensions?.renderIds, enabledExtensionIds],
  );
  const liveContributions = useLiveContributions(liveExtensionIds);
  // The host's asset picker, which extension commands open through
  // `editor.pickAsset()`. One request at a time: a new one dismisses the last.
  const [assetPickRequest, setAssetPickRequest] = useState<{
    kinds: ReadonlyArray<"image" | "pdf">;
    title?: string;
    resolve: (asset: PickedAsset | null) => void;
  } | null>(null);
  const pickAsset = useCallback(
    (options: { kinds: ReadonlyArray<"image" | "pdf">; title?: string }) =>
      new Promise<PickedAsset | null>((resolve) => {
        setAssetPickRequest((previous) => {
          previous?.resolve(null);
          return { ...options, resolve };
        });
      }),
    [],
  );
  const settleAssetPick = useCallback((asset: PickerAsset | null) => {
    setAssetPickRequest((request) => {
      request?.resolve(
        asset
          ? {
              id: asset.id,
              kind: asset.kind,
              displayName: asset.displayName,
              mimeType: asset.mimeType,
            }
          : null,
      );
      return null;
    });
  }, []);
  // An extension dialog open through `editor.openDialog()`. One at a time: a
  // new request dismisses the previous one.
  const [dialogRequest, setDialogRequest] = useState<{
    extensionId: string;
    id: string;
    props: JsonValue | undefined;
    resolve: (result: JsonValue | null) => void;
    key: number;
  } | null>(null);
  const openDialog = useCallback(
    (extensionId: string, id: string, props?: JsonValue) =>
      new Promise<JsonValue | null>((resolve) => {
        setDialogRequest((previous) => {
          previous?.resolve(null);
          return { extensionId, id, props, resolve, key: Date.now() };
        });
      }),
    [],
  );
  const settleDialog = useCallback((result: JsonValue | null) => {
    setDialogRequest((request) => {
      request?.resolve(result);
      return null;
    });
  }, []);
  const runEditorCommand = useCallback(
    (view: EditorView, commandId: string, args?: JsonValue) => {
      const owner = editorModules.find((candidate) => candidate.commands[commandId]);
      if (!owner) return;

      runExtensionCommand(
        owner.commands[commandId],
        view,
        {
          extensionId: owner.manifestId,
          documentId,
          folderId,
          settings: documentExtensions?.settings[owner.manifestId] ?? {},
          args,
        },
        {
          pickAsset,
          openDialog,
          openLinkCompletion: (commandView, options) =>
            openLinkCompletionAt(commandView as EditorView, options?.filter),
          openDocument: (id, documentTitle) =>
            dispatchWorkspaceOpenTab({ href: `/docs/${id}`, title: documentTitle }),
        },
      );
    },
    [documentExtensions, documentId, editorModules, folderId, openDialog, pickAsset],
  );
  const [titleValue, setTitleValue] = useState(title);
  // A template being written (a folder's `.template`, or a document in a
  // "Templates" folder) gets macro completions after `{{`.
  const templateAuthoring = isTemplateAuthoringDocument(titleValue, folderPath);
  const [markdownValue, setMarkdownValue] = useState(markdown);
  // Task lists elsewhere in the workspace follow this document as it is typed.
  usePublishLiveTasks({
    enabled: (documentExtensions?.enabledIds ?? []).includes("vault.tasks") && !embedSessionToken && !shareLinkId,
    documentId,
    markdown: markdownValue,
    title: titleValue,
    folderId,
    owned: ownedByViewer,
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [readTaskError, setReadTaskError] = useState<string | null>(null);
  const [readTaskPending, setReadTaskPending] = useState(false);
  const [assetUploadError, setAssetUploadError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  // A board document's Source pane is the raw Markdown (see `isBoard`).
  const [editorMode, setEditorMode] = useState<EditorMode>(() => (isBoardDocument(markdown) ? "source" : "live"));
  const [wikiLinkMap, setWikiLinkMap] = useState<WikiLinkResolutionMap>(
    wikiLinks ?? {},
  );
  const [assetLinkMap, setAssetLinkMap] = useState<AssetEmbedResolutionMap>(
    assetLinks ?? {},
  );
  const [collabStatus, setCollabStatus] = useState<CollabStatus>(
    collaboration ? "connecting" : "off",
  );
  const [collabReady, setCollabReady] = useState(false);
  // Set when the collab server ends the session because edit access is gone
  // (docs/28_COLLAB_HARDENING_PLAN.md): the editor turns read-only for good.
  const [accessRevoked, setAccessRevoked] = useState<AccessRevokedKind | null>(null);
  const [collabSession, setCollabSession] = useState<CollabSession | null>(null);
  const [collabInitialMarkdown, setCollabInitialMarkdown] = useState<{
    key: string;
    value: string;
  } | null>(null);
  const [presenceUsers, setPresenceUsers] = useState<CollabPresenceUser[]>([]);
  const [selectedAssetEmbed, setSelectedAssetEmbed] =
    useState<SelectedAssetEmbed | null>(null);
  const [selectedAssetGroup, setSelectedAssetGroup] =
    useState<LiveAssetGroupSelection | null>(null);
  const [assetWidthDraft, setAssetWidthDraft] = useState("");
  const [editorMountMarkdown, setEditorMountMarkdown] = useState(markdown);
  const viewRef = useRef<EditorView | null>(null);
  const readPreviewRef = useRef<HTMLDivElement | null>(null);
  const [viewEpoch, setViewEpoch] = useState(0);
  // Where overlay items anchored to text (stickers) find their lines while
  // the source editor is showing (`useOverlayAnchors`).
  const [anchorSurface] = useState(createEditorAnchorSurface);
  // The caret line's style, which the toolbar's Text and List menus show.
  const [toolbarCaret] = useState(createToolbarCaretStore);
  const assetInputRef = useRef<HTMLInputElement | null>(null);
  const assetUploadHandlerRef = useRef<
    ((file: File, view: EditorView | null) => Promise<void>) | null
  >(null);
  // `applyFormat` is defined below the extension memo, so the insertion-menu
  // sources reach it through this ref rather than closing over it directly.
  const applyFormatRef = useRef<((format: MarkdownFormat) => void) | null>(null);
  // The Live-mode link preview card (Ctrl/Cmd held over a link). All hover
  // timing lives in the extension's own closure (`live-link-hover.ts`); the
  // only thing crossing the boundary is this setter, which React guarantees is
  // stable.
  const [linkHover, setLinkHover] = useState<LinkHoverTarget | null>(null);
  // Live mode's block handle menu (`block-handle.ts`, `BlockMenu`).
  const [blockMenu, setBlockMenu] = useState<BlockMenuRequest | null>(null);
  const closeBlockMenu = useCallback(() => setBlockMenu(null), []);
  const wikiCompletionDismissal = useMemo(
    () => createWikiCompletionDismissalStore(),
    [],
  );
  // Slash items contributed by the user's enabled extensions. Keyed on a joined
  // string (rebuilt inside) so a fresh `enabledExtensionIds` array reference
  // doesn't churn this memo — and, downstream, reconfigure the whole editor.
  const enabledExtensionKey = (enabledExtensionIds ?? []).join("|");
  const tasksEnabled = (enabledExtensionIds ?? []).includes("vault.tasks");
  const extensionSlashCommands = useMemo<ExtensionSlashCommand[]>(
    () =>
      toExtensionSlashCommands(
        getSlashCommandContributions(),
        enabledExtensionKey ? enabledExtensionKey.split("|") : [],
      ),
    [enabledExtensionKey],
  );
  const { bindings: editorBindings, editorShortcutsEnabled } = useKeybindings();
  const wikiLinkMapStore = useMemo(
    () => createWikiLinkMapStore(wikiLinks ?? {}),
    [wikiLinks],
  );
  // "Create “…”" in `[[` completions: make the document, then let this
  // editor (and the Files panel) know it exists so the link resolves at once.
  // It starts from the folder's template, filled in the creator's local time.
  const createLinkedDocument = useCallback(
    async (newTitle: string) => {
      const created = await createDocumentFromLinkAction({
        title: newTitle,
        folderId: folderId ?? null,
        now: localTimestampOf(new Date()),
      }).catch(() => null);
      if (!created) {
        showWorkspaceToast({ message: "Couldn't create the document", tone: "error" });
        return null;
      }
      const href = `/docs/${created.id}`;
      const resolution: WikiLinkResolution = {
        status: "resolved",
        source: "document",
        documentId: created.id,
        label: created.title,
        href,
        embedMarkdown: created.markdown,
        headings: [],
        anchors: [],
      };
      const added = { [wikiDocKey(created.id)]: resolution, [wikiTitleKey(created.title)]: resolution };
      wikiLinkMapStore.set({ ...wikiLinkMapStore.get(), ...added });
      setWikiLinkMap((current) => ({ ...current, ...added }));
      dispatchWorkspaceDocumentChanged({
        id: created.id,
        title: created.title,
        href,
        folderId: created.folderId,
        role: "owner",
        visibility: "private",
        updatedAt: created.updatedAt,
      });
      showWorkspaceToast({ message: `Created “${created.title}”` });
      return created;
    },
    [folderId, wikiLinkMapStore],
  );
  const router = useRouter();
  // Following a link in the editor (a click on a rendered link in Live mode,
  // Ctrl/Cmd+click on link source, the link toolbar), and a click on a
  // greyed-out `[[link]]` in Read mode: open it, or, for a document that
  // doesn't exist yet, create it beside this one and open that.
  const isUnresolvedTitle = useCallback(
    (target: string) => {
      const key = wikiKeyForTarget(target);
      if (!key.startsWith("title:")) return false;
      const resolution = wikiLinkMapStore.get()[key];
      return !resolution || resolution.status === "unresolved";
    },
    [wikiLinkMapStore],
  );
  const openLink = useCallback(
    async (target: LiveLinkTarget, { newTab }: { newTab: boolean }) => {
      const go = (href: string) => {
        // In the Den embed every link leaves the frame: the frame has no Vault
        // session, so a page of the app opened inside it would be a sign-in page.
        if (newTab || embedSessionToken || /^(https?:|mailto:)/i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
        else router.push(href);
      };
      if (target.kind === "url") {
        go(target.url);
        return;
      }
      const resolution = wikiLinkMapStore.get()[wikiKeyForTarget(target.target)];
      if (resolution?.status === "resolved" && resolution.href) {
        const base = resolution.href.split("#")[0];
        go(target.fragment ? `${base}#${encodeURIComponent(target.fragment)}` : resolution.href);
        return;
      }
      if (embedSessionToken || !isUnresolvedTitle(target.target)) return;
      // The map can be stale (a page restored by Back): ask the server before
      // creating, so a document made a moment ago is opened, not made twice.
      const fresh = await fetchWikiLinkCompletionMap(wikiLinkMapStore.get(), embedSessionToken);
      wikiLinkMapStore.set(fresh);
      const existing = fresh[wikiKeyForTarget(target.target)];
      if (existing?.status === "resolved" && existing.href) {
        go(existing.href);
        return;
      }
      const created = await createLinkedDocument(target.target);
      if (created) go(`/docs/${created.id}`);
    },
    [createLinkedDocument, embedSessionToken, isUnresolvedTitle, router, wikiLinkMapStore],
  );
  useEffect(() => {
    if (embedSessionToken) return;
    let cancelled = false;
    void fetchWikiLinkCompletionMap(wikiLinkMapStore.get(), null).then((fresh) => {
      if (cancelled) return;
      wikiLinkMapStore.set(fresh);
      viewRef.current?.dispatch({ effects: refreshUnresolvedLinks.of(null) });
    });
    return () => {
      cancelled = true;
    };
  }, [documentId, embedSessionToken, wikiLinkMapStore]);
  // A link made or found since the editor opened: re-check greyed-out links.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: refreshUnresolvedLinks.of(null) });
  }, [wikiLinkMap]);
  const titleValueRef = useRef(title);
  const markdownValueRef = useRef(markdown);
  const savingRef = useRef(false);
  // Embed ids we've already tried to resolve live (resolved or 404'd) so the
  // effect below doesn't refetch them on every keystroke.
  const resolvedEmbedAttemptsRef = useRef<Set<string>>(new Set());
  const attemptedWikiEmbedKeysRef = useRef<Set<string>>(new Set());
  const collaborationKey = collaboration
    ? `${documentId}:${collaboration.url}:${collaboration.token}`
    : "local";
  const isCollaborative = Boolean(
    collaboration &&
      collabSession &&
      collabReady &&
      collabInitialMarkdown?.key === collaborationKey,
  );

  useEffect(() => {
    setAssetLinkMap(assetLinks ?? {});
    // A fresh server map may now cover ids we previously resolved client-side;
    // allow re-attempts so anything still missing gets picked up below.
    resolvedEmbedAttemptsRef.current = new Set(Object.keys(assetLinks ?? {}));
  }, [assetLinks]);

  // A rename from outside this editor (the Files panel's "Rename") replaces
  // the title field, so a later save doesn't write the stale title back.
  useEffect(() => {
    return subscribeToWorkspaceDocumentChanges((detail) => {
      if (detail.id === documentId && detail.renamed && detail.title) {
        titleValueRef.current = detail.title;
        setTitleValue(detail.title);
      }
    });
  }, [documentId]);

  // Resolve embeds whose id isn't in the map yet — e.g. a public asset embed
  // pasted from the gallery. The server render already handles these on reload;
  // this fetches each unknown id's resolution so it renders live without one.
  // Only public assets resolve (the endpoint 404s otherwise), and each id is
  // attempted at most once until the server map changes. The scan itself runs
  // after the debounce, not on every keystroke, and a response is merged even
  // if typing continued meanwhile (ids are marked attempted when requested).
  useEffect(() => {
    const timer = setTimeout(() => {
      const unknownIds = [...new Set(extractAssetEmbedIds(markdownValue))].filter(
        (id) => !assetLinkMap[id] && !resolvedEmbedAttemptsRef.current.has(id),
      );

      if (unknownIds.length === 0) {
        return;
      }

      for (const id of unknownIds) {
        resolvedEmbedAttemptsRef.current.add(id);
      }

      void Promise.all(
        unknownIds.map(async (id) => {
          try {
            const response = await fetch(
              `/api/assets/${id}/resolve?documentId=${encodeURIComponent(documentId)}`,
            );

            if (!response.ok) {
              return null;
            }

            const data = (await response.json()) as {
              asset: AssetEmbedResolutionMap[string];
            };
            return data.asset ?? null;
          } catch {
            return null;
          }
        }),
      ).then((resolved) => {
        const found = resolved.filter(
          (asset): asset is AssetEmbedResolutionMap[string] => asset !== null,
        );

        if (found.length === 0) {
          return;
        }

        setAssetLinkMap((current) => {
          const next = { ...current };
          for (const asset of found) {
            next[asset.id] = asset;
          }
          return next;
        });
      });
    }, 400);

    return () => clearTimeout(timer);
  }, [markdownValue, assetLinkMap, documentId]);

  // The page only carries bodies for documents it transcluded when it loaded
  // (`pruneWikiEmbedBodies`). A `![[...]]` added since then fetches its body —
  // and its nested embeds' — once per key, through the same read-scoped maps.
  useEffect(() => {
    const timer = setTimeout(() => {
      const missingKeys = [...extractWikiEmbedKeys(markdownValue)].filter(
        (key) => {
          const resolution = wikiLinkMap[key];

          return (
            (!resolution ||
              (resolution.status === "resolved" &&
                typeof resolution.embedMarkdown !== "string")) &&
            !attemptedWikiEmbedKeysRef.current.has(key)
          );
        },
      );

      if (missingKeys.length === 0) {
        return;
      }

      for (const key of missingKeys) {
        attemptedWikiEmbedKeysRef.current.add(key);
      }

      void fetchWikiEmbedBodies(missingKeys, embedSessionToken).then(
        (bodies) => {
          if (Object.keys(bodies).length > 0) {
            setWikiLinkMap((current) => ({ ...current, ...bodies }));
          }
        },
      );
    }, 400);

    return () => clearTimeout(timer);
  }, [markdownValue, wikiLinkMap, embedSessionToken]);

  useEffect(() => {
    setAssetWidthDraft(
      selectedAssetEmbed
        ? selectedAssetEmbed.parsed.attributes.customWidth ??
            selectedAssetEmbed.parsed.attributes.width
        : "",
    );
  }, [selectedAssetEmbed]);

  const configureAssetGroup = useCallback(
    (selection: LiveAssetGroupSelection) => {
      setSelectedAssetEmbed(null);
      setSelectedAssetGroup(selection);
    },
    [],
  );

  useEffect(() => {
    if (!collaboration) {
      return;
    }

    let mounted = true;
    let initializedFromSync = false;
    // What the local editor shows until the room syncs: anything typed into
    // it before then is carried into the room below, not dropped when the
    // collaborative editor replaces it.
    const localBase = markdownValueRef.current;
    const ydoc = new Y.Doc();
    const ytext = ydoc.getText("markdown");
    const undoManager = new Y.UndoManager(ytext);

    // Room tokens last four hours. A tab left open longer (or a laptop that
    // slept) reconnects with a fresh one, asked for whenever the current one
    // is near expiry, instead of being refused and staying disconnected
    // until the page is reloaded.
    let currentToken = collaboration.token;
    let pendingToken: Promise<string> | null = null;
    const fetchFreshToken = () => {
      pendingToken ??= fetch(`/api/documents/${documentId}/collab-token`, {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          ...(embedSessionToken ? { Authorization: `Bearer ${embedSessionToken}` } : {}),
        },
        body: JSON.stringify(embedSessionToken ? {} : { shareLinkId: shareLinkId ?? null }),
      })
        .then(async (response) =>
          response.ok ? (((await response.json()) as { token?: string }).token ?? currentToken) : currentToken,
        )
        .catch(() => currentToken)
        .then((token) => {
          currentToken = token;
          pendingToken = null;
          return token;
        });
      return pendingToken;
    };
    // Refused anyway (revoked access, a clock skew, a token the server
    // rotated): a few retries with a forced refresh, then give up, showing
    // "disconnected" and the manual Save as before.
    let authRetries = 0;
    let authRetryTimer = 0;
    let socketStatus = "connecting";
    // Final: the server said edit access is gone. Never reconnect after this.
    let revoked = false;
    const revoke = (kind: AccessRevokedKind) => {
      if (revoked || !mounted) return;
      revoked = true;
      window.clearTimeout(authRetryTimer);
      provider.disconnect();
      setCollabStatus("disconnected");
      setAccessRevoked(kind);
      showWorkspaceToast({ message: accessRevokedMessage(kind), tone: "error" });
    };

    const provider = new HocuspocusProvider({
      url: collaboration.url,
      name: documentId,
      document: ydoc,
      token: async () => (collabTokenNeedsRefresh(currentToken) ? fetchFreshToken() : currentToken),
      onStatus: ({ status }) => {
        socketStatus = status;
        if (mounted) {
          setCollabStatus(status);
        }
      },
      onAuthenticated: () => {
        authRetries = 0;
      },
      // The server closed this document's session mid-way: if it says edit
      // access is gone, stop for good instead of reconnecting.
      onClose: ({ event }) => {
        const revokedKind = parseAccessRevokedReason((event as { reason?: unknown } | undefined)?.reason);
        if (revokedKind) revoke(revokedKind);
      },
      onAuthenticationFailed: ({ reason }) => {
        if (!mounted) {
          return;
        }

        const revokedKind = parseAccessRevokedReason(reason);
        if (revokedKind) {
          revoke(revokedKind);
          return;
        }

        if (authRetries < 3) {
          authRetries += 1;
          setCollabStatus("connecting");
          window.clearTimeout(authRetryTimer);
          authRetryTimer = window.setTimeout(() => {
            void fetchFreshToken().then(() => {
              if (!mounted) return;
              provider.disconnect();
              void provider.connect();
            });
          }, 1000 * 2 ** (authRetries - 1));
          return;
        }

        setCollabStatus("disconnected");
        setCollabReady(false);
      },
      onSynced: ({ state }) => {
        if (mounted && state) {
          if (!initializedFromSync) {
            carryLocalEdits(ydoc, ytext, localBase, markdownValueRef.current);
          }

          const syncedMarkdown = ytext.toString();
          markdownValueRef.current = syncedMarkdown;
          setMarkdownValue(syncedMarkdown);

          if (!initializedFromSync) {
            initializedFromSync = true;
            setCollabInitialMarkdown({
              key: collaborationKey,
              value: syncedMarkdown,
            });
            setEditorMountMarkdown(syncedMarkdown);
            setCollabReady(true);
          }
        }
      },
    });
    const color = colorFromString(
      collaboration.user.email ?? collaboration.user.name,
    );
    const awareness = provider.awareness;
    const presenceUser = {
      name: collaboration.user.name,
      email: collaboration.user.email,
      image: collaboration.user.image,
      color,
      colorLight: `${color}33`,
    };

    awareness?.setLocalStateField("user", presenceUser);

    const updatePresenceUsers = () => {
      if (!mounted || !awareness) {
        return;
      }

      const users = Array.from(awareness.getStates().entries())
        .map(([clientId, state]) => {
          const user = (state as { user?: Partial<CollabPresenceUser> }).user;

          if (!user?.name) {
            return null;
          }

          const userColor = user.color ?? colorFromString(user.email ?? user.name);

          return {
            clientId,
            name: user.name,
            email: user.email ?? null,
            image: user.image ?? null,
            color: userColor,
            colorLight: user.colorLight ?? `${userColor}33`,
          };
        })
        .filter((user): user is CollabPresenceUser => Boolean(user))
        .sort((a, b) => a.name.localeCompare(b.name));

      setPresenceUsers(users);
    };

    awareness?.on("change", updatePresenceUsers);
    updatePresenceUsers();
    setCollabSession({ ydoc, ytext, undoManager, provider });

    // Coming back to the tab, or back online: reconnect now rather than
    // after the socket's backoff (up to 30 s, longer while the tab slept).
    const reconnectSoon = () => {
      const down = socketStatus === "disconnected" || (socketStatus === "connected" && !provider.isAuthenticated);

      if (!mounted || revoked || document.visibilityState !== "visible" || !down) {
        return;
      }

      authRetries = 0;
      provider.disconnect();
      void provider.connect();
    };

    // Presence follows the window (docs/28 §2.3): hidden for a while (tray,
    // minimized, a background tab) and others stop seeing you; hidden longer
    // and the socket closes too, unless edits are still unsent. Visible again
    // restores both at once.
    let presenceTimer = 0;
    let idleTimer = 0;
    let presenceHidden = false;
    const followVisibility = () => {
      if (!mounted || revoked || !awareness) return;
      window.clearTimeout(presenceTimer);
      window.clearTimeout(idleTimer);
      if (document.visibilityState === "hidden") {
        presenceTimer = window.setTimeout(() => {
          presenceHidden = true;
          // An "away" state, not `setLocalState(null)`: Hocuspocus 4.1's server
          // rebuilds each awareness update from a scratch copy and drops
          // removals, so others would only see us leave after their 30 s
          // timeout. A state without `user` is relayed at once, and both the
          // presence list and remote cursors skip it.
          awareness.setLocalState({ away: true });
        }, PRESENCE_HIDDEN_GRACE_MS);
        idleTimer = window.setTimeout(() => {
          if (!provider.hasUnsyncedChanges) provider.disconnect();
        }, IDLE_DISCONNECT_MS);
        return;
      }
      if (presenceHidden) {
        presenceHidden = false;
        awareness.setLocalState({ user: presenceUser });
      }
      reconnectSoon();
    };
    document.addEventListener("visibilitychange", followVisibility);
    window.addEventListener("online", reconnectSoon);

    return () => {
      mounted = false;
      window.clearTimeout(authRetryTimer);
      window.clearTimeout(presenceTimer);
      window.clearTimeout(idleTimer);
      document.removeEventListener("visibilitychange", followVisibility);
      window.removeEventListener("online", reconnectSoon);
      awareness?.off("change", updatePresenceUsers);
      setPresenceUsers([]);
      provider.destroy();
      ydoc.destroy();
    };
  }, [collaboration, collaborationKey, documentId, embedSessionToken, shareLinkId]);

  const saveDocument = useCallback(async () => {
    if (savingRef.current) {
      return;
    }

    const titleAtSave = titleValueRef.current;
    const markdownAtSave = markdownValueRef.current;

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);

    const result = embedSessionToken
      ? await saveDocumentViaEmbedSession({
          documentId,
          token: embedSessionToken,
          title: titleAtSave,
          markdown: isCollaborative ? undefined : markdownAtSave,
        })
      : isCollaborative
        ? await saveDocumentTitleAction({
            documentId,
            title: titleAtSave,
            shareLinkId,
          })
        : await saveMarkdownDocumentAction({
            documentId,
            title: titleAtSave,
            markdown: markdownAtSave,
            shareLinkId,
          });

    savingRef.current = false;
    setSaving(false);

    if (!result.ok) {
      setSaveError(result.message);
      setDirty(true);
      return;
    }

    dispatchWorkspaceDocumentChanged({
      id: documentId,
      title: titleAtSave.trim() || "Untitled document",
      href: `/docs/${documentId}`,
      updatedAt: result.updatedAt,
    });
    setLastSavedAt(new Date(result.updatedAt));
    setDirty(
      titleValueRef.current !== titleAtSave ||
        (!isCollaborative && markdownValueRef.current !== markdownAtSave),
    );
  }, [documentId, embedSessionToken, isCollaborative, shareLinkId]);

  const applyDocumentMetadata = useCallback(
    (metadata: ParsedDocumentMetadata) => {
      const currentMarkdown = markdownValueRef.current;
      const nextMarkdown = updateDocumentMetadataFrontmatter(
        currentMarkdown,
        metadata,
      );

      if (nextMarkdown === currentMarkdown) {
        return;
      }

      const view = viewRef.current;

      if (view) {
        view.dispatch({
          changes: {
            from: 0,
            to: view.state.doc.length,
            insert: nextMarkdown,
          },
        });
      } else {
        markdownValueRef.current = nextMarkdown;
        setMarkdownValue(nextMarkdown);
        setDirty(true);
      }
    },
    [],
  );

  // The page's icon and cover (frontmatter `icon:` / `cover:`), edited above
  // the title. Only the changed lines are rewritten, so collaborators' edits
  // elsewhere are untouched.
  const pageArt = useMemo(() => parseDocumentAppearance(markdownValue), [markdownValue]);
  // A document whose frontmatter says `view: board` opens as a board (Board |
  // Source). The editor stays mounted underneath, so board edits go through it
  // like typing does (collaboration, undo, saving).
  const isBoard = useMemo(() => isBoardDocument(markdownValue), [markdownValue]);
  const boardStats = useMemo(() => (isBoard ? boardProgress(parseBoard(markdownValue)) : null), [isBoard, markdownValue]);
  // The board's Markdown panel: the editor itself, shown beside the board.
  const [boardSourceOpen, setBoardSourceOpen] = useState(false);
  // The board's card filter: typed in its header, tag chips toggle it.
  const [boardFilter, setBoardFilter] = useState("");
  const [boardSourceWidth, setBoardSourceWidth] = useState(440);
  // Becoming a board (or not) swaps the page editor for the board's raw Source
  // pane and back. Adjusted while rendering rather than in an effect, so the
  // first frame is already right.
  const [wasBoard, setWasBoard] = useState(isBoard);
  if (wasBoard !== isBoard) {
    setWasBoard(isBoard);
    if (isBoard && editorMode === "live") setEditorMode("source");
    if (!isBoard && editorMode === "source") setEditorMode("live");
  }
  // The board edits through the editor, which isn't mounted on Read.
  const boardEditable = isBoard && editorMode !== "read";
  // CSS snippets reach the editor in Live mode only, scoped to `.cm-content`
  // (docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md §7.4); Source mode (and so a
  // board's Markdown panel) never carries them. A mode switch reconfigures the
  // editor rather than remounting it.
  const liveSnippetCss = editorMode === "live" && !isBoard ? snippetCss : "";
  const liveSnippetScope = Boolean(liveSnippetCss) && isValidSnippetScope(documentId);
  const replaceMarkdown = useCallback((next: string) => {
    const current = markdownValueRef.current;
    if (next === current) return;
    const view = viewRef.current;
    if (view && view.state.doc.toString() === current) {
      let start = 0;
      while (start < current.length && start < next.length && current[start] === next[start]) start += 1;
      let endCurrent = current.length;
      let endNext = next.length;
      while (endCurrent > start && endNext > start && current[endCurrent - 1] === next[endNext - 1]) {
        endCurrent -= 1;
        endNext -= 1;
      }
      view.dispatch({ changes: { from: start, to: endCurrent, insert: next.slice(start, endNext) }, userEvent: BOARD_USER_EVENT });
    } else {
      markdownValueRef.current = next;
      setMarkdownValue(next);
      setDirty(true);
    }
  }, []);
  const setFrontmatterValue = useCallback(
    (key: "icon" | "cover", value: string | null) => {
      const current = markdownValueRef.current;
      const next = setFrontmatterField(current, key, value);
      if (next === current) return;
      const view = viewRef.current;
      if (view && view.state.doc.toString() === current) {
        let start = 0;
        while (start < current.length && start < next.length && current[start] === next[start]) start += 1;
        let endCurrent = current.length;
        let endNext = next.length;
        while (endCurrent > start && endNext > start && current[endCurrent - 1] === next[endNext - 1]) {
          endCurrent -= 1;
          endNext -= 1;
        }
        view.dispatch({ changes: { from: start, to: endCurrent, insert: next.slice(start, endNext) } });
      } else {
        markdownValueRef.current = next;
        setMarkdownValue(next);
        setDirty(true);
      }
      if (key === "icon") dispatchWorkspaceDocumentChanged({ id: documentId, href: `/docs/${documentId}`, icon: value });
    },
    [documentId],
  );
  const pickCover = useCallback(async () => {
    const asset = await pickAsset({ kinds: ["image"], title: "Choose a cover" });
    if (!asset) return;
    // The cover is one of the document's files, so its readers can see it.
    const linked = await fetch(`/api/assets/${asset.id}/link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId, shareLinkId }),
    }).catch(() => null);
    if (!linked?.ok) {
      showWorkspaceToast({ message: "Couldn't use that image as the cover.", tone: "error" });
      return;
    }
    setFrontmatterValue("cover", `asset:${asset.id}`);
  }, [documentId, pickAsset, setFrontmatterValue, shareLinkId]);

  useEffect(() => {
    if (editorMode !== "read" || !isCollaborative || !collabSession) {
      return;
    }

    const updateReadMarkdown = () => {
      const latestMarkdown = collabSession.ytext.toString();
      markdownValueRef.current = latestMarkdown;
      setMarkdownValue(latestMarkdown);
      setEditorMountMarkdown(latestMarkdown);
    };

    updateReadMarkdown();
    collabSession.ytext.observe(updateReadMarkdown);

    return () => {
      collabSession.ytext.unobserve(updateReadMarkdown);
    };
  }, [collabSession, editorMode, isCollaborative]);

  useEffect(() => {
    markdownValueRef.current = markdownValue;
  }, [markdownValue]);

  const toggleReadTask = useCallback(async (
    task: { line: number; rawLine: string },
    checked: boolean,
  ) => {
    setReadTaskPending(true);
    setReadTaskError(null);
    try {
      const result = await toggleReadCheckboxAction({
        documentId,
        line: task.line,
        rawLine: task.rawLine,
        checked,
        today: todayDayKey(),
      });
      if (!result.ok) {
        setReadTaskError(result.error);
      } else if (!isCollaborative) {
        setMarkdownValue(result.markdown);
        setEditorMountMarkdown(result.markdown);
      }
    } catch {
      setReadTaskError("Could not change the task.");
    } finally {
      setReadTaskPending(false);
    }
  }, [documentId, isCollaborative]);

  // The session exists from mount, but the local editor (shown until the room
  // syncs) never uses it: depending on it would rebuild that editor's whole
  // configuration the moment the provider is created, for nothing.
  const activeCollabSession = isCollaborative ? collabSession : null;

  // `@uiw/react-codemirror` reconfigures the whole editor whenever `basicSetup`
  // or `onChange` changes identity, and each reconfigure mounts a fresh theme
  // stylesheet (a full style recalculation of the page). Inline values made
  // that happen on every render: every keystroke and every state change while
  // a document opens. Keep both stable.
  const basicSetup = useMemo(
    () => ({
      foldGutter: editorMode !== "live",
      highlightActiveLine: true,
      highlightSelectionMatches: true,
      lineNumbers: editorMode !== "live",
      // In a shared document undo belongs to the Yjs undo manager, which tracks
      // only this user's edits. CodeMirror's own history also records the
      // edits other people make (y-sync applies them as ordinary
      // transactions), so Ctrl+Z would undo someone else's typing.
      history: !isCollaborative,
      historyKeymap: !isCollaborative,
      // Its Enter always accepts a completion; see `completionKeys`.
      completionKeymap: false,
    }),
    [editorMode, isCollaborative],
  );
  const handleEditorChange = useCallback(
    (value: string) => {
      markdownValueRef.current = value;
      setMarkdownValue(value);
      if (!isCollaborative) {
        setDirty(true);
      }
    },
    [isCollaborative],
  );

  const extensions = useMemo(
    () => {
      // Host capabilities a `run` slash contribution can name
      // (`lib/extensions/types.ts`). Built here rather than in its own `useMemo`:
      // these dispatch to the editor view, and a memoized value whose functions
      // mutate an argument is something the React Compiler will not compile
      // around. The handlers themselves are module-level, like `insertBlock`.
      const hostCommands: Record<string, (view: EditorView) => void> = {};
      // Loaded editor modules' commands, which slash `run` items name. An item
      // whose module has not loaded yet stays hidden until it has.
      for (const editorModule of editorModules) {
        for (const commandId of Object.keys(editorModule.commands)) {
          hostCommands[commandId] = (view: EditorView) =>
            runEditorCommand(view, commandId);
        }
      }
      const baseExtensions = [
      // An extension's `openLinkCompletion({ filter })` narrowing.
      linkCompletionScopeField,
      // Jump-to-line highlight (`editor-jump.ts`). Registered here, not appended
      // at jump time: the editor reconfigures whenever this memo recomputes,
      // which would drop an appended field and cut the highlight short.
      editorJumpHighlight,
      // Gates the `@` date menu and the `:done[…]` stamp on a checkbox click
      // (`live-tasks.ts`); rendering and plain toggling work regardless.
      taskAuthoringEnabled.of(tasksEnabled),
      // Gates the `{{` macro menu (`template-macro-completions.ts`).
      templateMacroAuthoring.of(templateAuthoring),
      recurringTaskCompletion.of(embedSessionToken ? null : (task) => {
        void toggleReadTask(task, true);
      }),
      markdownLanguage({
        // Its Enter/Backspace bindings are registered below instead, so the
        // list behavior can be adjusted (it would otherwise run first).
        addKeymap: false,
        // Vault's own (`linkSelectionWithPastedUrl`, in the paste handler
        // below) links pasted URLs; this one ran first and left the caret in
        // the new link's source.
        pasteURLAsLink: false,
        codeLanguages: fencedCodeLanguage,
        htmlTagLanguage: html({
          matchClosingTags: false,
          selfClosingTags: true,
        }),
      }),
      // Enter on an empty list item ends the list. CodeMirror's default first
      // turns a tight list loose (a blank line above the empty item), so
      // leaving a list took three Enters and rewrote its spacing. A task
      // continues as a task, ordered ones included (`live-lists.ts`).
      // Backspace just after a task's box steps back to a plain item, and
      // Tab / Shift-Tab move list items with their children; outside a list
      // Tab keeps CodeMirror's indentation (the completion popup's Tab, in
      // the shortcut keymap, runs before both).
      Prec.high(
        keymap.of([
          {
            key: "Enter",
            run: (view) =>
              exitEmptyTopLevelListItem(view) ||
              continueTaskMarkup(insertNewlineContinueMarkupCommand({ nonTightLists: false }))(view),
          },
          { key: "Backspace", run: deleteTaskBoxBackward },
          { key: "Backspace", run: deleteMarkupBackward },
          { key: "Tab", run: indentListItems(1), shift: indentListItems(-1) },
        ]),
      ),
      // `[] ` at a line's start makes a task, as its own undo step.
      createTaskShorthandInput(() => activeCollabSession?.undoManager.stopCapturing()),
      EditorView.lineWrapping,
      createCodeBlockExtension(() => activeCollabSession?.undoManager.stopCapturing(), documentId),
      Prec.highest(
        keymap.of(
          createMarkdownShortcutKeymap(editorBindings, {
            editorShortcutsEnabled,
            wikiCompletionDismissal,
          }),
        ),
      ),
      createBlockAnchorMarkerExtension(),
      anchorSurface.extension,
      boardFlashExtension(),
      rememberEditorSelection(documentId),
      createLinkPanelExtension({
        loadDocuments: async () => {
          const fresh = await fetchWikiLinkCompletionMap(wikiLinkMapStore.get(), embedSessionToken);
          wikiLinkMapStore.set(fresh);
          return linkPanelDocuments(fresh);
        },
        documentTitle: (key) => wikiLinkMapStore.get()[wikiKeyForTarget(key)]?.label ?? null,
      }),
      createLiveLinkOpenExtension({
        onOpen: (target, options) => void openLink(target, options),
        isUnresolved: isUnresolvedTitle,
      }),
      EditorView.domEventHandlers({
        keydown: notePlainPasteShortcut,
        paste(event, view) {
          const data = event.clipboardData;
          const file = firstSupportedAssetFile(data?.files);
          // Rich text (a web page, Google Docs, Word) pastes as Markdown.
          const html = data ? htmlPasteFor(view, data) : null;

          // Office apps put a picture of the selection beside its HTML; the
          // text wins then. A copied image alone still uploads.
          if (file && !html?.hasText) {
            event.preventDefault();
            void assetUploadHandlerRef.current?.(file, view);
            return true;
          }

          // A URL pasted over selected words links them: `[words](url)`.
          if (linkSelectionWithPastedUrl(view, data?.getData("text/plain") ?? "")) {
            event.preventDefault();
            return true;
          }

          if (html) {
            event.preventDefault();
            insertHtmlPaste(view, html);
            return true;
          }
          return false;
        },
        drop(event, view) {
          const file = firstSupportedAssetFile(event.dataTransfer?.files);

          if (!file) {
            return false;
          }

          event.preventDefault();
          const position = view.posAtCoords({
            x: event.clientX,
            y: event.clientY,
          });

          if (typeof position === "number") {
            view.dispatch({
              selection: EditorSelection.cursor(position),
              scrollIntoView: true,
            });
          }

          void assetUploadHandlerRef.current?.(file, view);
          return true;
        },
      }),
      toolbarCaretSync(toolbarCaret),
      EditorView.updateListener.of((update) => {
        const dismissal = wikiCompletionDismissal.get();

        if (update.selectionSet || update.docChanged || update.focusChanged) {
          setSelectedAssetEmbed(
            findAssetEmbedAtSelection(update.view, assetLinkMap),
          );
        }

        if (!dismissal || !update.selectionSet) {
          return;
        }

        if (
          !isInsideDismissedWikiCompletionRegion(
            update.state,
            update.state.selection.main.head,
            dismissal,
          )
        ) {
          wikiCompletionDismissal.clear();
        }
      }),
      EditorView.theme({
        "&": {
          backgroundColor: "transparent",
          color: "var(--foreground)",
          fontSize: "1rem",
        },
        ".cm-content": {
          caretColor: "var(--foreground)",
          fontFamily: "var(--font-mono)",
          minHeight: "520px",
          padding: "1.5rem",
        },
        // Live writes in the document's font: here, unlayered like the rule
        // above, so the app's layered stylesheet cannot lose to it. Lines and
        // block wrappers inherit it (and a snippet's `:scope` font).
        ".vault-markdown-editor-live & .cm-content": {
          fontFamily: "var(--font-sans)",
        },
        ".cm-line": {
          // A snippet's `:scope { line-height }` sets this (docs/34).
          lineHeight: "var(--vault-doc-line-height, 1.75)",
        },
        // Inside a block wrapper a line takes its block's line height (a
        // heading's, a paragraph's), as the element does in Read (docs/35).
        // In the theme, unlayered, or the rule above would win.
        "& .vault-live-block .cm-line": {
          lineHeight: "inherit",
        },
        ".cm-cursor, .cm-dropCursor": {
          borderLeftColor: "var(--foreground)",
        },
        "&.cm-focused .cm-cursor": {
          borderLeftColor: "var(--foreground)",
        },
        ".cm-gutters": {
          backgroundColor: "transparent",
          borderRight: "1px solid var(--border)",
          color: "var(--muted-foreground)",
        },
        ".cm-activeLine, .cm-activeLineGutter": {
          backgroundColor:
            "color-mix(in oklab, var(--muted) 45%, transparent)",
        },
        "&.vault-cm-caret-unplaced .cm-activeLine, &.vault-cm-caret-unplaced .cm-activeLineGutter": {
          backgroundColor: "transparent",
        },
        ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
          backgroundColor:
            "color-mix(in oklab, var(--primary) 24%, transparent)",
        },
        ".cm-tooltip": {
          border: "1px solid var(--border)",
          borderRadius: "0.75rem",
          backgroundColor: "color-mix(in oklab, var(--card) 96%, black 4%)",
          color: "var(--card-foreground)",
          boxShadow: "0 24px 80px -45px rgba(0, 0, 0, 0.85)",
          overflow: "hidden",
        },
        ".cm-tooltip-autocomplete": {
          minWidth: "14rem",
          padding: "0.35rem",
          fontFamily: "var(--font-sans)",
        },
        ".cm-tooltip-autocomplete > ul": {
          maxHeight: "15rem",
          padding: "0",
        },
        ".cm-tooltip-autocomplete ul li": {
          minHeight: "2rem",
          borderRadius: "0.5rem",
          padding: "0.35rem 0.55rem",
          color: "var(--muted-foreground)",
          lineHeight: "1.25",
        },
        ".cm-tooltip-autocomplete ul li[aria-selected]": {
          backgroundColor:
            "color-mix(in oklab, var(--primary) 18%, transparent)",
          color: "var(--foreground)",
        },
        ".cm-tooltip-autocomplete .cm-completionIcon": {
          color: "var(--muted-foreground)",
          opacity: "0.75",
        },
        ".cm-tooltip-autocomplete .cm-completionLabel": {
          fontFamily: "var(--font-mono)",
          fontSize: "0.82rem",
        },
        ".cm-tooltip-autocomplete .cm-completionDetail": {
          color: "var(--muted-foreground)",
          fontSize: "0.75rem",
          marginLeft: "0.75rem",
        },
        ".cm-tooltip-autocomplete .cm-completionMatchedText": {
          color: "var(--foreground)",
          fontWeight: "700",
          textDecoration: "none",
        },
        // Neutralize the default highlight colours by inheriting the line's
        // colour, which is the foreground unless a snippet's `:scope` sets it.
        ".cm-line .ͼc, .cm-line .ͼd, .cm-line .ͼe, .cm-line .ͼf, .cm-line .ͼg, .cm-line .ͼh, .cm-line .ͼi, .cm-line .ͼj": {
          color: "inherit",
        },
        ".cm-line [class*='tok-link'], .cm-line [class*='tok-url'], .cm-line [class*='tok-monospace'], .cm-line [class*='tok-meta']": {
          color: "inherit",
        },
        ".cm-line span": {
          textDecorationColor:
            "color-mix(in oklab, var(--foreground) 55%, transparent)",
        },
        ".vault-markdown-editor-source & .cm-content span, .vault-markdown-editor-split & .cm-content span": {
          fontFamily: "var(--font-mono)",
          fontSize: "inherit",
          fontStyle: "normal",
          fontWeight: "inherit",
          fontVariantLigatures: "none",
          fontFeatureSettings: '"liga" 0, "calt" 0',
          letterSpacing: "0",
          textDecoration: "none",
          textDecorationLine: "none",
        },
        ".vault-markdown-editor-source & .cm-content, .vault-markdown-editor-split & .cm-content": {
          fontVariantLigatures: "none",
          fontFeatureSettings: '"liga" 0, "calt" 0',
        },
        // Heading, paragraph and quote typography comes from the block
        // wrappers' contract classes, as in Read (live-block-wrappers.ts).
        ".vault-markdown-editor-live & .cm-content .vault-cm-preview-bold": {
          fontWeight: "700",
        },
        ".vault-markdown-editor-live & .cm-content .vault-cm-preview-italic": {
          fontStyle: "italic",
        },
        ".vault-markdown-editor-live & .cm-content .vault-cm-preview-strike": {
          textDecorationLine: "line-through",
        },
        ".vault-markdown-editor-live & .cm-content .vault-cm-preview-code": {
          border: "1px solid var(--border)",
          borderRadius: "0.3rem",
          backgroundColor: "color-mix(in oklab, var(--muted) 75%, transparent)",
          padding: "0.1rem 0.3rem",
          fontFamily: "var(--font-mono)",
        },
        // Rendered links open on a click (`live-link-open.ts`).
        ".vault-markdown-editor-live & .cm-content .vault-cm-preview-link": {
          cursor: "pointer",
          color: "var(--foreground)",
          fontWeight: "500",
          textDecoration: "underline",
          textUnderlineOffset: "0.2rem",
        },
        ".vault-markdown-editor-live & .cm-content .vault-cm-preview-wiki-link": {
          cursor: "pointer",
          borderRadius: "0.35rem",
          color: "var(--foreground)",
          fontWeight: "500",
          textDecoration: "underline",
          textDecorationColor:
            "color-mix(in oklab, var(--primary) 70%, transparent)",
          textUnderlineOffset: "0.2rem",
        },
        ".vault-markdown-editor-live & .cm-content .vault-cm-preview-hr": {
          display: "inline-block",
          width: "100%",
          height: "0",
          verticalAlign: "middle",
          borderTop: "1px solid var(--border)",
        },
        ".vault-cm-preview-codeblock": {
          backgroundColor: "color-mix(in oklab, var(--muted) 60%, transparent)",
          fontFamily: "var(--font-mono)",
        },
        "&.cm-focused": {
          outline: "none",
        },
      }),
    ];

      if (editorMode === "live") {
        baseExtensions.push(
          createHiddenFrontmatterExtension(),
          // Nesting by level, not by source spaces (`live-lists.ts`).
          createLiveListLayoutExtension(),
          createLiveBlockDecorationExtension({
            assetLinks: assetLinkMap,
            wikiLinks: wikiLinkMap,
            onConfigureAssetGroup: configureAssetGroup,
            extensions: documentExtensions,
            runScripts: ownedByViewer,
          }),
          // The toolbar that stands in for source on rendered images, blocks
          // and links (`live-object-tools.tsx`).
          createLiveObjectToolsExtension({
            onOpenLink: (target, options) => void openLink(target, options),
            getAssetLinks: () => assetLinkMap,
            getWikiLinks: () => wikiLinkMapStore.get(),
            onConfigureAssetGroup: configureAssetGroup,
          }),
          Prec.high(keymap.of(liveCaretKeymap)),
          liveCaretEdgeFilter,
          // What a selection around a rendered link holds, and so what deleting,
          // typing over or copying it takes (`live-link-selection.ts`).
          createLiveLinkSelectionExtension(),
          // Extensions' own Live-mode rendering (calc's inline values and
          // declaration rows), for the document's render set and the author's
          // enabled extensions. One that throws while building is left out
          // rather than taking the editor down.
          ...liveContributions.flatMap(({ extensionId, create }) => {
            try {
              return [create(createRenderContext(documentExtensions, extensionId))];
            } catch (cause) {
              console.error(`Live contribution for "${extensionId}" failed`, cause);
              return [];
            }
          }),
          createInlineMathTooltipExtension(),
          createMarkdownLivePreviewExtension(wikiLinkMap, assetLinkMap),
          // Blank lines between blocks become the blocks' margins. Before the
          // wrappers, which read the line being started from it.
          createLiveGapExtension({
            excludedLines: (state) => getLiveDrawnLines(state).lines,
            isCaretPlaced,
            selectedBlock: selectedLiveBlock,
            hiddenFrontmatterEnd: (state) => getHiddenFrontmatterEndLine(state.doc),
          }),
          // Read's block structure around Live's lines (docs/35).
          createLiveBlockWrappers(getLiveDrawnLines),
          // Reads the map through the store rather than closing over
          // `wikiLinkMap`, so a link resolved after the wiki-link completion
          // refreshed it previews the current text. Extensions decide which
          // links get a card (the dictionary's definitions and, for authors
          // who use it, its offer to define an unresolved term).
          createBlockHandleExtension(setBlockMenu),
          createLinkHoverExtension({
            getWikiLinks: () => wikiLinkMapStore.get(),
            hasPreview: (link) => Boolean(resolveLinkPreview(link, documentExtensions)),
            onChange: setLinkHover,
          }),
        );
      }

      // The snippet scope goes on `.cm-content` itself, so a snippet matches
      // the document body and none of the editor chrome CodeMirror keeps
      // outside it (tooltips, autocomplete, panels, the block handle).
      if (liveSnippetScope) {
        baseExtensions.push(
          EditorView.contentAttributes.of({ [snippetScopeAttribute]: documentId }),
        );
      }

      baseExtensions.push(
        completionMenuState,
        autocompletion({
          // `completionKeys` instead, whose Enter starts a new line in code.
          defaultKeymap: false,
          addToOptions: [colorSwatch],
          override: [
            // `@` date menu on task lines; returns nothing unless Tasks is on.
            taskDateCompletionSource,
            // `{{` macros; returns nothing unless the document is a template.
            templateMacroCompletionSource,
            ...(slashMenuEnabled
              ? [
                  // The sources call these only on input, never during render;
                  // the compiler cannot see that through the closures.
                  // eslint-disable-next-line react-hooks/refs
                  createSlashCommandCompletionSource({
                    applyFormat: (format) => applyFormatRef.current?.(format),
                    insertBlock,
                    insertInline,
                    hostCommands,
                    extensionCommands: extensionSlashCommands,
                  }),
                  // The `:::` fence is the other way into the same items, so it
                  // rides the same settings toggle: turning the insert menu off
                  // has to turn off every way of reaching it.
                  // eslint-disable-next-line react-hooks/refs
                  createDirectiveCompletionSource({
                    applyFormat: (format) => applyFormatRef.current?.(format),
                    insertBlock,
                    insertInline,
                    hostCommands,
                    extensionCommands: extensionSlashCommands,
                  }),
                ]
              : []),
            // Enabled extensions' completion sources (calc's operands inside
            // `:calc[…]` and `:::calc`). Not gated on the insert-menu toggle:
            // they complete the document's own names, which an author who never
            // opens a menu still needs spelled correctly.
            ...editorModules.flatMap((editorModule) => {
              try {
                return [
                  ...(editorModule.completions?.(
                    createRenderContext(documentExtensions, editorModule.manifestId),
                  ) ?? []),
                ];
              } catch (cause) {
                console.error(`Completions for "${editorModule.manifestId}" failed`, cause);
                return [];
              }
            }),
            // Language names on a fence's opening line, with starter code for
            // a new block. Scoped to that one position, so it is always on.
            codeLanguageCompletionSource,
            // Everything inside code, by the language under the caret, and raw
            // HTML in the text.
            createCodeCompletionSource({ opensByItself: codeSuggestionsEnabled }),
            createWikiLinkCompletionSource(
              wikiLinkMapStore,
              wikiCompletionDismissal,
              embedSessionToken,
            ),
            createAssetCompletionSource({
              documentId,
              shareLinkId,
              embedSessionToken,
              onResolvedAsset(asset) {
                setAssetUploadError(null);
                setAssetLinkMap((current) => ({
                  ...current,
                  [asset.id]: {
                    id: asset.id,
                    kind: asset.kind,
                    displayName: asset.displayName,
                    altText: asset.altText,
                    mimeType: asset.mimeType,
                    sizeBytes: asset.sizeBytes,
                    url: asset.url,
                    displayUrl: asset.kind === "image" ? withRendition(asset.url, "display") : null,
                  },
                }));
              },
              onError(message) {
                setAssetUploadError(message);
              },
            }),
          ],
        }),
      );

      if (activeCollabSession) {
        return [
          ...baseExtensions,
          yCollab(activeCollabSession.ytext, activeCollabSession.provider.awareness, {
            undoManager: activeCollabSession.undoManager,
          }),
          // Collaborators inside rendered tables/callouts, where y-codemirror's
          // carets are hidden with the source text.
          ...(editorMode === "live" && activeCollabSession.provider.awareness
            ? [liveRemoteBlockPresence(activeCollabSession.ytext, activeCollabSession.provider.awareness)]
            : []),
          // Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z: this user's own edits only.
          Prec.high(keymap.of(yUndoManagerKeymap)),
        ];
      }

      // CodeMirror binds Ctrl+Shift+Z only on Linux and macOS; Windows too.
      return [...baseExtensions, keymap.of([{ key: "Mod-Shift-z", run: redo, preventDefault: true }])];
    },
    [
      configureAssetGroup,
      activeCollabSession,
      editorMode,
      wikiCompletionDismissal,
      toolbarCaret,
      editorBindings,
      editorShortcutsEnabled,
      assetLinkMap,
      wikiLinkMap,
      wikiLinkMapStore,
      documentId,
      shareLinkId,
      embedSessionToken,
      documentExtensions,
      ownedByViewer,
      editorModules,
      runEditorCommand,
      extensionSlashCommands,
      slashMenuEnabled,
      codeSuggestionsEnabled,
      tasksEnabled,
      templateAuthoring,
      toggleReadTask,
      liveContributions,
      anchorSurface,
      openLink,
      isUnresolvedTitle,
      liveSnippetScope,
    ],
  );

  useEffect(() => {
    if (!dirty || saving) {
      return;
    }

    const autosaveTimer = window.setTimeout(() => {
      void saveDocument();
    }, 1500);

    return () => window.clearTimeout(autosaveTimer);
  }, [dirty, saveDocument, saving, titleValue, markdownValue]);

  const assetUploads = useAssetUploads({
    documentId,
    shareLinkId,
    bearerToken: embedSessionToken,
    autoDismissMs: 2500,
    // Each file lands at the cursor when it finishes: keep them in order.
    concurrency: 1,
    onUploaded: (asset) => {
      setAssetLinkMap((current) => ({
        ...current,
        [asset.id]: {
          id: asset.id,
          kind: asset.kind,
          displayName: asset.displayName,
          altText: asset.displayName,
          mimeType: asset.mimeType,
          sizeBytes: asset.sizeBytes,
          url: asset.url,
          displayUrl: asset.kind === "image" ? withRendition(asset.url, "display") : null,
        },
      }));

      // Large uploads can take minutes; insert into whichever view is live
      // now (a mode switch recreates it), at the current cursor.
      const view = viewRef.current;
      if (view) {
        insertMarkdownAtSelection(view, `${asset.markdown}
`);
      }
    },
  });
  const enqueueAssetUpload = assetUploads.enqueue;

  const uploadAssetFile = useCallback(
    async (file: File, view: EditorView | null = viewRef.current) => {
      if (!view) {
        return;
      }

      setAssetUploadError(null);
      enqueueAssetUpload([file]);
    },
    [enqueueAssetUpload],
  );
  assetUploadHandlerRef.current = uploadAssetFile;

  const applyFormat = useCallback((format: MarkdownFormat) => {
    const view = viewRef.current;

    if (!view) {
      return;
    }

    if (format === "imageUpload") {
      assetInputRef.current?.click();
      return;
    }

    if (format === "paragraph") {
      clearBlockStyle(view);
      return;
    }

    if (format === "assetGroup") {
      insertAssetGroup(view);
      return;
    }

    if (format === "bold") {
      toggleInlineFormat(view, "bold");
      return;
    }

    if (format === "italic") {
      toggleInlineFormat(view, "italic");
      return;
    }

    if (format === "inlineCode") {
      toggleInlineFormat(view, "code");
      return;
    }

    if (format === "link") {
      editorCommandById["editor.link"](view);
      return;
    }

    if (format === "codeFence") {
      toggleCodeFence(view);
      return;
    }

    if (format === "table") {
      // The first header is selected, so typing names the column.
      insertBlock(view, "| Column | Column |\n| --- | --- |\n| Value | Value |", 2, "Column".length);
      return;
    }

    if (format === "region") {
      insertVaultRegion(view);
      return;
    }

    if (format === "horizontalRule") {
      insertBlock(view, "---", null);
      return;
    }

    if (format === "svgDrawing" || format === "htmlDrawing") {
      insertVisualStarter(view, visualStarters[format === "svgDrawing" ? "svg" : "html"]);
      return;
    }

    const linePrefix: Record<MarkdownFormat, string | null> = {
      paragraph: null,
      heading1: "# ",
      heading2: "## ",
      heading3: "### ",
      bulletList: "- ",
      orderedList: "",
      taskList: "- [ ] ",
      blockquote: "> ",
      bold: null,
      italic: null,
      link: null,
      inlineCode: null,
      imageUpload: null,
      assetGroup: null,
      codeFence: null,
      table: null,
      region: null,
      horizontalRule: null,
      svgDrawing: null,
      htmlDrawing: null,
    };
    const prefix = linePrefix[format];

    if (format === "orderedList") {
      toggleLinePrefix(view, "1. ", format);
      return;
    }

    if (prefix) {
      toggleLinePrefix(view, prefix, format);
    }
  }, []);
  applyFormatRef.current = applyFormat;

  // Command palette actions reach the active editor through the document
  // command bus: an extension's commands as `extension:<command id>`, a no-op
  // unless its editor module is loaded.
  useEffect(() => {
    return subscribeToDocumentCommand((type) => {
      if (type.startsWith("extension:")) {
        const view = viewRef.current;
        if (view) runEditorCommand(view, type.slice("extension:".length));
      }
    });
  }, [runEditorCommand]);

  const updateSelectedAssetAttributes = useCallback(
    (nextAttributes: Partial<AssetEmbedAttributes>) => {
      const view = viewRef.current;

      if (!view) {
        return;
      }

      const current = findAssetEmbedAtSelection(view, assetLinkMap);

      if (!current) {
        setSelectedAssetEmbed(null);
        return;
      }

      const attributes = {
        ...current.parsed.attributes,
        ...nextAttributes,
      };
      const nextSource = formatAssetEmbedSource(current.parsed, attributes);
      const nextSelection = EditorSelection.cursor(current.from);

      view.dispatch({
        changes: { from: current.from, to: current.to, insert: nextSource },
        selection: nextSelection,
        scrollIntoView: true,
      });
      setSelectedAssetEmbed(
        findAssetEmbedInLine(current.from, nextSource, assetLinkMap),
      );
      view.focus();
    },
    [assetLinkMap],
  );

  const updateSelectedAssetGroupAttributes = useCallback(
    (nextAttributes: Partial<AssetGroupAttributes>) => {
      const view = viewRef.current;

      if (!view || !selectedAssetGroup) {
        return;
      }

      const current = findCurrentAssetGroupSelection(
        view,
        selectedAssetGroup,
      );

      if (!current) {
        setSelectedAssetGroup(null);
        return;
      }

      const attributes = {
        ...current.attributes,
        ...nextAttributes,
      };
      const startLine = view.state.doc.line(current.startLine);
      const nextFence = formatAssetGroupFence(attributes);

      view.dispatch({
        changes: {
          from: startLine.from,
          to: startLine.to,
          insert: nextFence,
        },
        scrollIntoView: false,
      });

      const nextBlock =
        getMarkdownLiveBlocks(view.state).find(
          (block) =>
            block.kind === "assetGroup" &&
            block.startLine === current.startLine,
        ) ?? null;

      if (nextBlock?.kind === "assetGroup") {
        setSelectedAssetGroup({
          from: nextBlock.from,
          to: nextBlock.to,
          startLine: nextBlock.startLine,
          endLine: nextBlock.endLine,
          source: nextBlock.source,
          attributes: nextBlock.attributes,
          childCount: nextBlock.children.length,
        });
      }
    },
    [selectedAssetGroup],
  );

  const applyAssetWidthDraft = useCallback(() => {
    const attributes = parseAssetEmbedAttributesFromDraft(assetWidthDraft);

    if (attributes) {
      updateSelectedAssetAttributes(attributes);
    }
  }, [assetWidthDraft, updateSelectedAssetAttributes]);

  const changeEditorMode = useCallback(
    (nextMode: EditorMode) => {
      if (editorMode === nextMode) {
        return;
      }

      if (editorMode === "read" || nextMode === "read") {
        const latestMarkdown =
          isCollaborative && collabSession
            ? collabSession.ytext.toString()
            : markdownValueRef.current;

        markdownValueRef.current = latestMarkdown;
        setMarkdownValue(latestMarkdown);
        setEditorMountMarkdown(latestMarkdown);
      }

      setEditorMode(nextMode);

      // Into an editable mode: give the editor focus, so typing after a click
      // on the mode switcher lands in the document, not on the button. Two
      // frames: leaving Read mode mounts a new view first.
      if (nextMode !== "read") {
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(() => viewRef.current?.focus()),
        );
      }
    },
    [collabSession, editorMode, isCollaborative],
  );


  // Jumps to a line, e.g. from the task agenda (`lib/editor-jump-events.ts`).
  // A retained jump waits for the view that will stay: with collaboration, the
  // local view mounted first is replaced once the room syncs and its lines may
  // be stale. A dead collab server must not strand the jump, hence
  // `disconnected`. `viewEpoch` re-runs this when a new view mounts.
  const jumpViewReady =
    editorMode !== "read" &&
    (!collaboration || isCollaborative || collabStatus === "disconnected");

  useEffect(() => {
    const view = viewRef.current;

    if (!jumpViewReady || !view?.dom.isConnected) {
      return;
    }

    const jump = consumeEditorJump(documentId);

    if (jump) {
      applyEditorJump(view, jump);
    }
  }, [documentId, jumpViewReady, viewEpoch]);

  // A new document's `{{cursor}}`, handed off once by the New document dialog
  // (`lib/new-document-caret.ts`): claimed by the view that will stay, as a
  // jump is, so the text it points into has loaded (through the collaboration
  // sync when there is one). A board's editor is its hidden Markdown panel,
  // where a caret would be lost, so there the offset is dropped.
  useEffect(() => {
    const view = viewRef.current;

    if (!jumpViewReady || !view?.dom.isConnected) {
      return;
    }

    const caret = claimNewDocumentCaret(documentId);

    if (caret && !isBoard) {
      placeNewDocumentCaret(view, caret, editorMode === "live");
    }
  }, [documentId, editorMode, isBoard, jumpViewReady, viewEpoch]);

  useEffect(() => {
    return subscribeToEditorJumps((jump) => {
      if (jump.documentId !== documentId) {
        return;
      }

      // Read mode has no lines to jump to: switch to Live and let the effect
      // above claim the retained jump once the editor view mounts.
      if (editorMode === "read") {
        changeEditorMode("live");
        return;
      }

      const view = viewRef.current;

      if (jumpViewReady && view?.dom.isConnected) {
        consumeEditorJump(documentId);
        applyEditorJump(view, jump);
      }
    });
  }, [changeEditorMode, documentId, editorMode, jumpViewReady]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveDocument();
  }

  const statusIcon = saving ? (
    <Loader2 data-icon="inline-start" className="size-4 animate-spin" />
  ) : saveError ? (
    <AlertCircle data-icon="inline-start" className="size-4" />
  ) : dirty ? (
    <Save data-icon="inline-start" className="size-4" />
  ) : (
    <CheckCircle2 data-icon="inline-start" className="size-4" />
  );
  const statusText = saving
    ? "Saving..."
    : saveError
      ? saveError
      : dirty
        ? "Unsaved changes"
        : lastSavedAt
          ? `Saved ${lastSavedAt.toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })}`
          : "Saved";
  const collaborationStatusText =
    collabStatus === "connected"
      ? "Live collaboration connected"
      : collabStatus === "connecting"
        ? "Connecting live collaboration..."
        : collabStatus === "disconnected"
          ? "Live collaboration disconnected"
          : "Local Markdown draft";
  // Not after a revocation: the server would refuse the save anyway.
  const showManualSave =
    !accessRevoked && (Boolean(saveError) || (collaboration && collabStatus === "disconnected"));
  const toggleBoardSource = (open = !boardSourceOpen) => {
    setBoardSourceOpen(open);
    // The panel is the editor, which Read mode doesn't mount.
    if (open && editorMode === "read") changeEditorMode("source");
  };
  // "Show in Markdown": open the panel and select those lines (0-based, `to` exclusive).
  const revealBoardLines = (from: number, to: number) => {
    toggleBoardSource(true);
    setTimeout(() => {
      const view = viewRef.current;
      if (!view) return;
      const doc = view.state.doc;
      const first = doc.line(Math.min(from + 1, doc.lines));
      let lastNumber = Math.min(Math.max(to, from + 1), doc.lines);
      while (lastNumber > first.number && !doc.line(lastNumber).text.trim()) lastNumber -= 1;
      const last = doc.line(lastNumber);
      view.dispatch({
        selection: { anchor: first.from, head: last.to },
        effects: EditorView.scrollIntoView(first.from, { y: "center" }),
      });
      view.focus();
    }, 60);
  };
  const startBoardSourceResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = boardSourceWidth;
    const max = Math.min(900, window.innerWidth * 0.65);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const move = (moveEvent: PointerEvent) => {
      setBoardSourceWidth(Math.round(Math.max(300, Math.min(max, startWidth - (moveEvent.clientX - startX)))));
    };
    const up = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const changeTitle = (nextTitle: string) => {
    titleValueRef.current = nextTitle;
    setTitleValue(nextTitle);
    dispatchWorkspaceDocumentChanged({
      id: documentId,
      title: nextTitle.trim() || "Untitled document",
      href: `/docs/${documentId}`,
    });
    setDirty(true);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={cn(
        "vault-editor-canvas",
        // A board is a canvas filling the pane; a page keeps its margins.
        isBoard ? "vault-editor-canvas--board" : "min-h-full px-4 py-6 sm:px-8 sm:py-8 lg:px-14 lg:py-10",
      )}
    >
      <div
        className={cn(
          "vault-editor-column relative flex w-full flex-col",
          isBoard ? "vault-editor-column--board" : "mx-auto min-h-full max-w-[56rem] gap-5",
        )}
      >
        {!isBoard ? (
          <EditorOutline
            markdown={markdownValue}
            mode={editorMode}
            viewRef={viewRef}
            viewEpoch={viewEpoch}
            previewRef={readPreviewRef}
          />
        ) : null}
        {isBoard ? (
          <BoardBar
            folderPath={folderPath}
            icon={pageArt.icon}
            onSetIcon={embedSessionToken ? null : (icon) => setFrontmatterValue("icon", icon)}
            title={titleValue}
            onTitleChange={changeTitle}
            progress={boardStats ?? { total: 0, done: 0, doing: 0 }}
            sourceOpen={boardSourceOpen}
            onToggleSource={() => toggleBoardSource()}
            filter={boardFilter}
            onFilterChange={setBoardFilter}
            extras={
              <>
                {!embedSessionToken ? <BacklinksChip documentId={documentId} /> : null}
                <CollaborationPresence users={presenceUsers} />
              </>
            }
            properties={
              <DocumentPropertiesControls
                markdown={markdownValue}
                inheritedTags={inheritedTags}
                onChange={applyDocumentMetadata}
                defaultExpanded
              />
            }
          />
        ) : null}
        <div className={cn("vault-editor-toolbar-row flex items-center gap-3", isBoard && "hidden")}>
          {editorMode !== "read" && !isBoard ? (
            <div className="min-w-0 flex-1">
              <MarkdownToolbar
                onFormat={applyFormat}
                onFocusEditor={() => viewRef.current?.focus()}
                caretStore={toolbarCaret}
                extensionModules={editorModules}
                onRunExtensionCommand={(commandId) => {
                  const view = viewRef.current;
                  if (view) runEditorCommand(view, commandId);
                }}
              />
              <input
                ref={assetInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.currentTarget.value = "";

                  if (file) {
                    void uploadAssetFile(file);
                  }
                }}
              />
            </div>
          ) : (
            <div className="min-w-0 flex-1" />
          )}
          {!isBoard ? <CollaborationPresence users={presenceUsers} /> : null}
          {/* The page's own views; a board has Board | Source in its header. */}
          {!isBoard ? <EditorModeSwitch mode={editorMode} onChange={changeEditorMode} /> : null}
        </div>
        <UploadProgressList
          items={assetUploads.items}
          onCancel={assetUploads.cancel}
          onDismiss={assetUploads.dismiss}
          className="max-w-md"
        />
        {assetUploadError ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {assetUploadError}
          </p>
        ) : null}
        {/* Live mode formats a selected image from its floating toolbar
            (`live-object-tools.tsx`); this panel serves Source mode. */}
        {editorMode === "source" && selectedAssetEmbed ? (
          <AssetEmbedControls
            selected={selectedAssetEmbed}
            widthDraft={assetWidthDraft}
            onWidthDraftChange={setAssetWidthDraft}
            onApplyWidth={applyAssetWidthDraft}
            onChangeAttributes={updateSelectedAssetAttributes}
          />
        ) : null}
        {editorMode !== "read" && selectedAssetGroup ? (
          <AssetGroupControls
            selected={selectedAssetGroup}
            onClose={() => setSelectedAssetGroup(null)}
            onChangeAttributes={updateSelectedAssetGroupAttributes}
          />
        ) : null}
        {!isBoard ? (
        <DocumentPageArt
          documentId={documentId}
          icon={pageArt.icon}
          coverAssetId={pageArt.coverAssetId}
          editing={
            embedSessionToken
              ? null
              : {
                  onSetIcon: (icon) => setFrontmatterValue("icon", icon),
                  onPickCover: () => void pickCover(),
                  onRemoveCover: () => setFrontmatterValue("cover", null),
                }
          }
        />
        ) : null}
        {/* One line tall even while empty: the backlinks chip arrives after the
            page does, and the title must not jump down when it lands. It also
            keeps the title at the same height from one document to the next. */}
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-1",
            isBoard && "hidden",
            !embedSessionToken && "min-h-4",
          )}
        >
          <DocumentFolderPath path={folderPath} />
          {/* Signed-in workspace only: an embed session has no user to ask as. */}
          {!embedSessionToken && !isBoard ? <BacklinksChip documentId={documentId} /> : null}
        </div>
        {isBoard ? null : editorMode === "read" ? (
          <h1 className="vault-editor-title w-full text-4xl font-semibold leading-[1.02] tracking-tight sm:text-5xl lg:text-6xl vault-display">
            {titleValue || "Untitled document"}
          </h1>
        ) : (
          <input
            name="title"
            value={titleValue}
            onChange={(event) => changeTitle(event.target.value)}
            className="vault-editor-title w-full bg-transparent text-4xl font-semibold leading-[1.02] tracking-tight outline-none sm:text-5xl lg:text-6xl vault-display"
            aria-label="Document title"
          />
        )}
        {editorMode === "live" && !isBoard ? (
          <DocumentPropertiesControls
            markdown={markdownValue}
            inheritedTags={inheritedTags}
            onChange={applyDocumentMetadata}
          />
        ) : null}
        {/* Overlay host wraps only the content region so overlay coordinates
            track the document body, not the toolbar/title/properties chrome
            above it. */}
        <DocumentOverlayHost
          className={isBoard ? "vault-board-host" : undefined}
          documentId={documentId}
          // The source editor measures lines itself; the Read preview is a
          // rendered page the host reads its tags from.
          anchorSurface={editorMode !== "read" ? anchorSurface : null}
          markdown={markdownValue}
          overlays={
            documentExtensions ? (
              <ExtensionOverlayLayer
                extensions={documentExtensions}
                links={{ wikiLinks: wikiLinkMap, assetLinks: assetLinkMap }}
                editorModules={editorModules}
              />
            ) : undefined
          }
        >
        <div
          // Where the room stands, for tools that must wait for the collaborative
          // editor (the e2e suite's `openDoc`): the server always renders
          // "pending" or "off", and "synced" lands in the commit that replaces
          // the local editor with the collaborative one.
          data-collab={
            !collaboration
              ? "off"
              : isCollaborative
                ? "synced"
                : collabStatus === "disconnected"
                  ? "offline"
                  : "pending"
          }
          className={cn(
            "vault-markdown-editor bg-transparent text-card-foreground",
            isBoard ? "vault-board-surface" : "min-h-[calc(100svh-12rem)] overflow-visible",
            `vault-markdown-editor-${editorMode}`,
          )}
        >
          <div
            className={cn(
              isBoard
                ? cn("vault-board-stage", boardSourceOpen && "is-source")
                : "min-h-[calc(100svh-18rem)] lg:min-h-[520px]",
            )}
          >
            {isBoard ? (
              <DocumentBoard
                markdown={markdownValue}
                documentId={documentId}
                onChange={boardEditable ? replaceMarkdown : undefined}
                onReveal={embedSessionToken ? undefined : revealBoardLines}
                sourceOpen={boardSourceOpen}
                onToggleSource={() => toggleBoardSource()}
                filter={boardFilter}
                onFilterChange={setBoardFilter}
              />
            ) : null}
            {editorMode !== "read" ? (
              // On a board, the Markdown panel beside it; hidden, it still
              // carries collaboration and saving for the board's edits. Its
              // header sits inside this wrapper, never beside it, so the editor
              // keeps its place in the tree (and its state) as the panel opens.
              <div
                className={isBoard ? (boardSourceOpen ? "vault-board-source" : "hidden") : undefined}
                style={isBoard ? ({ "--board-source-width": `${boardSourceWidth}px` } as CSSProperties) : undefined}
              >
              {isBoard ? (
                <>
                  <div
                    role="separator"
                    aria-label="Resize the Markdown panel"
                    aria-orientation="vertical"
                    className="vault-board-source-resize"
                    onPointerDown={startBoardSourceResize}
                  />
                  <div className="vault-board-source-head">
                    <p>Markdown</p>
                    <span className="vault-board-source-hint">Board edits highlight here</span>
                    <button
                      type="button"
                      onClick={() => toggleBoardSource(false)}
                      aria-label="Hide Markdown"
                      title="Hide Markdown"
                    >
                      <PanelRightClose className="size-4" />
                    </button>
                  </div>
                </>
              ) : null}
              <DocumentCanvas
                documentId={documentId}
                snippetCss={liveSnippetCss || null}
                nonce={snippetNonce}
                scopeElement="cm-content"
              >
                <CodeMirror
                  key={`${collaborationKey}:${isCollaborative ? "collab" : "local"}`}
                  value={
                    isCollaborative
                      ? editorMountMarkdown
                      : markdownValue
                  }
                  extensions={extensions}
                  basicSetup={basicSetup}
                  onCreateEditor={(view) => {
                    viewRef.current = view;
                    restoreEditorSelection(view, documentId);
                    anchorSurface.attach(view);
                    setViewEpoch((epoch) => epoch + 1);
                    setSelectedAssetEmbed(
                      findAssetEmbedAtSelection(view, assetLinkMap),
                    );
                  }}
                  onChange={handleEditorChange}
                  editable={!accessRevoked}
                  readOnly={Boolean(accessRevoked)}
                  theme="none"
                />
              </DocumentCanvas>
              </div>
            ) : null}
            {editorMode === "read" && !isBoard ? (
              <div
                ref={readPreviewRef}
                onClick={(event) => {
                  const unresolved = (event.target as HTMLElement).closest<HTMLElement>("[data-wiki-target]");
                  if (unresolved?.dataset.wikiTarget && !embedSessionToken) {
                    event.preventDefault();
                    void openLink(
                      { kind: "wiki", target: unresolved.dataset.wikiTarget, fragment: null },
                      { newTab: event.ctrlKey || event.metaKey },
                    );
                    return;
                  }
                  // A rendered link to another page of the app navigates in
                  // place rather than reloading everything. Not in the Den
                  // embed, whose links leave the frame.
                  const href = embedSessionToken ? null : inAppHrefFromClick(event);
                  if (href) {
                    event.preventDefault();
                    router.push(href);
                  }
                }}
                className="vault-markdown-editor-preview-pane min-h-[calc(100svh-18rem)] py-5 sm:min-h-[520px] sm:py-8"
              >
                <DocumentCanvas
                  documentId={documentId}
                  snippetCss={snippetCss || null}
                  nonce={snippetNonce}
                >
                  <MarkdownDocument
                    markdown={markdownValue}
                    wikiLinks={wikiLinkMap}
                    assetLinks={assetLinkMap}
                    contained={false}
                    extensions={documentExtensions}
                    runScripts={ownedByViewer}
                  />
                </DocumentCanvas>
              </div>
            ) : null}
          </div>
        </div>
        </DocumentOverlayHost>
        {readTaskPending && editorMode === "live" ? <p role="status" className="mt-3 text-sm text-muted-foreground">Updating repeating task?</p> : null}
        {readTaskError ? <p role="alert" className="mt-3 text-sm text-destructive">{readTaskError}</p> : null}
        {dialogRequest ? (
          <ExtensionDialog
            key={dialogRequest.key}
            request={dialogRequest}
            editorModules={editorModules}
            context={{
              documentId,
              folderId,
              settings: documentExtensions?.settings[dialogRequest.extensionId] ?? {},
            }}
            onClose={settleDialog}
          />
        ) : null}
        {blockMenu ? <BlockMenu request={blockMenu} documentId={documentId} onClose={closeBlockMenu} /> : null}
        {linkHover ? (
          <ExtensionLinkHoverCard
            // Keyed on the link so moving between two links remounts the card
            // rather than sliding one popup across the page.
            key={`${linkHover.link.resolved ? "link" : "unresolved"}:${linkHover.link.target}`}
            hover={linkHover}
            extensions={documentExtensions}
            onAction={(command, args) => {
              setLinkHover(null);
              const view = viewRef.current;
              if (view) runEditorCommand(view, command, args);
            }}
            onClose={() => setLinkHover(null)}
          />
        ) : null}
        <p className="sr-only" aria-live="polite">
          {statusText}. {collaborationStatusText}.
        </p>
        {accessRevoked ? (
          <div
            role="alert"
            className="flex flex-col justify-between gap-3 border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm sm:flex-row sm:items-center"
          >
            <p>
              {accessRevokedMessage(accessRevoked)} The editor is read-only now; nothing typed here is saved.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        ) : null}
        {showManualSave ? (
          <div className="flex flex-col justify-between gap-3 border border-border/70 bg-card/80 px-4 py-3 text-sm text-muted-foreground shadow-[0_18px_60px_-55px_rgba(0,0,0,0.55)] sm:flex-row sm:items-center">
            <div className="flex flex-col gap-1">
            <p className="flex items-center gap-2">
              {statusIcon}
              {statusText}
            </p>
            <p className="text-xs">{collaborationStatusText}</p>
            {saveError ? (
              <p className="text-xs text-destructive">Try again in a moment.</p>
            ) : null}
            </div>
            <Button type="submit" size="lg" disabled={!dirty || saving}>
              <Save data-icon="inline-start" />
              Save changes
            </Button>
          </div>
        ) : null}
      </div>
      {assetPickRequest ? (
        <ContentPickerDialog
          open
          onOpenChange={(open) => {
            if (!open) settleAssetPick(null);
          }}
          filter={{ kinds: [...assetPickRequest.kinds] }}
          title={assetPickRequest.title ?? "Pick an asset"}
          onSelect={(asset) => settleAssetPick(asset)}
        />
      ) : null}
    </form>
  );
}

function colorFromString(value: string) {
  const colors = ["#2563eb", "#16a34a", "#dc2626", "#9333ea", "#0891b2"];
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) % colors.length;
  }

  return colors[hash];
}

function AssetEmbedControls({
  selected,
  widthDraft,
  onWidthDraftChange,
  onApplyWidth,
  onChangeAttributes,
}: {
  selected: SelectedAssetEmbed;
  widthDraft: string;
  onWidthDraftChange: (value: string) => void;
  onApplyWidth: () => void;
  onChangeAttributes: (attributes: Partial<AssetEmbedAttributes>) => void;
}) {
  const attributes = selected.parsed.attributes;
  const widthValue = attributes.customWidth ? "custom" : attributes.width;

  return (
    <div className="vault-asset-format-panel" aria-label="Selected asset formatting">
      <div className="vault-asset-format-panel-header">
        <span className="vault-asset-format-label">Asset</span>
        <span className="truncate text-muted-foreground">
          {selected.asset?.displayName ?? selected.parsed.label ?? selected.parsed.assetId}
        </span>
      </div>
      <div className="vault-asset-format-row">
        <AssetFormatSegment
          label="Layout"
          value={attributes.layout}
          options={[
            ["block", "Block"],
            ["wrap", "Wrap"],
            ["inline", "Inline"],
          ]}
          onChange={(layout) => onChangeAttributes({ layout })}
        />
        <AssetFormatSegment
          label="Align"
          value={attributes.align}
          options={[
            ["left", "Left"],
            ["center", "Center"],
            ["right", "Right"],
          ]}
          onChange={(align) => onChangeAttributes({ align })}
        />
        <label className="vault-asset-format-field vault-asset-format-width-select">
          <span>Width</span>
          <select
            value={widthValue}
            onChange={(event) => {
              const value = event.currentTarget.value;

              if (value === "custom") {
                const customWidth = attributes.customWidth ?? "320px";
                onWidthDraftChange(customWidth);
                onChangeAttributes({
                  width: "medium",
                  customWidth,
                });
                return;
              }

              onChangeAttributes({
                width: value as AssetEmbedWidthPreset,
                customWidth: null,
              });
            }}
          >
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
            <option value="full">Full</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        {widthValue === "custom" ? (
          <label className="vault-asset-format-field vault-asset-format-width-input">
            <span>Value</span>
            <input
              value={widthDraft}
              placeholder="320px or 50%"
              onChange={(event) => onWidthDraftChange(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onApplyWidth();
                }
              }}
            />
            <button type="button" onClick={onApplyWidth}>
              Apply
            </button>
          </label>
        ) : null}
        <label className="vault-asset-format-field vault-asset-format-text">
          <span>Caption</span>
          <input
            key={`caption:${selected.parsed.source}`}
            defaultValue={attributes.caption ?? ""}
            placeholder="Optional caption"
            onBlur={(event) =>
              onChangeAttributes({
                caption: event.currentTarget.value.trim() || null,
              })
            }
          />
        </label>
        <label className="vault-asset-format-field vault-asset-format-text">
          <span>Alt</span>
          <input
            key={`alt:${selected.parsed.source}`}
            defaultValue={attributes.alt ?? ""}
            placeholder="Alt text"
            onBlur={(event) =>
              onChangeAttributes({
                alt: event.currentTarget.value.trim() || null,
              })
            }
          />
        </label>
      </div>
    </div>
  );
}

function AssetGroupControls({
  selected,
  onClose,
  onChangeAttributes,
}: {
  selected: LiveAssetGroupSelection;
  onClose: () => void;
  onChangeAttributes: (attributes: Partial<AssetGroupAttributes>) => void;
}) {
  const attributes = selected.attributes;

  return (
    <div
      className="vault-asset-format-panel vault-asset-group-format-panel"
      aria-label="Selected asset group formatting"
    >
      <div className="vault-asset-format-panel-header">
        <Grid3x3 className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="vault-asset-format-label">Group</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {selected.childCount} item{selected.childCount === 1 ? "" : "s"}
        </span>
        <button
          type="button"
          className="vault-asset-format-close"
          aria-label="Close group controls"
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="vault-asset-format-row">
        <AssetFormatSegment<AssetGroupColumns>
          label="Columns"
          value={attributes.columns}
          options={[
            ["auto", "Auto"],
            ["2", "2"],
            ["3", "3"],
            ["4", "4"],
          ]}
          onChange={(columns) => onChangeAttributes({ columns })}
        />
        <AssetFormatSegment<AssetGroupGap>
          label="Gap"
          value={attributes.gap}
          options={[
            ["small", "S"],
            ["medium", "M"],
            ["large", "L"],
          ]}
          onChange={(gap) => onChangeAttributes({ gap })}
        />
        <AssetFormatSegment<AssetGroupAlign>
          label="Align"
          value={attributes.align}
          options={[
            ["left", "Left"],
            ["center", "Center"],
            ["right", "Right"],
          ]}
          onChange={(align) => onChangeAttributes({ align })}
        />
        <AssetFormatSegment<AssetGroupWidth>
          label="Width"
          value={attributes.width}
          options={[
            ["medium", "M"],
            ["large", "L"],
            ["full", "Full"],
          ]}
          onChange={(width) => onChangeAttributes({ width })}
        />
        <label className="vault-asset-format-field vault-asset-format-text vault-asset-group-caption-field">
          <span>Caption</span>
          <input
            key={`group-caption:${selected.source}`}
            defaultValue={attributes.caption ?? ""}
            placeholder="Shared caption"
            onBlur={(event) =>
              onChangeAttributes({
                caption: event.currentTarget.value.trim() || null,
              })
            }
          />
        </label>
      </div>
    </div>
  );
}

function AssetFormatSegment<TValue extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: TValue;
  options: Array<[TValue, string]>;
  onChange: (value: TValue) => void;
}) {
  return (
    <div className="vault-asset-format-segment" aria-label={label}>
      <span>{label}</span>
      <div>
        {options.map(([optionValue, optionLabel]) => (
          <button
            key={optionValue}
            type="button"
            aria-pressed={value === optionValue}
            onClick={() => onChange(optionValue)}
          >
            {optionLabel}
          </button>
        ))}
      </div>
    </div>
  );
}

function DocumentPropertiesControls({
  markdown,
  inheritedTags,
  onChange,
  defaultExpanded = false,
}: {
  markdown: string;
  inheritedTags?: string[];
  onChange: (metadata: ParsedDocumentMetadata) => void;
  /** Open from the start (in the board header's popover). */
  defaultExpanded?: boolean;
}) {
  const metadata = useMemo(() => parseDocumentMetadata(markdown), [markdown]);
  const folderTags = useMemo(
    // A folder tag the author also wrote in frontmatter is theirs to edit, so
    // it stays in the editable field and is not repeated as a locked chip.
    () => (inheritedTags ?? []).filter((tag) => !metadata.tags.includes(tag)),
    [inheritedTags, metadata.tags],
  );
  const summaryTags = useMemo(
    () => [...metadata.tags, ...folderTags],
    [folderTags, metadata.tags],
  );
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [draft, setDraft] = useState(() => toMetadataDraft(metadata));

  useEffect(() => {
    setDraft(toMetadataDraft(metadata));
  }, [metadata]);

  function applyDraft(nextDraft = draft) {
    onChange({
      tags: nextDraft.tags
        .split(/\s+/)
        .map((tag) => tag.trim())
        .filter(Boolean),
      aliases: nextDraft.aliases
        .split(/\r?\n/)
        .map((alias) => alias.trim())
        .filter(Boolean),
      summary: nextDraft.summary.trim() || null,
      status: nextDraft.status.trim() || null,
      project: nextDraft.project.trim() || null,
    });
  }

  return (
    <section className="rounded-md border border-border/70 bg-card/45 text-sm text-card-foreground">
      <button
        type="button"
        onClick={() => setExpanded((current) => !current)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left"
      >
        <span className="flex items-center gap-2 font-medium">
          <SlidersHorizontal className="size-4 text-muted-foreground" />
          Properties
        </span>
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {summaryTags.length > 0 ? (
            <span className="hidden min-w-0 truncate sm:inline">
              {summaryTags.slice(0, 4).join(" ")}
            </span>
          ) : (
            <span>Frontmatter</span>
          )}
          <span aria-hidden="true">{expanded ? "-" : "+"}</span>
        </span>
      </button>

      {expanded ? (
        <div className="grid gap-3 border-t border-border/60 p-3">
          <label className="grid gap-1.5">
            <span className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
              <Tags className="size-3.5" />
              Tags
            </span>
            <TagAutocompleteInput
              value={draft.tags}
              onChange={(value) =>
                setDraft((current) => ({ ...current, tags: value }))
              }
              onCommit={(value) => applyDraft({ ...draft, tags: value })}
              placeholder="tag1 tag2 ..."
              inputClassName="h-9 w-full rounded-md border border-border/70 bg-background px-3 font-mono text-sm outline-none transition focus:border-primary/60"
            />
            <span className="text-xs text-muted-foreground">
              Separate tags with spaces. Use underscores for multi-word tags.
            </span>
            {folderTags.length > 0 ? (
              <div className="grid gap-1.5 pt-1">
                <span className="text-xs text-muted-foreground">
                  From this document&apos;s folders — change them in the
                  folder&apos;s settings.
                </span>
                <InheritedTagList tags={folderTags} />
              </div>
            ) : null}
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Status
              </span>
              <input
                value={draft.status}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    status: event.target.value,
                  }))
                }
                onBlur={() => applyDraft()}
                placeholder="draft"
                className="h-9 rounded-md border border-border/70 bg-background px-3 text-sm outline-none transition focus:border-primary/60"
              />
            </label>
            <label className="grid gap-1.5">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Project
              </span>
              <input
                value={draft.project}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    project: event.target.value,
                  }))
                }
                onBlur={() => applyDraft()}
                placeholder="vault"
                className="h-9 rounded-md border border-border/70 bg-background px-3 text-sm outline-none transition focus:border-primary/60"
              />
            </label>
          </div>

          <label className="grid gap-1.5">
            <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
              Summary
            </span>
            <textarea
              value={draft.summary}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  summary: event.target.value,
                }))
              }
              onBlur={() => applyDraft()}
              rows={2}
              placeholder="Short searchable description"
              className="resize-none rounded-md border border-border/70 bg-background px-3 py-2 text-sm outline-none transition focus:border-primary/60"
            />
          </label>

          <label className="grid gap-1.5">
            <span className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
              Aliases
            </span>
            <textarea
              value={draft.aliases}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  aliases: event.target.value,
                }))
              }
              onBlur={() => applyDraft()}
              rows={2}
              placeholder="One alias per line"
              className="resize-none rounded-md border border-border/70 bg-background px-3 py-2 text-sm outline-none transition focus:border-primary/60"
            />
          </label>
        </div>
      ) : null}
    </section>
  );
}

function toMetadataDraft(metadata: ParsedDocumentMetadata) {
  return {
    tags: formatTagInput(metadata.tags),
    aliases: metadata.aliases.join("\n"),
    summary: metadata.summary ?? "",
    status: metadata.status ?? "",
    project: metadata.project ?? "",
  };
}

function EditorModeSwitch({
  mode,
  onChange,
}: {
  mode: EditorMode;
  onChange: (mode: EditorMode) => void;
}) {
  const modes: Array<{
    value: EditorMode;
    label: string;
    icon: typeof BookOpenText;
  }> = [
    { value: "read", label: "Read", icon: BookOpenText },
    { value: "live", label: "Live", icon: Eye },
    { value: "source", label: "Source", icon: FileCode2 },
  ];
  const orderedModes = [
    ...modes.filter((item) => item.value === mode),
    ...modes.filter((item) => item.value !== mode),
  ];

  return (
    <div
      className="vault-editor-mode-switch group/mode-switch relative ml-auto h-8 w-8 shrink-0"
      aria-label="Editor mode"
    >
      {orderedModes.map((item) => {
        const Icon = item.icon;
        const active = item.value === mode;

        return (
          <button
            key={item.value}
            type="button"
            onClick={() => onChange(item.value)}
            aria-pressed={active}
            title={`${item.label} mode`}
            className={cn(
              "vault-editor-mode-button absolute left-0 top-0 flex size-8 items-center justify-center rounded-md text-muted-foreground focus-visible:outline-none",
              active ? "vault-editor-mode-button-active text-foreground" : null,
            )}
          >
            <Icon className="size-4" />
            <span className="sr-only">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function createWikiCompletionDismissalStore(): WikiCompletionDismissalStore {
  let dismissal: WikiCompletionDismissal | null = null;

  return {
    get: () => dismissal,
    set: (nextDismissal) => {
      dismissal = nextDismissal;
    },
    clear: () => {
      dismissal = null;
    },
  };
}

function createWikiLinkMapStore(initialWikiLinks: WikiLinkResolutionMap): WikiLinkMapStore {
  let currentWikiLinks = initialWikiLinks;

  return {
    get: () => currentWikiLinks,
    set: (nextWikiLinks) => {
      currentWikiLinks = nextWikiLinks;
    },
  };
}

// Maps registry editor-shortcut ids to their editor command. The chord for each
// id comes from the resolved keybindings, not from here.
const editorCommandById: Record<string, (view: EditorView) => boolean | void> = {
  "editor.bold": (view) => toggleInlineFormat(view, "bold"),
  "editor.italic": (view) => toggleInlineFormat(view, "italic"),
  "editor.inlineCode": (view) => toggleInlineFormat(view, "code"),
  // The link panel; the old in-source template where it cannot open.
  "editor.link": (view) => {
    if (!openLinkPanel(view)) toggleLink(view);
  },
  "editor.heading1": (view) => toggleLinePrefix(view, "# ", "heading1"),
  "editor.heading2": (view) => toggleLinePrefix(view, "## ", "heading2"),
  "editor.heading3": (view) => toggleLinePrefix(view, "### ", "heading3"),
  "editor.bulletList": (view) => toggleLinePrefix(view, "- ", "bulletList"),
  "editor.orderedList": (view) => toggleLinePrefix(view, "1. ", "orderedList"),
  "editor.blockquote": (view) => toggleLinePrefix(view, "> ", "blockquote"),
  "editor.codeFence": toggleCodeFence,
  "editor.region": insertVaultRegion,
  // False inside code, where the chord keeps CodeMirror's own meaning.
  "editor.taskToggle": toggleTaskCommand,
};

function createMarkdownShortcutKeymap(
  editorBindings: ResolvedKeybindings,
  options: {
    editorShortcutsEnabled: boolean;
    wikiCompletionDismissal?: WikiCompletionDismissalStore;
  },
): KeyBinding[] {
  const { editorShortcutsEnabled, wikiCompletionDismissal } = options;
  const run = (command: (view: EditorView) => boolean | void) => (view: EditorView) =>
    command(view) !== false;

  // Completion/navigation keys are editor mechanics and always active.
  const completionBindings: KeyBinding[] = [
    // On a fence's opening line Enter still accepts the language.
    ...completionKeys((state) => fenceBodyAt(state, state.selection.main.head) !== null),
    {
      key: "Escape",
      run: (view) => {
        if (completionStatus(view.state) !== "active") {
          return false;
        }

        const region = getOpenWikiLinkCompletionRegion(
          view.state,
          view.state.selection.main.head,
        );

        if (region && wikiCompletionDismissal) {
          wikiCompletionDismissal.set({
            markerFrom: region.markerFrom,
          });
        }

        return closeCompletion(view);
      },
    },
    {
      key: "#",
      run: (view) => {
        const selection = view.state.selection.main;

        if (!selection.empty) {
          return false;
        }

        const region = getOpenWikiLinkCompletionRegion(
          view.state,
          selection.head,
        );

        if (!region) {
          return false;
        }

        view.dispatch(view.state.replaceSelection("#"));
        return startCompletion(view);
      },
    },
  ];

  if (!editorShortcutsEnabled) {
    return completionBindings;
  }

  // Formatting shortcuts: chord per registry id, resolved from user settings.
  const formattingBindings: KeyBinding[] = [];
  for (const shortcut of shortcutsByScope("editor")) {
    const binding = editorBindings[shortcut.id];
    const command = editorCommandById[shortcut.id];
    if (binding && command) {
      formattingBindings.push({ key: binding, run: run(command) });
    }
  }

  return [...completionBindings, ...formattingBindings];
}

const hiddenMarkdown = Decoration.replace({});
const previewBold = Decoration.mark({ class: "vault-cm-preview-bold" });
const previewItalic = Decoration.mark({ class: "vault-cm-preview-italic" });
const previewStrike = Decoration.mark({ class: "vault-cm-preview-strike" });
const previewCode = Decoration.mark({ class: "vault-cm-preview-code" });
const previewLink = Decoration.mark({ class: "vault-cm-preview-link" });
const previewWikiLink = Decoration.mark({ class: "vault-cm-preview-wiki-link" });
const previewBlockAnchor = Decoration.mark({ class: "vault-cm-preview-block-anchor" });
const previewHeading1 = Decoration.line({ class: "vault-cm-preview-heading-1" });
const previewHeading2 = Decoration.line({ class: "vault-cm-preview-heading-2" });
const previewHeading3 = Decoration.line({ class: "vault-cm-preview-heading-3" });
const previewHeading4 = Decoration.line({ class: "vault-cm-preview-heading-4" });
const previewHeading5 = Decoration.line({ class: "vault-cm-preview-heading-5" });
const previewHeading6 = Decoration.line({ class: "vault-cm-preview-heading-6" });
const previewQuote = Decoration.line({ class: "vault-cm-preview-quote" });
const previewCodeBlock = Decoration.line({ class: "vault-cm-preview-codeblock" });
/** A list marker shown as source, because the caret is in it. */
const previewListSource = Decoration.mark({ class: "vault-cm-list-source" });
const previewListSourceLine = Decoration.line({ class: "vault-cm-list-source-line" });
const hiddenFrontmatterLine = Decoration.line({
  class: "vault-cm-hidden-frontmatter-line",
});

function createHiddenFrontmatterExtension() {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return getHiddenFrontmatterDecorations(state);
    },
    update(decorations, transaction) {
      if (!transaction.docChanged) {
        return decorations;
      }

      return getHiddenFrontmatterDecorations(transaction.state);
    },
    provide(fieldValue) {
      return EditorView.decorations.from(fieldValue);
    },
  });

  return [
    field,
    EditorView.theme({
      ".vault-cm-hidden-frontmatter-line": {
        display: "none",
      },
    }),
  ];
}

function getHiddenFrontmatterDecorations(state: EditorState) {
  const hiddenEnd = getHiddenFrontmatterEndLine(state.doc);

  if (!hiddenEnd) {
    return Decoration.none;
  }

  const ranges = [];

  for (let lineNumber = 1; lineNumber <= hiddenEnd; lineNumber += 1) {
    ranges.push(hiddenFrontmatterLine.range(state.doc.line(lineNumber).from));
  }

  return Decoration.set(ranges);
}

const calloutAliases = new Map<string, string>([
  ["summary", "abstract"],
  ["tldr", "abstract"],
  ["hint", "tip"],
  ["important", "tip"],
  ["check", "success"],
  ["done", "success"],
  ["help", "question"],
  ["faq", "question"],
  ["caution", "warning"],
  ["attention", "warning"],
  ["fail", "failure"],
  ["missing", "failure"],
  ["error", "danger"],
  ["cite", "quote"],
]);

const calloutTypes = new Set([
  "note",
  "abstract",
  "info",
  "todo",
  "tip",
  "success",
  "question",
  "warning",
  "failure",
  "danger",
  "bug",
  "example",
  "quote",
]);
const htmlVoidTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const blockedHtmlTags = new Set([
  "script",
  "style",
  "form",
  "object",
  "embed",
  "link",
  "meta",
]);
const htmlBlockTags = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "dialog",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "header",
  "hr",
  "iframe",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "ul",
]);
const safeHtmlUrl = /^(https?:|mailto:|\/|#)/i;
const iframeSandbox =
  "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox";
const iframeAllow =
  "accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share";
const allowedIframeProviders = [
  {
    hosts: new Set(["www.youtube.com", "youtube.com"]),
    path: /^\/embed\//,
  },
  {
    hosts: new Set(["www.youtube-nocookie.com", "youtube-nocookie.com"]),
    path: /^\/embed\//,
  },
  {
    hosts: new Set(["open.spotify.com"]),
    path: /^\/embed\//,
  },
  {
    hosts: new Set(["embed.tidal.com"]),
    path: /^\/(tracks|albums|playlists|mixes|videos)\//,
  },
  {
    hosts: new Set(["player.vimeo.com"]),
    path: /^\/video\//,
  },
  {
    hosts: new Set(["w.soundcloud.com"]),
    path: /^\/player\//,
  },
  {
    hosts: new Set(["embed.music.apple.com"]),
    path: /^\//,
  },
  {
    hosts: new Set<string>(),
    hostPattern: /(^|\.)bandcamp\.com$/,
    path: /^\/EmbeddedPlayer\//,
  },
] as const;

function safeIframeSrc(src: unknown) {
  if (typeof src !== "string") {
    return null;
  }

  let url: URL;

  try {
    url = new URL(src);
  } catch {
    return null;
  }

  if (url.protocol !== "https:") {
    return null;
  }

  const hostname = url.hostname.toLowerCase();
  const allowed = allowedIframeProviders.some((provider) => {
    const hostMatches =
      provider.hosts.has(hostname) ||
      ("hostPattern" in provider && provider.hostPattern.test(hostname));

    return hostMatches && provider.path.test(url.pathname);
  });

  return allowed ? url.toString() : null;
}

function normalizeSelfClosingIframes(html: string) {
  return html.replace(/<iframe\b([^>]*)\/>/gi, "<iframe$1></iframe>");
}

class HtmlBlockPreviewWidget extends WidgetType {
  constructor(private readonly html: string) {
    super();
  }

  eq(widget: HtmlBlockPreviewWidget) {
    return widget.html === this.html;
  }

  toDOM() {
    const wrapper = document.createElement("div");
    wrapper.className = "vault-cm-html-preview vault-markdown";
    wrapper.innerHTML = normalizeSelfClosingIframes(this.html);
    sanitizeHtmlPreviewDom(wrapper);

    return wrapper;
  }

  // Its links are click targets: the editor follows them (`live-link-open.ts`)
  // rather than letting the browser navigate away from the app.
  ignoreEvent() {
    return false;
  }
}

class InlineHtmlPreviewWidget extends WidgetType {
  constructor(private readonly html: string) {
    super();
  }

  eq(widget: InlineHtmlPreviewWidget) {
    return widget.html === this.html;
  }

  toDOM() {
    const wrapper = document.createElement("span");
    wrapper.className = "vault-cm-html-inline-preview";
    wrapper.innerHTML = normalizeSelfClosingIframes(this.html);
    sanitizeHtmlPreviewDom(wrapper);

    return wrapper;
  }

  // As for the block form: a click on a link in it is the editor's to follow.
  ignoreEvent() {
    return false;
  }
}

class InlineMathPreviewWidget extends WidgetType {
  constructor(private readonly source: string) {
    super();
  }

  eq(widget: InlineMathPreviewWidget) {
    return widget.source === this.source;
  }

  toDOM() {
    const wrapper = document.createElement("span");
    wrapper.className = "vault-cm-math-inline-preview";

    try {
      katex.render(this.source, wrapper, {
        displayMode: false,
        output: "html",
        throwOnError: false,
        trust: false,
        strict: "ignore",
      });
    } catch {
      wrapper.textContent = this.source;
    }

    return wrapper;
  }
}

function createInlineMathTooltipExtension() {
  return StateField.define<Tooltip | null>({
    create(state) {
      return getInlineMathTooltip(state);
    },
    update(tooltips, transaction) {
      if (!transaction.docChanged && !transaction.selection) {
        return tooltips;
      }

      return getInlineMathTooltip(transaction.state);
    },
    provide(field) {
      return showTooltip.from(field);
    },
  });
}

function getInlineMathTooltip(state: EditorState): Tooltip | null {
  const selection = state.selection.main;

  if (!selection.empty) {
    return null;
  }

  const match = getInlineMathAtPosition(state, selection.head);

  if (!match) {
    return null;
  }

  return {
    pos: match.from,
    end: match.to,
    above: true,
    strictSide: false,
    arrow: true,
    create() {
      const dom = document.createElement("div");
      dom.className = "vault-cm-math-tooltip";

      try {
        katex.render(match.source, dom, {
          displayMode: false,
          output: "html",
          throwOnError: false,
          trust: false,
          strict: "ignore",
        });
      } catch {
        dom.textContent = match.source;
      }

      return { dom };
    },
  };
}

function getInlineMathAtPosition(state: EditorState, position: number) {
  const line = state.doc.lineAt(position);
  const localPosition = position - line.from;
  const inlineCodeRanges = getInlineCodeRanges(line.text);

  for (const match of getInlineMathRanges(line.text)) {
    if (
      localPosition < match.from ||
      localPosition > match.to ||
      overlapsAnyRange(match.from, match.to, inlineCodeRanges)
    ) {
      continue;
    }

    return {
      from: line.from + match.from,
      to: line.from + match.to,
      source: match.source,
    };
  }

  return null;
}

class WikiImagePreviewWidget extends WidgetType {
  constructor(
    private readonly src: string,
    private readonly alt: string,
  ) {
    super();
  }

  eq(widget: WikiImagePreviewWidget) {
    return widget.src === this.src && widget.alt === this.alt;
  }

  toDOM() {
    const figure = document.createElement("figure");
    figure.className = "vault-cm-wiki-image-preview vault-md-image-frame";

    const image = document.createElement("img");
    image.className = "vault-md-img";
    image.alt = this.alt;
    // CodeMirror only draws what is near the viewport already.
    image.loading = "eager";
    image.decoding = "async";
    const size = knownImageSize(this.src);

    if (size) {
      image.width = size.width;
      image.height = size.height;
    }

    image.addEventListener("load", () => {
      rememberImageSize(this.src, image.naturalWidth, image.naturalHeight);
    });
    image.addEventListener(
      "error",
      () => {
        figure.dataset.imageState = "error";
      },
      { once: true },
    );
    image.src = this.src;

    const fallback = document.createElement("figcaption");
    fallback.className = "vault-md-image-fallback";
    fallback.textContent = "Image unavailable";

    figure.append(image, fallback);

    return figure;
  }
}

/**
 * A link whose label was emptied to be retyped (`[](url)`, `[[target|]]`,
 * 2026-12-08): a link icon stands in for its opening syntax, so the caret
 * inside the empty label sits visibly apart from the caret before the link.
 */
class EmptyLinkStartWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const icon = document.createElement("span");
    icon.className = "vault-cm-empty-link-start";
    icon.setAttribute("aria-hidden", "true");
    return icon;
  }
}

/** The empty label's placeholder. A press on it puts the caret in the label. */
class EmptyLinkSlotWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM(view: EditorView) {
    const slot = document.createElement("span");
    slot.className = "vault-cm-empty-link-slot";
    slot.textContent = "link text";
    slot.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || view.state.readOnly) return;
      event.preventDefault();
      view.dispatch({ selection: EditorSelection.cursor(view.posAtDOM(slot)), userEvent: "select.pointer" });
      view.focus();
    });
    return slot;
  }
}

const emptyLinkStart = Decoration.replace({ widget: new EmptyLinkStartWidget() });
const emptyLinkSlot = Decoration.widget({ widget: new EmptyLinkSlotWidget(), side: 1 });

/** Hides an emptied link's syntax and draws its icon and placeholder. */
function addEmptyLinkDecorations(ranges: RangeLike[], from: number, labelAt: number, to: number) {
  ranges.push(emptyLinkStart.range(from, labelAt));
  ranges.push(emptyLinkSlot.range(labelAt));
  ranges.push(hiddenMarkdown.range(labelAt, to));
}

class HorizontalRuleWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const rule = document.createElement("span");
    rule.className = "vault-cm-preview-hr";
    rule.setAttribute("role", "separator");
    rule.setAttribute("aria-hidden", "true");

    return rule;
  }
}

class CalloutMarkerWidget extends WidgetType {
  constructor(
    private readonly inputType: string,
    private readonly resolvedType: string,
    private readonly spacerOnly = false,
  ) {
    super();
  }

  eq(widget: CalloutMarkerWidget) {
    return (
      widget.inputType === this.inputType &&
      widget.resolvedType === this.resolvedType &&
      widget.spacerOnly === this.spacerOnly
    );
  }

  toDOM() {
    const marker = document.createElement("span");
    marker.className = this.spacerOnly
      ? "callout-icon vault-cm-callout-marker vault-cm-callout-spacer"
      : "callout-icon vault-cm-callout-marker";
    marker.dataset.callout = this.inputType;
    marker.dataset.calloutResolved = this.resolvedType;
    marker.setAttribute("aria-hidden", "true");

    return marker;
  }
}

function createMarkdownLivePreviewExtension(
  wikiLinks: WikiLinkResolutionMap,
  assetLinks: AssetEmbedResolutionMap,
) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      isMouseSelecting = false;
      dragActiveLines = new Set<number>();

      constructor(view: EditorView) {
        this.decorations = buildLivePreviewDecorations(
          view,
          wikiLinks,
          assetLinks,
          false,
        );
      }

      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          update.focusChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state) ||
          update.startState.field(liveRevealField, false) !==
            update.state.field(liveRevealField, false)
        ) {
          this.decorations = buildLivePreviewDecorations(
            update.view,
            wikiLinks,
            assetLinks,
            this.isMouseSelecting,
            this.dragActiveLines,
          );
        }
      }
    },
    {
      decorations: (value) => value.decorations,
      eventHandlers: {
        mousedown(event, view) {
          if (event.button !== 0) {
            return;
          }

          this.isMouseSelecting = true;
          this.dragActiveLines = getActiveStructuralLines(view);
          this.decorations = buildLivePreviewDecorations(
            view,
            wikiLinks,
            assetLinks,
            true,
            this.dragActiveLines,
          );
        },
        mouseup(_event, view) {
          if (!this.isMouseSelecting) {
            return;
          }

          this.isMouseSelecting = false;
          this.dragActiveLines = new Set<number>();
          this.decorations = buildLivePreviewDecorations(
            view,
            wikiLinks,
            assetLinks,
            false,
          );
          view.dispatch({});
        },
        mouseleave(event, view) {
          if (
            event.buttons !== 0 ||
            !this.isMouseSelecting
          ) {
            return;
          }

          this.isMouseSelecting = false;
          this.dragActiveLines = new Set<number>();
          this.decorations = buildLivePreviewDecorations(
            view,
            wikiLinks,
            assetLinks,
            false,
          );
          view.dispatch({});
        },
        mousemove(event, view) {
          if (event.buttons !== 0 || !this.isMouseSelecting) {
            return;
          }

          this.isMouseSelecting = false;
          this.dragActiveLines = new Set<number>();
          this.decorations = buildLivePreviewDecorations(
            view,
            wikiLinks,
            assetLinks,
            false,
          );
          view.dispatch({});
        },
      },
    },
  );
}

/** Whether `pos` is where the visible text starts, with hidden frontmatter before it. */
function atHiddenFrontmatterEdge(state: EditorState, pos: number) {
  const top = firstVisibleLine(state);
  return top > 1 && pos === state.doc.line(top).from;
}

/**
 * ←/→ that never "do nothing". A link's hidden syntax (`](url)`, `[[doc:…|`)
 * stays hidden while the caret is on the link, and stepping over it moves the
 * caret through characters that are not drawn: a key press with no visible
 * effect. Keep stepping until the caret actually moves on screen.
 */
function moveCaretVisibly(view: EditorView, forward: boolean) {
  const selection = view.state.selection.main;

  if (!selection.empty) {
    return false;
  }

  if (!forward && atHiddenFrontmatterEdge(view.state, selection.head)) {
    return true;
  }

  // Links, wiki links and inline images: their hidden syntax can be any
  // length, so step around them by their shape, never into `](url)`.
  const { lineFrom, objects } = renderedInlineObjectsAt(view.state, selection.head);
  const around = stepAroundInlineObjects(objects, selection.head - lineFrom, forward);

  if (around !== null) {
    view.dispatch({
      selection: EditorSelection.cursor(lineFrom + around, forward ? -1 : 1),
      scrollIntoView: true,
      userEvent: "select",
    });
    return true;
  }

  const start = view.coordsAtPos(selection.head);
  let range = selection;

  // Other hidden syntax (emphasis and heading marks, …) is a few characters.
  for (let step = 0; step < 8; step += 1) {
    const next = view.moveByChar(range, forward);

    if (next.head === range.head) {
      break;
    }

    range = next;
    const coords = view.coordsAtPos(range.head);

    if (
      !start ||
      !coords ||
      Math.abs(coords.left - start.left) > 1 ||
      Math.abs(coords.top - start.top) > 1
    ) {
      break;
    }
  }

  if (range.head === selection.head || view.state.doc.lineAt(range.head).number !== view.state.doc.lineAt(selection.head).number) {
    // Nothing hidden in the way (or the step crossed a line): default motion.
    return false;
  }

  if (Math.abs(range.head - selection.head) <= 1) {
    return false;
  }

  view.dispatch({
    selection: EditorSelection.cursor(range.head, forward ? -1 : 1),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

/**
 * Backspace just after a rendered link takes its label's last character, and
 * Delete just before one its first, so the hidden `)` or `[` is never what
 * goes (which broke the link into raw source). An inline image goes whole.
 */
function deleteBesideInlineObject(view: EditorView, backward: boolean) {
  const selection = view.state.selection.main;

  if (!selection.empty || view.state.selection.ranges.length > 1) {
    return false;
  }

  // `[|](url)`: nothing is left of the link but its address, so it goes whole.
  const empty = backward ? emptyLinkAt(view.state, selection.head) : null;

  if (empty) {
    view.dispatch({
      changes: empty,
      selection: EditorSelection.cursor(empty.from),
      scrollIntoView: true,
      userEvent: "delete.backward",
    });
    return true;
  }

  const { lineFrom, objects } = renderedInlineObjectsAt(view.state, selection.head);
  const plan = deletionAroundInlineObjects(objects, selection.head - lineFrom, backward);

  if (!plan) {
    return false;
  }

  if (plan.kind === "from") {
    // Stand on the outside edge; the ordinary deletion then takes the
    // character beside the link.
    view.dispatch({ selection: EditorSelection.cursor(lineFrom + plan.offset) });
    return false;
  }

  view.dispatch({
    changes: { from: lineFrom + plan.from, to: lineFrom + plan.to },
    selection: EditorSelection.cursor(lineFrom + plan.from),
    scrollIntoView: true,
    userEvent: backward ? "delete.backward" : "delete.forward",
  });
  return true;
}

/**
 * Ctrl+Backspace just after a rendered link takes the last word of its label,
 * and Ctrl+Delete just before one the first: the word the author sees, where
 * the ordinary word deletion would start inside the hidden syntax. An empty
 * `[|](url)` goes whole, as with Backspace.
 */
function deleteWordBesideInlineObject(view: EditorView, backward: boolean) {
  const selection = view.state.selection.main;

  if (!selection.empty || view.state.selection.ranges.length > 1) {
    return false;
  }

  if (backward && atHiddenFrontmatterEdge(view.state, selection.head)) {
    return true;
  }

  const { lineFrom, objects } = renderedInlineObjectsAt(view.state, selection.head);
  const word = wordDeletionAroundInlineObjects(
    objects,
    view.state.doc.lineAt(selection.head).text,
    selection.head - lineFrom,
    backward,
  );
  const span = word
    ? { from: lineFrom + word.from, to: lineFrom + word.to }
    : backward
      ? emptyLinkAt(view.state, selection.head)
      : null;

  if (!span) {
    return false;
  }

  view.dispatch({
    changes: span,
    selection: EditorSelection.cursor(span.from),
    scrollIntoView: true,
    userEvent: backward ? "delete.backward" : "delete.forward",
  });
  return true;
}

/**
 * Text typed into the local editor in the moment before the collaboration
 * room synced: applied to the room as one minimal edit, when the room still
 * holds exactly what the local editor started from (otherwise someone else's
 * edits are in between and a blind patch could land in the wrong place).
 */
function carryLocalEdits(ydoc: Y.Doc, ytext: Y.Text, base: string, local: string) {
  if (local === base || ytext.toString() !== base) {
    return;
  }

  let start = 0;
  while (start < base.length && start < local.length && base[start] === local[start]) start += 1;
  let baseEnd = base.length;
  let localEnd = local.length;
  while (baseEnd > start && localEnd > start && base[baseEnd - 1] === local[localEnd - 1]) {
    baseEnd -= 1;
    localEnd -= 1;
  }

  ydoc.transact(() => {
    if (baseEnd > start) ytext.delete(start, baseEnd - start);
    if (localEnd > start) ytext.insert(start, local.slice(start, localEnd));
  });
}

/**
 * Where the caret was in each document, for this browser tab's lifetime, so
 * coming back to a document's tab puts it where it was left (the workspace
 * restores the scroll position, `use-scroll-memory.ts`). The view is not
 * focused or scrolled: only its selection is put back.
 */
const editorSelections = new Map<string, { anchor: number; head: number; focused: boolean; at: number }>();

function rememberEditorSelection(documentId: string) {
  return EditorView.updateListener.of((update) => {
    if (!update.selectionSet && !update.docChanged && !update.focusChanged) return;
    const { anchor, head } = update.state.selection.main;
    editorSelections.delete(documentId);
    editorSelections.set(documentId, { anchor, head, focused: update.view.hasFocus, at: Date.now() });
    if (editorSelections.size > 200) {
      const oldest = editorSelections.keys().next().value;
      if (oldest !== undefined) editorSelections.delete(oldest);
    }
  });
}

function restoreEditorSelection(view: EditorView, documentId: string) {
  const saved = editorSelections.get(documentId);
  if (!saved) return;
  const length = view.state.doc.length;
  view.dispatch({
    selection: EditorSelection.single(Math.min(saved.anchor, length), Math.min(saved.head, length)),
  });
  // A view replaced while it was being typed in (the local editor giving way
  // to the collaborative one) hands its focus on; a tab revisited later
  // doesn't grab focus (on a phone that would open the keyboard).
  const active = document.activeElement;
  if (saved.focused && Date.now() - saved.at < 3000 && (!active || active === document.body)) {
    view.focus();
  }
}

/**
 * Puts the caret where a new document's template had `{{cursor}}`, focuses
 * the editor and scrolls the caret into view. Only while the text is still the
 * length it was made with: a different length means someone has typed since,
 * and their caret wins. Live mode hides the frontmatter lines, so a position
 * inside them moves to the start of the body.
 */
function placeNewDocumentCaret(view: EditorView, caret: NewDocumentCaret, liveMode: boolean) {
  const { doc } = view.state;

  if (doc.length !== caret.length || !Number.isInteger(caret.offset) || caret.offset < 0 || caret.offset > doc.length) {
    return;
  }

  let position = caret.offset;
  const hiddenEnd = liveMode ? getHiddenFrontmatterEndLine(doc) : 0;

  if (hiddenEnd && doc.lineAt(position).number <= hiddenEnd && hiddenEnd < doc.lines) {
    position = doc.line(hiddenEnd + 1).from;
  }

  view.dispatch({
    selection: EditorSelection.cursor(position),
    effects: EditorView.scrollIntoView(position, { y: "center" }),
  });
  view.focus();
}

/**
 * Shift+←/→ around a rendered link: the selection's moving end steps over the
 * hidden syntax as the caret does, so selecting across a link never puts an
 * end inside `](url)` (which revealed the link's source mid-selection).
 */
function extendSelectionVisibly(view: EditorView, forward: boolean) {
  const { state } = view;

  if (state.selection.ranges.length > 1) {
    return false;
  }

  const range = state.selection.main;

  if (!forward && atHiddenFrontmatterEdge(state, range.head)) {
    return true;
  }

  const { lineFrom, objects } = renderedInlineObjectsAt(state, range.head);
  const around = stepAroundInlineObjects(objects, range.head - lineFrom, forward);

  if (around === null) {
    return false;
  }

  view.dispatch({
    selection: EditorSelection.range(range.anchor, lineFrom + around),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

/**
 * Shift+↑ must not extend a selection into hidden frontmatter lines.
 */
function extendSelectionUpBeforeFrontmatter(view: EditorView) {
  const { state } = view;

  if (state.selection.ranges.length > 1) {
    return false;
  }

  const top = firstVisibleLine(state);

  if (top <= 1) {
    return false;
  }

  const range = state.selection.main;
  const predicted = view.moveVertically(EditorSelection.cursor(range.head), false);

  if (state.doc.lineAt(predicted.head).number >= top) {
    return false;
  }

  const start = state.doc.line(top).from;

  if (range.head !== start) {
    view.dispatch({
      selection: EditorSelection.range(range.anchor, start),
      scrollIntoView: true,
      userEvent: "select",
    });
  }

  return true;
}

/**
 * Enter at the very start of the body when frontmatter has no blank separator
 * line yet (`---\n...\n---\n|Text` or an empty body `---\n...\n---\n|`):
 * a single `\n` would become the hidden frontmatter separator and visibly do
 * nothing, so insert both the separator and the new line.
 */
function insertLineAfterBareFrontmatter(view: EditorView) {
  const { state } = view;
  const selection = state.selection.main;

  if (!selection.empty || state.selection.ranges.length > 1) {
    return false;
  }

  const end = getFrontmatterEndLine(state.doc);

  if (!end || end >= state.doc.lines || getHiddenFrontmatterEndLine(state.doc) !== end) {
    return false;
  }

  const firstBody = state.doc.line(end + 1);

  if (selection.head !== firstBody.from) {
    return false;
  }

  view.dispatch({
    changes: { from: selection.head, insert: "\n\n" },
    selection: EditorSelection.cursor(selection.head + 2),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

const liveCaretKeymap = [
  { key: "ArrowRight", run: (view: EditorView) => moveCaretVisibly(view, true) },
  { key: "ArrowLeft", run: (view: EditorView) => moveCaretVisibly(view, false) },
  { key: "Shift-ArrowRight", run: (view: EditorView) => extendSelectionVisibly(view, true) },
  { key: "Shift-ArrowLeft", run: (view: EditorView) => extendSelectionVisibly(view, false) },
  { key: "Shift-ArrowUp", run: extendSelectionUpBeforeFrontmatter },
  { key: "Enter", run: insertLineAfterBareFrontmatter },
  { key: "Backspace", run: (view: EditorView) => deleteBesideInlineObject(view, true) },
  { key: "Delete", run: (view: EditorView) => deleteBesideInlineObject(view, false) },
  // Word deletion: Ctrl on Windows and Linux, Option on a Mac.
  { key: "Mod-Backspace", mac: "Alt-Backspace", run: (view: EditorView) => deleteWordBesideInlineObject(view, true) },
  { key: "Mod-Delete", mac: "Alt-Delete", run: (view: EditorView) => deleteWordBesideInlineObject(view, false) },
];

/**
 * A caret put on a rendered link's edge by a click, Home/End or ↑/↓ moves to
 * the edge's outside position (`outsideEdgeOffset`): typing beside a link
 * writes plain text, and the hidden syntax is never where the caret stands.
 */
const liveCaretEdgeFilter = EditorState.transactionFilter.of((transaction) => {
  if (transaction.docChanged || !transaction.selection || !transaction.isUserEvent("select")) {
    return transaction;
  }

  const selection = transaction.selection.main;

  if (!selection.empty || transaction.selection.ranges.length > 1) {
    return transaction;
  }

  const state = transaction.state;
  const line = state.doc.lineAt(selection.head);

  // A click in the space after a line that ends in formatting lands before
  // the hidden closing marks (`**bold|**`); put it at the end of the line, as
  // a click past the end of any other line does.
  if (
    transaction.isUserEvent("select.pointer") &&
    selection.head < line.to &&
    /^(?:\*{1,3}|_{1,3}|~~|`|\$|==)$/.test(line.text.slice(selection.head - line.from))
  ) {
    return [transaction, { selection: EditorSelection.cursor(line.to), sequential: true }];
  }

  const { lineFrom, objects } = renderedInlineObjectsAt(state, selection.head);
  const outside = outsideEdgeOffset(objects, selection.head - lineFrom);

  if (outside === null) {
    return transaction;
  }

  return [
    transaction,
    { selection: EditorSelection.cursor(lineFrom + outside), sequential: true },
  ];
});

function createBlockAnchorMarkerExtension() {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = buildBlockAnchorMarkerDecorations(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildBlockAnchorMarkerDecorations(update.view);
        }
      }
    },
    {
      decorations: (value) => value.decorations,
    },
  );
}

function buildBlockAnchorMarkerDecorations(view: EditorView) {
  const ranges: RangeLike[] = [];
  const codeFenceLines = getCodeFenceLines(view);
  const activePositions = view.state.selection.ranges.map((range) => range.head);

  for (const visibleRange of view.visibleRanges) {
    let position = visibleRange.from;

    while (position <= visibleRange.to) {
      const line = view.state.doc.lineAt(position);

      if (!codeFenceLines.all.has(line.number)) {
        const marker = trailingBlockAnchorMatch(line.text);

        if (marker) {
          const markerFrom = line.from + marker.index;
          const markerTo = markerFrom + marker.text.length;

          if (!hasActivePositionInRange(activePositions, markerFrom, markerTo)) {
            ranges.push(previewBlockAnchor.range(markerFrom, markerTo));
          }
        }
      }

      if (line.to >= visibleRange.to) {
        break;
      }

      position = line.to + 1;
    }
  }

  return Decoration.set(ranges, true);
}

// Per Live block scan (one per document revision and syntax tree), so a
// selection change or a scroll reuses it instead of copying out the document,
// and so does typing that leaves every block, fence and directive line as it
// was (`liveBlocksMovedFrom`).
const livePreviewSkippedLinesByBlocks = new WeakMap<
  readonly LiveBlock[],
  ReadonlySet<number>
>();

/**
 * Lines the inline Live pass leaves alone: Live blocks' lines, and extension
 * containers' lines so the markdown pass doesn't touch them (plan §6,
 * `live: "source"`): `total = rent * 3 + cost * 2` is arithmetic, and reading
 * those asterisks as emphasis would hide them from the author mid-expression.
 * The owning extension's `live` draws them.
 */
function getLivePreviewSkippedLines(state: EditorState): ReadonlySet<number> {
  const blocks = getMarkdownLiveBlocks(state);
  const movedFrom = liveBlocksMovedFrom(blocks);
  const cached =
    livePreviewSkippedLinesByBlocks.get(blocks) ??
    (movedFrom && livePreviewSkippedLinesByBlocks.get(movedFrom));

  if (cached) {
    livePreviewSkippedLinesByBlocks.set(blocks, cached);
    return cached;
  }

  const lines = new Set(getLiveBlockLineNumbers(state));
  for (const container of scanExtensionContainers(state.doc.toString())) {
    for (let line = container.startLine; line <= container.endLine; line += 1) {
      lines.add(line);
    }
  }
  livePreviewSkippedLinesByBlocks.set(blocks, lines);
  return lines;
}

const liveDrawnLines = new WeakMap<ReadonlySet<number>, { hiddenEnd: number; drawn: LiveDrawnLines }>();

/**
 * What Live's block wrappers leave to others: the lines Live block widgets and
 * extension containers draw, as the blocks they form, and the hidden
 * frontmatter (which Lezer would read as a paragraph and a setext heading).
 * Same object while neither changes, so the wrappers stay cached.
 */
function getLiveDrawnLines(state: EditorState): LiveDrawnLines {
  const skipped = getLivePreviewSkippedLines(state);
  const hiddenEnd = getHiddenFrontmatterEndLine(state.doc);
  const cached = liveDrawnLines.get(skipped);
  if (cached && cached.hiddenEnd === hiddenEnd) return cached.drawn;

  const lines = new Set(skipped);
  for (let line = 1; line <= hiddenEnd; line += 1) lines.add(line);

  const groups: { startLine: number; endLine: number }[] = [];
  const all = [...getMarkdownLiveBlocks(state), ...scanExtensionContainers(state.doc.toString())]
    .map(({ startLine, endLine }) => ({ startLine, endLine }))
    .sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
  for (const block of all) {
    const last = groups[groups.length - 1];
    // A block inside a container, or a container a widget draws: one block.
    if (last && block.startLine <= last.endLine) last.endLine = Math.max(last.endLine, block.endLine);
    else if (block.startLine > hiddenEnd) groups.push(block);
  }

  const drawn = { lines, groups, firstVisibleLine: hiddenEnd + 1 };
  liveDrawnLines.set(skipped, { hiddenEnd, drawn });
  return drawn;
}

function buildLivePreviewDecorations(
  view: EditorView,
  wikiLinks: WikiLinkResolutionMap,
  assetLinks: AssetEmbedResolutionMap,
  suppressSourceReveal: boolean,
  forcedActiveLines = new Set<number>(),
) {
  const ranges = [];
  // The editor's default caret (position 0, never placed) is on no line: a
  // document that opens with a heading shows it rendered (`isCaretPlaced`).
  const noCaret = suppressSourceReveal || !isCaretPlaced(view.state);
  const activeLines = noCaret
    ? forcedActiveLines
    : getActiveStructuralLines(view);
  const activePositions = noCaret
    ? []
    : view.state.selection.ranges.map((range) => range.head);
  const codeFenceLines = getCodeFenceLines(view);
  const liveBlockLines = getLivePreviewSkippedLines(view.state);
  const doc = view.state.doc;
  const frontmatterEndLine = getFrontmatterEndLine(doc);
  // Links, wiki links and inline images stay rendered while the caret is on
  // them; only these points (an edit of their syntax, Edit source) show their
  // source (`liveRevealField`).
  const revealPoints = liveRevealPoints(view.state);

  for (const visibleRange of view.visibleRanges) {
    let position = visibleRange.from;

    while (position <= visibleRange.to) {
      const line = doc.lineAt(position);
      if (!activeLines.has(line.number)) {
        const htmlBlock = codeFenceLines.all.has(line.number)
          ? null
          : htmlBlockRangeFromStart(doc, line.number);

        if (htmlBlock && htmlBlock.from === htmlBlock.to) {
          const fromLine = doc.line(htmlBlock.from);
          const html = doc.sliceString(fromLine.from, fromLine.to);

          if (!hasActivePositionInRange(activePositions, fromLine.from, fromLine.to)) {
            ranges.push(
              Decoration.replace({
                widget: new HtmlBlockPreviewWidget(html),
              }).range(fromLine.from, fromLine.to),
            );

            position = fromLine.to + 1;
            continue;
          }
        }

        // Standalone images (asset embeds included) are Live blocks now
        // (`live-blocks.ts`), drawn by a state field over the whole document so
        // their height is known before they scroll into view.
        if (!liveBlockLines.has(line.number)) {
          const lineRanges = decorateInactiveMarkdownLine(
            doc,
            line.number,
            line.from,
            line.text,
            codeFenceLines.all.has(line.number),
            codeFenceLines.marks.has(line.number),
            activePositions,
            frontmatterEndLine,
            revealPoints,
            // From the parser, so a marker is hidden only where the line has
            // an item's element around it to draw the bullet or number.
            /^\s*(?:[-*+]|\d+[.)])(?:\s|$)/.test(line.text) && startsListItem(view.state, line),
          );

          ranges.push(...lineRanges);
        }
      }

      if (line.to >= visibleRange.to) {
        break;
      }

      position = line.to + 1;
    }
  }

  return Decoration.set(ranges, true);
}

function findAssetEmbedAtSelection(
  view: EditorView,
  assetLinks: AssetEmbedResolutionMap,
): SelectedAssetEmbed | null {
  const selection = view.state.selection.main;
  const line = view.state.doc.lineAt(selection.head);
  const leadingWhitespace = line.text.match(/^\s*/)?.[0].length ?? 0;
  const trailingWhitespace = line.text.match(/\s*$/)?.[0].length ?? 0;
  const source = line.text.trim();
  const from = line.from + leadingWhitespace;
  const to = line.to - trailingWhitespace;

  if (selection.head < from || selection.head > to) {
    return null;
  }

  return findAssetEmbedInLine(from, source, assetLinks);
}

function findCurrentAssetGroupSelection(
  view: EditorView,
  selected: LiveAssetGroupSelection,
) {
  const blocks = getMarkdownLiveBlocks(view.state);
  const exact = blocks.find(
    (block) =>
      block.kind === "assetGroup" &&
      block.from === selected.from &&
      block.startLine === selected.startLine,
  );

  if (exact?.kind === "assetGroup") {
    return exact;
  }

  const sameSource = blocks.find(
    (block) => block.kind === "assetGroup" && block.source === selected.source,
  );

  if (sameSource?.kind === "assetGroup") {
    return sameSource;
  }

  const containingPreviousStart = blocks.find(
    (block) =>
      block.kind === "assetGroup" &&
      selected.from >= block.from &&
      selected.from <= block.to,
  );

  return containingPreviousStart?.kind === "assetGroup"
    ? containingPreviousStart
    : null;
}

function findAssetEmbedInLine(
  from: number,
  source: string,
  assetLinks: AssetEmbedResolutionMap,
): SelectedAssetEmbed | null {
  const parsed = parseAssetEmbedSource(source);

  if (!parsed) {
    return null;
  }

  return {
    from,
    to: from + source.length,
    parsed,
    asset: assetLinks[parsed.assetId] ?? null,
  };
}

function parseAssetEmbedAttributesFromDraft(
  draft: string,
): Partial<AssetEmbedAttributes> | null {
  const value = draft.trim().toLowerCase();

  if (
    value === "small" ||
    value === "medium" ||
    value === "large" ||
    value === "full"
  ) {
    return { width: value, customWidth: null };
  }

  const pixelMatch = value.match(/^(\d{2,4})(px)?$/);

  if (pixelMatch) {
    const width = Math.min(Math.max(Number(pixelMatch[1]), 80), 1600);

    return { width: "medium", customWidth: `${width}px` };
  }

  const percentMatch = value.match(/^(\d{1,3})%$/);

  if (percentMatch) {
    const width = Math.min(Math.max(Number(percentMatch[1]), 10), 100);

    return { width: "medium", customWidth: `${width}%` };
  }

  return null;
}

function getActiveStructuralLines(view: EditorView) {
  const activeLines = new Set<number>();

  for (const range of view.state.selection.ranges) {
    const fromLine = view.state.doc.lineAt(range.from);
    const toLine = view.state.doc.lineAt(range.to);
    const block = getActiveMarkdownBlockRange(view, fromLine.number, toLine.number);

    if (!block) {
      continue;
    }

    for (let line = block.from; line <= block.to; line += 1) {
      activeLines.add(line);
    }
  }

  return activeLines;
}

function getActiveMarkdownBlockRange(
  view: EditorView,
  fromLineNumber: number,
  toLineNumber: number,
) {
  const doc = view.state.doc;
  const startLine = doc.line(fromLineNumber);
  const codeFenceLines = getCodeFenceLines(view);

  if (codeFenceLines.all.has(fromLineNumber)) {
    const fence = codeFenceAt(view.state, startLine.to);
    return fence
      ? { from: doc.lineAt(fence.from).number, to: doc.lineAt(fence.to).number }
      : { from: fromLineNumber, to: toLineNumber };
  }

  // Headings, quotes and lists used to drop *all* their Live styling while the
  // caret was in them — a heading shrank to body text, and a click in a list
  // turned every bullet, checkbox and link in it (and in any paragraph touching
  // it) back into source, so the page jumped on every click. Their markers now
  // reveal one at a time, only where the caret actually is
  // (`decorateInactiveMarkdownLine`), and the line keeps its shape.
  const htmlBlock = htmlBlockRangeContainingLine(doc, fromLineNumber);

  if (htmlBlock) {
    return {
      from: htmlBlock.from,
      to: Math.max(htmlBlock.to, toLineNumber),
    };
  }

  return null;
}

function htmlBlockRangeContainingLine(
  doc: EditorView["state"]["doc"],
  lineNumber: number,
) {
  let enclosingRange: { from: number; to: number } | null = null;

  for (let candidate = lineNumber; candidate >= 1; candidate -= 1) {
    const candidateText = doc.line(candidate).text;

    if (!candidateText.trim()) {
      break;
    }

    const range = htmlBlockRangeFromStart(doc, candidate);

    if (range && lineNumber >= range.from && lineNumber <= range.to) {
      enclosingRange = range;
    }
  }

  return enclosingRange;
}

function calloutBlockRangeContainingLine(
  doc: EditorView["state"]["doc"],
  lineNumber: number,
) {
  let from = lineNumber;

  while (from > 1 && /^>\s?/.test(doc.line(from - 1).text)) {
    from -= 1;
  }

  const start = parseCalloutLine(doc.line(from).text);

  if (!start) {
    return null;
  }

  let to = from;

  while (to < doc.lines && /^>\s?/.test(doc.line(to + 1).text)) {
    to += 1;
  }

  while (to > from && isQuoteOnlyLine(doc.line(to).text)) {
    to -= 1;
  }

  if (lineNumber > to) {
    return null;
  }

  return { from, to, callout: start };
}

function isQuoteOnlyLine(text: string) {
  return /^>\s*$/.test(text);
}

function htmlBlockRangeFromStart(
  doc: EditorView["state"]["doc"],
  lineNumber: number,
) {
  const line = doc.line(lineNumber);
  const openTag = line.text.match(/^\s{0,3}<([A-Za-z][\w:-]*)(?:\s[^>]*)?>/);

  if (!openTag) {
    return null;
  }

  const tagName = openTag[1].toLowerCase();

  if (blockedHtmlTags.has(tagName) || !htmlBlockTags.has(tagName)) {
    return null;
  }

  if (
    htmlVoidTags.has(tagName) ||
    /\/>\s*$/.test(line.text) ||
    new RegExp(`</${escapeRegExp(tagName)}>`, "i").test(line.text)
  ) {
    return { from: lineNumber, to: lineNumber };
  }

  const closeTag = new RegExp(`</${escapeRegExp(tagName)}>`, "i");

  for (let nextLineNumber = lineNumber + 1; nextLineNumber <= doc.lines; nextLineNumber += 1) {
    const nextLine = doc.line(nextLineNumber);

    if (closeTag.test(nextLine.text)) {
      return { from: lineNumber, to: nextLineNumber };
    }
  }

  return null;
}

function getCodeFenceLines(view: EditorView) {
  return codeFenceLineNumbers(view.state);
}

function decorateInactiveMarkdownLine(
  doc: EditorView["state"]["doc"],
  lineNumber: number,
  lineFrom: number,
  text: string,
  inCodeFence: boolean,
  isFenceDelimiter: boolean,
  activePositions: number[],
  frontmatterEndLine = 0,
  revealPoints: readonly number[] = [],
  isListItem = false,
) {
  const ranges: RangeLike[] = [];

  if (inCodeFence) {
    ranges.push(previewCodeBlock.range(lineFrom));

    // Idle fences hide their own delimiters; the whole block becomes active
    // (and the delimiters reappear, editable) as soon as the cursor is inside.
    if (isFenceDelimiter && text.length > 0) {
      ranges.push(hiddenMarkdown.range(lineFrom, lineFrom + text.length));
    }

    return ranges;
  }

  const calloutBlock = calloutBlockRangeContainingLine(doc, lineNumber);

  if (calloutBlock) {
    return decorateInactiveCalloutLine(
      ranges,
      lineNumber,
      lineFrom,
      text,
      calloutBlock,
      activePositions,
      revealPoints,
    );
  }

  if (isThematicBreakLine(doc, lineNumber, text, frontmatterEndLine)) {
    const to = lineFrom + text.length;

    if (!hasActivePositionInRange(activePositions, lineFrom, to)) {
      ranges.push(
        Decoration.replace({
          widget: new HorizontalRuleWidget(),
        }).range(lineFrom, to),
      );
    }

    return ranges;
  }

  // Setext heading text line: style the paragraph as a heading. The `===`/`---`
  // underline lives on the next line and is hidden when that construct is idle.
  const setextHeadingLevel = getSetextHeadingLevel(
    doc,
    lineNumber,
    frontmatterEndLine,
  );

  if (setextHeadingLevel) {
    ranges.push(headingDecorationForLevel(setextHeadingLevel).range(lineFrom));
    addInlinePreviewDecorations(ranges, lineFrom, text, activePositions, revealPoints);

    return ranges;
  }

  // Setext underline line: hide the `===`/`---` belonging to the heading above,
  // unless the cursor sits on either line of the construct.
  if (
    lineNumber > 1 &&
    getSetextHeadingLevel(doc, lineNumber - 1, frontmatterEndLine)
  ) {
    const previousLine = doc.line(lineNumber - 1);
    const to = lineFrom + text.length;

    if (
      !hasActivePositionInRange(activePositions, previousLine.from, previousLine.to) &&
      !hasActivePositionInRange(activePositions, lineFrom, to)
    ) {
      ranges.push(hiddenMarkdown.range(lineFrom, to));
    }

    return ranges;
  }

  const heading = text.match(/^(#{1,6})(\s+)/);

  if (heading) {
    const level = heading[1].length;
    const markerFrom = lineFrom;
    const markerTo = lineFrom + heading[0].length;

    ranges.push(headingDecorationForLevel(level).range(lineFrom));

    if (!hasActivePositionInRange(activePositions, markerFrom, markerTo)) {
      ranges.push(hiddenMarkdown.range(markerFrom, markerTo));
    }
  }

  const quote = text.match(/^(>\s*)/);

  if (quote) {
    const markerTo = lineFrom + quote[0].length;
    ranges.push(previewQuote.range(lineFrom));

    if (!hasActivePositionInRange(activePositions, lineFrom, markerTo)) {
      ranges.push(hiddenMarkdown.range(lineFrom, markerTo));
    }
  }

  if (isListItem) {
    // Ordered tasks (`1. [ ] a`) are tasks too, drawn with a box as in Read mode.
    const task = text.match(/^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX/-])][ \t]/);

    if (task) {
      const markerFrom = lineFrom + task[1].length;
      const markerTo = lineFrom + task[0].length;
      if (isInsideMarker(activePositions, markerFrom, markerTo)) {
        ranges.push(previewListSourceLine.range(lineFrom), previewListSource.range(markerFrom, markerTo));
      } else {
        ranges.push(
          Decoration.replace({
            widget: new TaskCheckboxWidget(task[2]),
          }).range(markerFrom, markerTo),
        );
      }

      // `:due[…]` / `:done[…]` chips (`live-tasks.ts`); source shows while the
      // cursor is inside one.
      addTaskDateDecorations(ranges, lineFrom, text, /[xX]/.test(task[2]), (from, to) =>
        hasActivePositionInRange(activePositions, from, to),
      );

      const progress = subtaskProgress(doc, lineNumber);
      if (progress) {
        ranges.push(
          Decoration.widget({
            widget: new TaskProgressWidget(progress.done, progress.total),
            side: 1,
          }).range(lineFrom + text.length),
        );
      }
    } else {
      // The item's own element draws the bullet or number, as in Read.
      const marker = /^(\s*)(?:[-*+]|\d+[.)])[ \t]?/.exec(text);
      if (marker) {
        const markerFrom = lineFrom + marker[1].length;
        const markerTo = lineFrom + marker[0].length;
        // A lone `-` or `1.` isn't a marker until a space follows it.
        const unfinished = !/\s$/.test(marker[0]) && hasActivePositionInRange(activePositions, markerFrom, markerTo);
        if (unfinished || isInsideMarker(activePositions, markerFrom, markerTo)) {
          ranges.push(previewListSourceLine.range(lineFrom), previewListSource.range(markerFrom, markerTo));
        } else {
          ranges.push(hiddenMarkdown.range(markerFrom, markerTo));
        }
      }
    }
  }

  addInlinePreviewDecorations(ranges, lineFrom, text, activePositions, revealPoints);

  return ranges;
}

const thematicBreakPattern =
  /^(?:\*[ \t]*){3,}$|^(?:-[ \t]*){3,}$|^(?:_[ \t]*){3,}$/;

/**
 * Whether a line is a CommonMark thematic break (`---`, `***`, `___`, with 3+
 * markers and optional internal spaces) that the live preview should render as
 * a horizontal rule. Frontmatter delimiters are excluded (they are hidden
 * separately), and a dash run sitting directly under a paragraph line is left
 * as source because the real renderer treats it as a Setext heading underline,
 * not a rule.
 */
function isThematicBreakLine(
  doc: EditorView["state"]["doc"],
  lineNumber: number,
  text: string,
  frontmatterEndLine: number,
) {
  if (lineNumber <= frontmatterEndLine) {
    return false;
  }

  const trimmed = text.trim();

  if (!thematicBreakPattern.test(trimmed)) {
    return false;
  }

  if (
    trimmed[0] === "-" &&
    lineNumber > 1 &&
    isParagraphLine(doc.line(lineNumber - 1).text)
  ) {
    return false;
  }

  return true;
}

/**
 * Setext underline level for a line of only `=` (level 1) or only `-` (level 2),
 * or `null` when the line is not a setext underline.
 */
function setextUnderlineLevel(text: string) {
  const trimmed = text.trim();

  if (/^=+$/.test(trimmed)) {
    return 1;
  }

  if (/^-+$/.test(trimmed)) {
    return 2;
  }

  return null;
}

/**
 * A non-blank line that would be parsed as a paragraph, so a following setext
 * underline applies to it (and a following dash run underlines it rather than
 * forming a thematic break). Structural lines and setext underlines are
 * excluded.
 */
function isParagraphLine(text: string) {
  const trimmed = text.trim();

  if (!trimmed || setextUnderlineLevel(trimmed) !== null) {
    return false;
  }

  return !(
    /^#{1,6}\s/.test(trimmed) ||
    /^>/.test(trimmed) ||
    /^([-*+]\s|\d+\.\s)/.test(trimmed) ||
    /^(```|~~~)/.test(trimmed) ||
    thematicBreakPattern.test(trimmed)
  );
}

/**
 * Setext heading level (1 or 2) for `paragraphLineNumber` when it is a
 * single-line paragraph underlined by `===`/`---` on the next line, else `null`.
 * Multi-line paragraphs are skipped because styling only their last line would
 * diverge from the rendered heading.
 */
function getSetextHeadingLevel(
  doc: EditorView["state"]["doc"],
  paragraphLineNumber: number,
  frontmatterEndLine: number,
) {
  if (
    paragraphLineNumber <= frontmatterEndLine ||
    paragraphLineNumber >= doc.lines ||
    !isParagraphLine(doc.line(paragraphLineNumber).text)
  ) {
    return null;
  }

  if (
    paragraphLineNumber > 1 &&
    isParagraphLine(doc.line(paragraphLineNumber - 1).text)
  ) {
    return null;
  }

  return setextUnderlineLevel(doc.line(paragraphLineNumber + 1).text);
}

function decorateInactiveCalloutLine(
  ranges: RangeLike[],
  lineNumber: number,
  lineFrom: number,
  text: string,
  calloutBlock: NonNullable<ReturnType<typeof calloutBlockRangeContainingLine>>,
  activePositions: number[],
  revealPoints: readonly number[] = [],
) {
  const isFirst = lineNumber === calloutBlock.from;
  const isLast = lineNumber === calloutBlock.to;
  const blockPositionClass =
    isFirst && isLast
      ? "vault-cm-callout-single"
      : isFirst
        ? "vault-cm-callout-first"
        : isLast
          ? "vault-cm-callout-last"
          : "vault-cm-callout-middle";
  const lineRoleClass = isFirst
    ? "vault-cm-callout-title-line"
    : "vault-cm-callout-body-line";

  ranges.push(
    Decoration.line({
      class: [
        "callout",
        "vault-cm-callout",
        `vault-cm-callout-type-${calloutBlock.callout.resolvedType}`,
        blockPositionClass,
        lineRoleClass,
      ].join(" "),
      attributes: {
        "data-callout": calloutBlock.callout.inputType,
        "data-callout-resolved": calloutBlock.callout.resolvedType,
        ...(calloutBlock.callout.metadata
          ? { "data-callout-fold": calloutBlock.callout.metadata }
          : {}),
      },
    }).range(lineFrom),
  );

  if (isFirst) {
    ranges.push(
      Decoration.replace({
        widget: new CalloutMarkerWidget(
          calloutBlock.callout.inputType,
          calloutBlock.callout.resolvedType,
        ),
      }).range(lineFrom, lineFrom + calloutBlock.callout.markerLength),
    );
    addInlinePreviewDecorations(ranges, lineFrom, text, activePositions, revealPoints);

    return ranges;
  }

  const quote = text.match(/^(>\s*)/);

  if (quote) {
    ranges.push(
      Decoration.replace({
        widget: new CalloutMarkerWidget(
          calloutBlock.callout.inputType,
          calloutBlock.callout.resolvedType,
          true,
        ),
      }).range(lineFrom, lineFrom + quote[0].length),
    );
  }

  addInlinePreviewDecorations(ranges, lineFrom, text, activePositions, revealPoints);

  return ranges;
}

function parseCalloutLine(text: string) {
  const match = text.match(/^(>\s*)\[!([^\]\s]+)\]([+-])?\s*/i);

  if (!match) {
    return null;
  }

  const inputType = normalizeCalloutType(match[2]);
  const aliasResolved = calloutAliases.get(inputType) ?? inputType;
  const resolvedType = calloutTypes.has(aliasResolved) ? aliasResolved : "note";

  return {
    inputType,
    resolvedType,
    metadata: match[3] ?? "",
    markerLength: match[0].length,
  };
}

function normalizeCalloutType(type: string) {
  return type.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
}

function headingDecorationForLevel(level: number) {
  if (level === 1) {
    return previewHeading1;
  }

  if (level === 2) {
    return previewHeading2;
  }

  if (level === 3) {
    return previewHeading3;
  }

  if (level === 4) {
    return previewHeading4;
  }

  if (level === 5) {
    return previewHeading5;
  }

  return previewHeading6;
}

function addInlinePreviewDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  activePositions: number[],
  revealPoints: readonly number[] = [],
) {
  const inlineCodeRanges = getInlineCodeRanges(text).map(({ from, to }) => ({
    from: lineFrom + from,
    to: lineFrom + to,
  }));
  const inlineMathRanges = getInlineMathRanges(text).map(({ from, to }) => ({
    from: lineFrom + from,
    to: lineFrom + to,
  }));
  const protectedInlineRanges = [...inlineCodeRanges, ...inlineMathRanges];
  // Links and URLs commonly contain underscores (e.g. `foo_bar`); guard them so
  // underscore emphasis matches the renderer, where `_` inside a link
  // destination or autolink is literal.
  const underscoreProtectedRanges = [
    ...protectedInlineRanges,
    ...getEmphasisGuardRanges(text).map(({ from, to }) => ({
      from: lineFrom + from,
      to: lineFrom + to,
    })),
  ];

  addInlineHtmlDecorations(ranges, lineFrom, text, activePositions);
  addWikiImageDecorations(ranges, lineFrom, text, revealPoints, inlineCodeRanges);
  addInlineMathDecorations(ranges, lineFrom, text, activePositions, inlineCodeRanges);
  addRegexDecorations(
    ranges,
    lineFrom,
    text,
    /`([^`\n]+)`/g,
    previewCode,
    [
      [0, 1],
      [-1, 0],
    ],
    activePositions,
    inlineMathRanges,
  );
  addRegexDecorations(
    ranges,
    lineFrom,
    text,
    /\*\*([^*\n]+)\*\*/g,
    previewBold,
    [
      [0, 2],
      [-2, 0],
    ],
    activePositions,
    protectedInlineRanges,
  );
  addRegexDecorations(
    ranges,
    lineFrom,
    text,
    /(?<!\*)\*([^*\n]+)\*(?!\*)/g,
    previewItalic,
    [
      [0, 1],
      [-1, 0],
    ],
    activePositions,
    protectedInlineRanges,
  );
  // Underscore emphasis mirrors the asterisk forms, but the surrounding
  // lookarounds enforce CommonMark's intra-word rule (e.g. `foo_bar_baz` and
  // `snake_case` stay literal).
  addRegexDecorations(
    ranges,
    lineFrom,
    text,
    /(?<![\w_])__([^_\n]+)__(?![\w_])/g,
    previewBold,
    [
      [0, 2],
      [-2, 0],
    ],
    activePositions,
    underscoreProtectedRanges,
  );
  addRegexDecorations(
    ranges,
    lineFrom,
    text,
    /(?<![\w_])_([^_\n]+)_(?![\w_])/g,
    previewItalic,
    [
      [0, 1],
      [-1, 0],
    ],
    activePositions,
    underscoreProtectedRanges,
  );
  addRegexDecorations(
    ranges,
    lineFrom,
    text,
    /~~([^~\n]+)~~/g,
    previewStrike,
    [
      [0, 2],
      [-2, 0],
    ],
    activePositions,
    protectedInlineRanges,
  );
  addLinkDecorations(ranges, lineFrom, text, revealPoints, protectedInlineRanges);
  addWikiLinkDecorations(ranges, lineFrom, text, revealPoints, protectedInlineRanges);
  addBareUrlDecorations(ranges, lineFrom, text, protectedInlineRanges);
}

/**
 * A bare URL is a link, as in Read mode: drawn like one and followed on a
 * click. Nothing is hidden, so there is nothing to reveal.
 */
function addBareUrlDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  protectedRanges: Array<{ from: number; to: number }> = [],
) {
  if (!text.includes("://")) {
    return;
  }

  for (const range of bareUrlRanges(text)) {
    const from = lineFrom + range.from;
    const to = lineFrom + range.to;

    if (!overlapsAnyRange(from, to, protectedRanges)) {
      ranges.push(previewLink.range(from, to));
    }
  }
}

/**
 * Spans (relative to the line) where underscore emphasis must not apply because
 * the renderer treats `_` literally there: markdown links/images, wiki
 * links/embeds, and bare URLs.
 */
function getEmphasisGuardRanges(text: string) {
  const ranges: Array<{ from: number; to: number }> = [];
  const patterns = [
    /!?\[\[[^\]\n]+\]\]/g,
    /!?\[[^\]\n]+\]\([^)\n]+\)/g,
    /\bhttps?:\/\/\S+/g,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) {
        continue;
      }

      ranges.push({ from: match.index, to: match.index + match[0].length });
    }
  }

  return ranges;
}

function addInlineMathDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  activePositions: number[],
  protectedRanges: Array<{ from: number; to: number }> = [],
) {
  for (const match of getInlineMathRanges(text)) {
    const from = lineFrom + match.from;
    const to = lineFrom + match.to;

    if (
      hasActivePositionInRange(activePositions, from, to) ||
      overlapsAnyRange(from, to, protectedRanges)
    ) {
      continue;
    }

    ranges.push(
      Decoration.replace({
        widget: new InlineMathPreviewWidget(match.source),
      }).range(from, to),
    );
  }
}

function getInlineMathRanges(text: string) {
  const ranges: Array<{ from: number; to: number; source: string }> = [];
  let index = 0;

  while (index < text.length) {
    const open = findNextInlineMathDelimiter(text, index);

    if (open < 0) {
      break;
    }

    const close = findNextInlineMathDelimiter(text, open + 1);

    if (close < 0) {
      break;
    }

    const source = text.slice(open + 1, close).trim();

    if (source) {
      ranges.push({
        from: open,
        to: close + 1,
        source,
      });
    }

    index = close + 1;
  }

  return ranges;
}

function findNextInlineMathDelimiter(text: string, start: number) {
  for (let index = start; index < text.length; index += 1) {
    if (text[index] !== "$") {
      continue;
    }

    if (
      text[index - 1] === "$" ||
      text[index + 1] === "$" ||
      hasOddBackslashRun(text, index)
    ) {
      continue;
    }

    return index;
  }

  return -1;
}

function hasOddBackslashRun(text: string, index: number) {
  let count = 0;
  let cursor = index - 1;

  while (cursor >= 0 && text[cursor] === "\\") {
    count += 1;
    cursor -= 1;
  }

  return count % 2 === 1;
}

function getInlineCodeRanges(text: string) {
  const ranges: Array<{ from: number; to: number }> = [];

  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    if (match.index === undefined) {
      continue;
    }

    ranges.push({
      from: match.index,
      to: match.index + match[0].length,
    });
  }

  return ranges;
}

/** Rendered unless a reveal point (`liveRevealField`) is on it. */
function addWikiImageDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  revealPoints: readonly number[],
  protectedRanges: Array<{ from: number; to: number }> = [],
) {
  for (const match of text.matchAll(/!\[\[([^\]\n]+)\]\]/g)) {
    if (match.index === undefined) {
      continue;
    }

    const parts = match[1].split("|", 2);
    const target = parts[0]?.trim() ?? "";
    const alt = parts[1]?.trim() || target;
    const safeSrc = safeExternalImageSrc(target);
    const from = lineFrom + match.index;
    const to = from + match[0].length;

    if (
      !safeSrc ||
      hasActivePositionInRange(revealPoints, from, to) ||
      overlapsAnyRange(from, to, protectedRanges)
    ) {
      continue;
    }

    ranges.push(
      Decoration.replace({
        widget: new WikiImagePreviewWidget(safeSrc, alt),
      }).range(from, to),
    );
  }
}

/** Rendered unless a reveal point (`liveRevealField`) is on it. */
function addWikiLinkDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  revealPoints: readonly number[],
  protectedRanges: Array<{ from: number; to: number }> = [],
) {
  for (const match of text.matchAll(/(?<!!)\[\[([^\]\n]+)\]\]/g)) {
    if (match.index === undefined) {
      continue;
    }

    const from = lineFrom + match.index;
    const to = from + match[0].length;

    if (
      hasActivePositionInRange(revealPoints, from, to) ||
      overlapsAnyRange(from, to, protectedRanges)
    ) {
      continue;
    }

    // Mirrors `findInlineObjects` in live-objects.ts.
    const [target = ""] = match[1].split("|", 2);

    if (target.trim() && match[1] === `${target}|`) {
      addEmptyLinkDecorations(ranges, from, to - 2, to);
      continue;
    }

    const visible = wikiLinkVisibleRange(match[1]);

    if (!visible) {
      continue;
    }

    const visibleFrom = from + 2 + visible.from;
    const visibleTo = from + 2 + visible.to;

    ranges.push(previewWikiLink.range(visibleFrom, visibleTo));
    ranges.push(hiddenMarkdown.range(from, visibleFrom));
    ranges.push(hiddenMarkdown.range(visibleTo, to));
  }
}

function safeExternalImageSrc(target: string) {
  let url: URL;

  try {
    url = new URL(target);
  } catch {
    return null;
  }

  return url.protocol === "https:" || url.protocol === "http:"
    ? url.toString()
    : null;
}

function createWikiLinkCompletionSource(
  wikiLinkMapStore: WikiLinkMapStore,
  wikiCompletionDismissal: WikiCompletionDismissalStore,
  embedSessionToken?: string | null,
) {
  return async (context: CompletionContext) => {
    const region = getOpenWikiLinkCompletionRegion(context.state, context.pos);

    if (!region) {
      return null;
    }

    if (region.query.toLowerCase().startsWith("asset:")) {
      return null;
    }

    if (
      wikiCompletionDismissal.get()?.markerFrom === region.markerFrom &&
      !context.explicit
    ) {
      return null;
    }

    const freshWikiLinks = await fetchWikiLinkCompletionMap(
      wikiLinkMapStore.get(),
      embedSessionToken,
    );
    wikiLinkMapStore.set(freshWikiLinks);
    // An extension's `openLinkCompletion` narrows one specific `[[` (the
    // dictionary's `/term`); every other one still offers every document the
    // author can reach.
    const linkFilter = linkCompletionFilterAt(context.state, region.markerFrom);

    const options = createWikiLinkCompletionOptions(
      freshWikiLinks,
      region.hasClosingMarker,
      region.query,
      linkFilter,
    );
    return {
      from: region.headingFrom ?? region.markerTo,
      to: region.contentTo,
      options,
      validFor: (text: string) =>
        /^[^\[\]\n]*$/.test(text) &&
        text.includes("#") === region.query.includes("#"),
    };
  };
}

function createAssetCompletionSource({
  documentId,
  shareLinkId,
  embedSessionToken,
  onResolvedAsset,
  onError,
}: {
  documentId: string;
  shareLinkId: string | null;
  embedSessionToken?: string | null;
  onResolvedAsset: (asset: AssetCompletionItem) => void;
  onError: (message: string) => void;
}) {
  return async (context: CompletionContext) => {
    const region = getOpenWikiLinkCompletionRegion(context.state, context.pos);

    if (!region || !region.query.toLowerCase().startsWith("asset:")) {
      return null;
    }

    const assetPrefixLength = "asset:".length;
    const query = region.query.slice(assetPrefixLength);
    const assets = await fetchAssetCompletionItems({
      documentId,
      shareLinkId,
      embedSessionToken,
    });
    const options = assets
      .filter((asset) => matchesAssetCompletionQuery(asset, query))
      .map((asset) =>
        createAssetCompletionOption({
          asset,
          documentId,
          shareLinkId,
          embedSessionToken,
          hasClosingMarker: region.hasClosingMarker,
          onResolvedAsset,
          onError,
        }),
      );

    return {
      from: region.markerTo + assetPrefixLength,
      to: region.contentTo,
      options,
      validFor: /^[^\[\]\n]*$/,
    };
  };
}

async function fetchAssetCompletionItems({
  documentId,
  shareLinkId,
  embedSessionToken,
}: {
  documentId: string;
  shareLinkId: string | null;
  embedSessionToken?: string | null;
}) {
  const params = new URLSearchParams({ documentId });

  if (shareLinkId) {
    params.set("shareLinkId", shareLinkId);
  }

  try {
    const response = await fetch(`/api/assets/completions?${params}`, {
      cache: "no-store",
      credentials: "same-origin",
      headers: embedSessionToken
        ? { Authorization: `Bearer ${embedSessionToken}` }
        : undefined,
    });

    if (!response.ok) {
      return [];
    }

    const payload = (await response.json()) as {
      assets?: AssetCompletionItem[];
    };

    return Array.isArray(payload.assets) ? payload.assets : [];
  } catch {
    return [];
  }
}

function createAssetCompletionOption({
  asset,
  documentId,
  shareLinkId,
  embedSessionToken,
  hasClosingMarker,
  onResolvedAsset,
  onError,
}: {
  asset: AssetCompletionItem;
  documentId: string;
  shareLinkId: string | null;
  embedSessionToken?: string | null;
  hasClosingMarker: boolean;
  onResolvedAsset: (asset: AssetCompletionItem) => void;
  onError: (message: string) => void;
}): Completion {
  return {
    label: assetCompletionSearchLabel(asset),
    displayLabel: asset.displayName,
    detail: assetCompletionDetail(asset),
    type: asset.kind === "image" ? "image" : "file",
    apply(view, completion, from, to) {
      void applyAssetCompletion({
        view,
        completion,
        from,
        to,
        asset,
        documentId,
        shareLinkId,
        embedSessionToken,
        hasClosingMarker,
        onResolvedAsset,
        onError,
      });
    },
    info: assetCompletionInfo(asset),
  };
}

async function applyAssetCompletion({
  view,
  completion,
  from,
  to,
  asset,
  documentId,
  shareLinkId,
  embedSessionToken,
  hasClosingMarker,
  onResolvedAsset,
  onError,
}: {
  view: EditorView;
  completion: Completion;
  from: number;
  to: number;
  asset: AssetCompletionItem;
  documentId: string;
  shareLinkId: string | null;
  embedSessionToken?: string | null;
  hasClosingMarker: boolean;
  onResolvedAsset: (asset: AssetCompletionItem) => void;
  onError: (message: string) => void;
}) {
  try {
    const response = await fetch(`/api/assets/${asset.id}/link`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(embedSessionToken
          ? { Authorization: `Bearer ${embedSessionToken}` }
          : {}),
      },
      credentials: "same-origin",
      body: JSON.stringify({ documentId, shareLinkId }),
    });
    const payload = (await response.json()) as {
      asset?: AssetCompletionItem;
      error?: string;
    };

    if (!response.ok || !payload.asset) {
      throw new Error(payload.error ?? "Could not link asset.");
    }

    const label = escapeWikiLinkLabel(
      payload.asset.displayName || asset.displayName,
    );
    const insertText = `${payload.asset.id}|${label}`;
    const text = hasClosingMarker ? insertText : `${insertText}]]`;
    // After the closing `]]` (inserted here, or already there), so typing
    // carries on after the link instead of inside its label.
    const cursor = from + insertText.length + 2;

    onResolvedAsset(payload.asset);
    view.dispatch({
      changes: { from, to, insert: text },
      selection: EditorSelection.cursor(cursor),
      annotations: [pickedCompletion.of(completion), settleLiveObjects.of(true)],
    });
    view.focus();
  } catch (error) {
    onError(error instanceof Error ? error.message : "Could not link asset.");
  }
}

function matchesAssetCompletionQuery(asset: AssetCompletionItem, query: string) {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return true;
  }

  return [
    asset.id,
    asset.displayName,
    asset.altText,
    asset.description,
    asset.mimeType,
    asset.ownerUsername ? `@${asset.ownerUsername}` : "",
  ]
    .filter(Boolean)
    .some((value) => value?.toLowerCase().includes(normalizedQuery));
}

function assetCompletionSearchLabel(asset: AssetCompletionItem) {
  return [
    asset.displayName,
    asset.id,
    asset.altText ?? "",
    asset.ownerUsername ? `@${asset.ownerUsername}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function assetCompletionDetail(asset: AssetCompletionItem) {
  const scope = asset.scope === "mine" ? "my asset" : "in this document";
  return `${scope} · ${asset.kind} · ${formatBytes(asset.sizeBytes)}`;
}

function assetCompletionInfo(asset: AssetCompletionItem) {
  const owner = asset.ownerUsername ? `@${asset.ownerUsername}` : "unknown owner";
  const visibility = asset.visibility === "public" ? "public" : "private";
  return `${asset.displayName}\n${owner} · ${visibility} · ${asset.mimeType}`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ["KiB", "MiB", "GiB"];
  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function getOpenWikiLinkCompletionRegion(
  state: EditorState,
  pos: number,
): WikiCompletionRegion | null {
  const line = state.doc.lineAt(pos);
  const beforeCursor = state.sliceDoc(line.from, pos);
  const markerIndex = beforeCursor.lastIndexOf("[[");

  if (markerIndex < 0) {
    return null;
  }

  const query = beforeCursor.slice(markerIndex + 2);

  if (query.includes("[") || query.includes("]") || query.includes("\n")) {
    return null;
  }

  const markerFrom = line.from + markerIndex;
  const afterCursor = state.sliceDoc(pos, line.to);
  const hasClosingMarker = afterCursor.startsWith("]]");

  return {
    markerFrom,
    markerTo: markerFrom + 2,
    contentTo: pos,
    hasClosingMarker,
    query,
    headingFrom:
      query.lastIndexOf("#") >= 0
        ? markerFrom + 2 + query.lastIndexOf("#") + 1
        : null,
  };
}

function isInsideDismissedWikiCompletionRegion(
  state: EditorState,
  pos: number,
  dismissal: WikiCompletionDismissal,
) {
  const region = getOpenWikiLinkCompletionRegion(state, pos);

  return region?.markerFrom === dismissal.markerFrom;
}

async function fetchWikiLinkCompletionMap(
  fallback: WikiLinkResolutionMap,
  embedSessionToken?: string | null,
) {
  try {
    const response = await fetch("/api/documents/wiki-links", {
      cache: "no-store",
      credentials: "same-origin",
      headers: embedSessionToken
        ? { Authorization: `Bearer ${embedSessionToken}` }
        : undefined,
    });

    if (!response.ok) {
      return fallback;
    }

    const payload: unknown = await response.json();

    if (
      typeof payload === "object" &&
      payload !== null &&
      "wikiLinks" in payload &&
      typeof payload.wikiLinks === "object" &&
      payload.wikiLinks !== null
    ) {
      return payload.wikiLinks as WikiLinkResolutionMap;
    }
  } catch {
    return fallback;
  }

  return fallback;
}

async function fetchWikiEmbedBodies(
  keys: string[],
  embedSessionToken?: string | null,
): Promise<WikiLinkResolutionMap> {
  try {
    const query = keys.map((key) => `embed=${encodeURIComponent(key)}`).join("&");
    const response = await fetch(`/api/documents/wiki-links?${query}`, {
      cache: "no-store",
      credentials: "same-origin",
      headers: embedSessionToken
        ? { Authorization: `Bearer ${embedSessionToken}` }
        : undefined,
    });

    if (!response.ok) {
      return {};
    }

    const payload: unknown = await response.json();

    if (
      typeof payload === "object" &&
      payload !== null &&
      "wikiLinks" in payload &&
      typeof payload.wikiLinks === "object" &&
      payload.wikiLinks !== null
    ) {
      return payload.wikiLinks as WikiLinkResolutionMap;
    }
  } catch {
    // Leave the embed showing its unavailable state.
  }

  return {};
}

function createWikiLinkCompletionOptions(
  wikiLinks?: WikiLinkResolutionMap,
  hasClosingMarker = false,
  query = "",
  linkFilter: ((link: WikiLinkInfo) => boolean) | null = null,
): Completion[] {
  const options: Completion[] = [];
  const targetOptions = createWikiTargetCompletionOptions(
    wikiLinks,
    hasClosingMarker,
    query,
  );

  if (targetOptions) {
    return targetOptions;
  }

  for (const [key, resolution] of Object.entries(wikiLinks ?? {})) {
    if (
      !isWikiCompletionDocumentKey(key) ||
      resolution.status !== "resolved" ||
      (linkFilter &&
        !linkFilter({
          target: resolution.label ?? key,
          label: resolution.label ?? key,
          href: resolution.href ?? null,
          resolved: true,
          isDefinition: Boolean(resolution.isDefinition),
          preview: resolution.preview ?? null,
          excerpt: null,
          occurrence: 0,
        })) ||
      !matchesWikiResolutionCompletionQuery(key, resolution, query)
    ) {
      continue;
    }

    const title = resolution.label?.trim() || "Untitled document";
    const insertText = `${key}|${escapeWikiLinkLabel(title)}`;

    options.push({
      label: wikiCompletionDocumentSearchLabel(key, resolution),
      displayLabel: title,
      detail: wikiCompletionDocumentDetail(key, resolution),
      type: "text",
      apply: createWikiCompletionApply(insertText, hasClosingMarker),
      info: wikiCompletionDocumentInfo(key),
    });
  }

  return options.sort((first, second) => first.label.localeCompare(second.label));
}

function createWikiTargetCompletionOptions(
  wikiLinks: WikiLinkResolutionMap | undefined,
  hasClosingMarker: boolean,
  query: string,
): Completion[] | null {
  const hashIndex = query.lastIndexOf("#");

  if (hashIndex < 0) {
    return null;
  }

  const documentQuery = query.slice(0, hashIndex).trim();
  const targetQuery = query.slice(hashIndex + 1).trim().toLowerCase();
  const docs = Object.entries(wikiLinks ?? {}).filter(
    ([key, resolution]) =>
      isWikiCompletionDocumentKey(key) &&
      resolution.status === "resolved" &&
      matchesWikiResolutionCompletionQuery(key, resolution, documentQuery, {
        allowPublicWithoutNamespace: true,
      }),
  );
  const options: Completion[] = [];

  for (const [key, resolution] of docs) {
    const title = resolution.label?.trim() || "Untitled document";

    for (const anchor of wikiCompletionAnchorsForResolution(resolution)) {
      if (!matchesWikiTargetQuery(anchor, targetQuery)) {
        continue;
      }

      options.push({
        label: `${key}#${anchor.id} ${title} ${anchor.label}`,
        displayLabel: `${title} # ${wikiCompletionAnchorLabel(anchor)}`,
        detail: wikiCompletionAnchorDetail(anchor),
        type: "text",
        apply: createWikiCompletionApply(
          escapeWikiLinkLabel(anchor.id),
          hasClosingMarker,
        ),
        info: wikiCompletionAnchorInfo(anchor),
      });
    }
  }

  return options.sort((first, second) => first.label.localeCompare(second.label));
}

function wikiCompletionAnchorsForResolution(
  resolution: WikiLinkResolutionMap[string],
): WikiLinkAnchor[] {
  if (resolution.anchors?.length) {
    return resolution.anchors;
  }

  return (resolution.headings ?? []).map((heading) => ({
    type: "heading" as const,
    id: heading.slug,
    label: heading.text,
    level: heading.level,
  }));
}

function matchesWikiTargetQuery(anchor: WikiLinkAnchor, query: string) {
  if (!query) {
    return true;
  }

  return (
    anchor.id.toLowerCase().includes(query) ||
    anchor.label.toLowerCase().includes(query)
  );
}

function wikiCompletionAnchorLabel(anchor: WikiLinkAnchor) {
  if (anchor.type === "heading") {
    return anchor.label;
  }

  return `${anchor.id} ${anchor.label}`;
}

function wikiCompletionAnchorDetail(anchor: WikiLinkAnchor) {
  if (anchor.type === "heading") {
    return `H${anchor.level}`;
  }

  return anchor.type === "region" ? "region" : "block";
}

function wikiCompletionAnchorInfo(anchor: WikiLinkAnchor) {
  if (anchor.type === "heading") {
    return "Link to a heading inside this document";
  }

  if (anchor.type === "region") {
    return "Link to a hidden Vault region inside this document";
  }

  return "Link to an Obsidian-style block anchor inside this document";
}

/**
 * Enter at the end of an empty top-level list item (`- `, `1. `, `- [ ] `)
 * leaves the list: the empty item becomes the blank line that ends the list,
 * and the caret starts a paragraph below it. Without that blank line the next
 * line would be read as part of the last item (a lazy continuation).
 */
function exitEmptyTopLevelListItem(view: EditorView) {
  const { state } = view;
  const selection = state.selection.main;
  if (!selection.empty) return false;
  const line = state.doc.lineAt(selection.head);
  if (selection.head !== line.to || line.number === 1) return false;
  if (!/^(?:[-*+]|\d{1,9}[.)])(?: \[[ xX]\])?[ \t]*$/.test(line.text)) return false;
  const previous = state.doc.line(line.number - 1).text;
  if (!/^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(previous) && !/^\s+\S/.test(previous)) return false;
  // The item's line becomes two: a blank line ending the list, then the
  // caret's own line (before any blank line already following).
  view.dispatch({
    changes: { from: line.from, to: line.to, insert: "\n" },
    selection: EditorSelection.cursor(line.from + 1),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

function createWikiCompletionApply(insertText: string, hasClosingMarker: boolean) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const text = hasClosingMarker ? insertText : `${insertText}]]`;
    // After the closing `]]` (inserted here, or already there), so typing
    // carries on after the link instead of inside its label.
    const cursor = from + insertText.length + 2;

    view.dispatch({
      changes: { from, to, insert: text },
      selection: EditorSelection.cursor(cursor),
      annotations: [pickedCompletion.of(completion), settleLiveObjects.of(true)],
    });
  };
}

/** The documents the link panel can point at, from the `[[` completion map. */
function linkPanelDocuments(wikiLinks: WikiLinkResolutionMap) {
  return Object.entries(wikiLinks)
    .filter(
      ([key, resolution]) =>
        isWikiCompletionDocumentKey(key) &&
        resolution.status === "resolved" &&
        matchesWikiResolutionCompletionQuery(key, resolution, ""),
    )
    .map(([key, resolution]) => ({
      key,
      title: resolution.label?.trim() || "Untitled document",
      detail: wikiCompletionDocumentDetail(key, resolution),
    }));
}

function isWikiCompletionDocumentKey(key: string) {
  return (
    key.startsWith("doc:") ||
    key.startsWith("guide:") ||
    key.startsWith("public:")
  );
}

function wikiCompletionDocumentDetail(
  key: string,
  resolution: WikiLinkResolutionMap[string],
) {
  if (key.startsWith("guide:")) {
    return "guide";
  }

  if (key.startsWith("public:")) {
    return resolution.ownerUsername
      ? `public · @${resolution.ownerUsername}`
      : "public";
  }

  return resolution.source === "public" && resolution.ownerUsername
    ? `public · @${resolution.ownerUsername}`
    : "document";
}

function wikiCompletionDocumentInfo(key: string) {
  if (key.startsWith("guide:")) {
    return "Insert a stable link to an official Vault guide";
  }

  if (key.startsWith("public:")) {
    return "Insert a stable link to a published Vault document";
  }

  return "Insert a stable Vault document link";
}

function wikiCompletionDocumentSearchLabel(
  key: string,
  resolution: WikiLinkResolutionMap[string],
) {
  return [
    key,
    resolution.label ?? "",
    resolution.ownerUsername ? `@${resolution.ownerUsername}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function matchesWikiResolutionCompletionQuery(
  key: string,
  resolution: WikiLinkResolutionMap[string],
  query: string,
  options: { allowPublicWithoutNamespace?: boolean } = {},
) {
  const isImplicitPublicDocument =
    key.startsWith("doc:") && resolution.source === "public";

  if (!query) {
    return (
      (key.startsWith("doc:") && !isImplicitPublicDocument) ||
      key.startsWith("guide:")
    );
  }

  const normalizedQuery = query.toLowerCase();
  const normalizedTitle = (resolution.label ?? "").toLowerCase();
  const ownerUsername = (resolution.ownerUsername ?? "").toLowerCase();

  if (normalizedQuery.startsWith("guide:")) {
    const target = normalizedQuery.slice(6).split("|", 1)[0]?.trim();

    return (
      key.startsWith("guide:") &&
      (!target ||
        key.slice(6).includes(target) ||
        normalizedTitle.includes(target))
    );
  }

  if (normalizedQuery.startsWith("public:")) {
    const target = normalizedQuery.slice(7).split("|", 1)[0]?.trim();

    return (
      key.startsWith("public:") &&
      (!target ||
        key.slice(7).includes(target) ||
        normalizedTitle.includes(target) ||
        ownerUsername.includes(target.replace(/^@/, "")))
    );
  }

  if (normalizedQuery.startsWith("doc:")) {
    const target = normalizedQuery.slice(4).split("|", 1)[0]?.trim();
    return Boolean(
      target && key.startsWith("doc:") && key.slice(4).startsWith(target),
    );
  }

  if (
    (key.startsWith("public:") || isImplicitPublicDocument) &&
    !options.allowPublicWithoutNamespace
  ) {
    return false;
  }

  return normalizedTitle.includes(normalizedQuery);
}

function addInlineHtmlDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  activePositions: number[],
) {
  const inlineHtml =
    /<(a|abbr|b|cite|code|data|del|em|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var)(\s[^>]*)?>[\s\S]*?<\/\1>/gi;

  for (const match of text.matchAll(inlineHtml)) {
    if (match.index === undefined) {
      continue;
    }

    const from = lineFrom + match.index;
    const to = from + match[0].length;

    if (hasActivePositionInRange(activePositions, from, to)) {
      continue;
    }

    ranges.push(
      Decoration.replace({
        widget: new InlineHtmlPreviewWidget(match[0]),
      }).range(from, to),
    );
  }
}

function addRegexDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  regex: RegExp,
  contentDecoration: Decoration,
  markerOffsets: Array<[number, number]>,
  activePositions: number[],
  protectedRanges: Array<{ from: number; to: number }> = [],
) {
  for (const match of text.matchAll(regex)) {
    if (match.index === undefined) {
      continue;
    }

    const from = lineFrom + match.index;
    const to = from + match[0].length;

    if (
      hasActivePositionInRange(activePositions, from, to) ||
      overlapsAnyRange(from, to, protectedRanges)
    ) {
      continue;
    }

    ranges.push(contentDecoration.range(from, to));

    for (const [startOffset, endOffset] of markerOffsets) {
      const markerFrom = startOffset >= 0 ? from + startOffset : to + startOffset;
      const markerTo = endOffset > 0 ? from + endOffset : to + endOffset;
      ranges.push(hiddenMarkdown.range(markerFrom, markerTo));
    }
  }
}

/** Rendered unless a reveal point (`liveRevealField`) is on it. */
function addLinkDecorations(
  ranges: RangeLike[],
  lineFrom: number,
  text: string,
  revealPoints: readonly number[],
  protectedRanges: Array<{ from: number; to: number }> = [],
) {
  for (const match of text.matchAll(/\[([^\]\n]+)]\(([^)\n]+)\)/g)) {
    if (match.index === undefined) {
      continue;
    }

    const from = lineFrom + match.index;
    const labelStart = from + 1;
    const labelEnd = labelStart + match[1].length;
    const to = from + match[0].length;

    if (
      hasActivePositionInRange(revealPoints, from, to) ||
      overlapsAnyRange(from, to, protectedRanges)
    ) {
      continue;
    }

    ranges.push(previewLink.range(labelStart, labelEnd));
    ranges.push(hiddenMarkdown.range(from, labelStart));
    ranges.push(hiddenMarkdown.range(labelEnd, to));
  }

  // `[](url)`: a link whose label was emptied to be retyped (not an image).
  for (const match of text.matchAll(/(?<![![])\[]\(([^)\n]+)\)/g)) {
    if (match.index === undefined) {
      continue;
    }

    const from = lineFrom + match.index;
    const to = from + match[0].length;

    if (
      hasActivePositionInRange(revealPoints, from, to) ||
      overlapsAnyRange(from, to, protectedRanges)
    ) {
      continue;
    }

    addEmptyLinkDecorations(ranges, from, from + 1, to);
  }
}

function overlapsAnyRange(
  from: number,
  to: number,
  ranges: Array<{ from: number; to: number }>,
) {
  return ranges.some((range) => from < range.to && to > range.from);
}

/**
 * Whether a caret stands in a list marker, as opposed to at the start of the
 * item's text, right after it: there the bullet, number or box stays drawn, so
 * starting an item or clicking at its start never turns it back into source.
 */
function isInsideMarker(activePositions: readonly number[], from: number, to: number) {
  return activePositions.some((position) => position >= from && position < to);
}

function hasActivePositionInRange(
  activePositions: readonly number[],
  from: number,
  to: number,
) {
  return activePositions.some((position) => position >= from && position <= to);
}

function sanitizeHtmlPreviewDom(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  const elementsToRemove: Element[] = [];
  const elements: Element[] = [];

  while (walker.nextNode()) {
    elements.push(walker.currentNode as Element);
  }

  for (const element of elements) {
    const tagName = element.tagName.toLowerCase();

    if (blockedHtmlTags.has(tagName)) {
      elementsToRemove.push(element);
      continue;
    }

    if (tagName === "iframe") {
      const safeSrc = safeIframeSrc(element.getAttribute("src"));

      if (!safeSrc) {
        elementsToRemove.push(element);
        continue;
      }

      for (const attribute of Array.from(element.attributes)) {
        if (
          ![
            "src",
            "title",
            "width",
            "height",
            "style",
            "class",
          ].includes(attribute.name.toLowerCase())
        ) {
          element.removeAttribute(attribute.name);
        }
      }

      element.setAttribute("src", safeSrc);
      element.setAttribute("allow", iframeAllow);
      element.setAttribute("allowfullscreen", "true");
      element.setAttribute("loading", "lazy");
      element.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      element.setAttribute("sandbox", iframeSandbox);
    }

    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value;

      if (name.startsWith("on")) {
        element.removeAttribute(attribute.name);
        continue;
      }

      if (name === "style") {
        const style = sanitizeInlineStyle(value);

        if (style) {
          element.setAttribute("style", style);
        } else {
          element.removeAttribute(attribute.name);
        }

        continue;
      }

      if ((name === "href" || name === "src") && !safeHtmlUrl.test(value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }

  for (const element of elementsToRemove) {
    element.remove();
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function trailingBlockAnchorMatch(text: string) {
  const match = text.match(/(?:^|\s)(\^[A-Za-z0-9_-]+)\s*$/);

  if (!match || match.index === undefined) {
    return null;
  }

  const markerOffset = match[0].indexOf(match[1]);

  return {
    index: match.index + markerOffset,
    text: match[1],
  };
}

function CollaborationPresence({ users }: { users: CollabPresenceUser[] }) {
  if (users.length < 2) {
    return null;
  }

  return (
    <div
      className="group/presence relative -my-2 hidden shrink-0 items-center py-2 pr-1 sm:flex"
      aria-label={`${users.length} people in this document`}
    >
      <div className="flex -space-x-3 transition-[gap] duration-150 ease-out group-hover/presence:space-x-1">
        {users.slice(0, 8).map((user) => (
          <div key={user.clientId} className="group/user relative">
            <span
              className="flex size-8 items-center justify-center overflow-hidden rounded-full border-2 bg-background text-[0.7rem] font-semibold text-foreground shadow-[0_0_0_1px_var(--background)] transition-transform duration-150 group-hover/presence:shadow-none group-hover/user:-translate-y-0.5"
              style={{
                borderColor: user.color,
                boxShadow: `0 0 0 1px var(--background), 0 0 16px ${user.colorLight}`,
              }}
            >
              {user.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.image}
                  alt=""
                  className="size-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                getInitials(user.name)
              )}
            </span>
            <span className="pointer-events-none absolute left-1/2 top-full z-30 mt-2 hidden w-max max-w-60 -translate-x-1/2 border border-border bg-popover px-3 py-2 text-left text-xs text-popover-foreground shadow-xl group-hover/user:block">
              <span className="block font-medium">{user.name}</span>
              {user.email ? (
                <span className="mt-0.5 block text-muted-foreground">
                  {user.email}
                </span>
              ) : null}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return "V";
  }

  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

type InlineFormat = "bold" | "italic" | "code";

type InlineRange = {
  from: number;
  to: number;
  contentFrom: number;
  contentTo: number;
  open: string;
  close: string;
};

const inlineFormatConfig: Record<
  InlineFormat,
  {
    wrappers: Array<{ open: string; close: string }>;
    preferred: { open: string; close: string };
    placeholder: string;
  }
> = {
  bold: {
    wrappers: [{ open: "**", close: "**" }],
    preferred: { open: "**", close: "**" },
    placeholder: "bold text",
  },
  italic: {
    wrappers: [
      { open: "_", close: "_" },
      { open: "*", close: "*" },
    ],
    preferred: { open: "_", close: "_" },
    placeholder: "italic text",
  },
  code: {
    wrappers: [{ open: "`", close: "`" }],
    preferred: { open: "`", close: "`" },
    placeholder: "code",
  },
};

function toggleInlineFormat(view: EditorView, format: InlineFormat) {
  const selection = view.state.selection.main;
  const config = inlineFormatConfig[format];
  const existingRange = findInlineFormatRange(view, format);

  if (existingRange) {
    unwrapInlineRange(view, existingRange, selection);
    return;
  }

  const target = getInlineWrapTarget(view, config.placeholder);
  wrapInlineRange(view, target.from, target.to, config.preferred, target.text);
}

function findInlineFormatRange(
  view: EditorView,
  format: InlineFormat,
): InlineRange | null {
  const selection = view.state.selection.main;
  const text = view.state.doc.toString();
  const config = inlineFormatConfig[format];

  for (const wrapper of config.wrappers) {
    const ranges = findWrapperRanges(text, wrapper.open, wrapper.close, format);
    const selectedText = view.state.sliceDoc(selection.from, selection.to);

    if (
      selectedText.startsWith(wrapper.open) &&
      selectedText.endsWith(wrapper.close)
    ) {
      return {
        from: selection.from,
        to: selection.to,
        contentFrom: selection.from + wrapper.open.length,
        contentTo: selection.to - wrapper.close.length,
        open: wrapper.open,
        close: wrapper.close,
      };
    }

    const range = ranges.find((candidate) =>
      selectionTouchesInlineRange(selection.from, selection.to, candidate),
    );

    if (range) {
      return range;
    }
  }

  return null;
}

function findWrapperRanges(
  text: string,
  open: string,
  close: string,
  format: InlineFormat,
) {
  const ranges: InlineRange[] = [];
  let searchFrom = 0;

  while (searchFrom < text.length) {
    const openIndex = findNextMarker(text, open, searchFrom, format);

    if (openIndex === -1) {
      break;
    }

    const contentFrom = openIndex + open.length;
    const closeIndex = findNextMarker(text, close, contentFrom, format);

    if (closeIndex === -1) {
      break;
    }

    ranges.push({
      from: openIndex,
      to: closeIndex + close.length,
      contentFrom,
      contentTo: closeIndex,
      open,
      close,
    });
    searchFrom = closeIndex + close.length;
  }

  return ranges;
}

function findNextMarker(
  text: string,
  marker: string,
  from: number,
  format: InlineFormat,
) {
  let index = text.indexOf(marker, from);

  while (index !== -1) {
    if (format !== "italic" || marker !== "*" || isSingleAsterisk(text, index)) {
      return index;
    }

    index = text.indexOf(marker, index + 1);
  }

  return -1;
}

function isSingleAsterisk(text: string, index: number) {
  return text[index - 1] !== "*" && text[index + 1] !== "*";
}

function selectionTouchesInlineRange(
  selectionFrom: number,
  selectionTo: number,
  range: InlineRange,
) {
  if (selectionFrom === selectionTo) {
    return selectionFrom > range.from && selectionFrom < range.to;
  }

  return selectionFrom < range.to && selectionTo > range.from;
}

function unwrapInlineRange(
  view: EditorView,
  range: InlineRange,
  selection: EditorSelection["main"],
) {
  const removedBeforeSelection =
    selection.from > range.contentFrom ? range.open.length : 0;
  const removedBeforeSelectionEnd =
    selection.to > range.contentFrom ? range.open.length : 0;

  view.dispatch({
    changes: [
      { from: range.contentTo, to: range.contentTo + range.close.length },
      { from: range.from, to: range.from + range.open.length },
    ],
    selection: EditorSelection.range(
      Math.max(range.from, selection.from - removedBeforeSelection),
      Math.max(range.from, selection.to - removedBeforeSelectionEnd),
    ),
    scrollIntoView: true,
  });
  view.focus();
}

function getInlineWrapTarget(view: EditorView, placeholder: string) {
  const selection = view.state.selection.main;
  const selectedText = view.state.sliceDoc(selection.from, selection.to);

  if (selectedText) {
    return {
      from: selection.from,
      to: selection.to,
      text: selectedText,
    };
  }

  const word = wordRangeAtPosition(view, selection.from);

  if (word) {
    return word;
  }

  return {
    from: selection.from,
    to: selection.to,
    text: placeholder,
  };
}

function wordRangeAtPosition(view: EditorView, position: number) {
  const line = view.state.doc.lineAt(position);
  const offset = position - line.from;
  const wordPattern = /[A-Za-z0-9_'-]/;
  let start = offset;
  let end = offset;

  while (start > 0 && wordPattern.test(line.text[start - 1])) {
    start -= 1;
  }

  while (end < line.text.length && wordPattern.test(line.text[end])) {
    end += 1;
  }

  if (start === end) {
    return null;
  }

  return {
    from: line.from + start,
    to: line.from + end,
    text: line.text.slice(start, end),
  };
}

function wrapInlineRange(
  view: EditorView,
  from: number,
  to: number,
  wrapper: { open: string; close: string },
  text: string,
) {
  const replacement = `${wrapper.open}${text}${wrapper.close}`;
  const anchor = from + wrapper.open.length;
  const head = anchor + text.length;

  view.dispatch({
    changes: { from, to, insert: replacement },
    selection: EditorSelection.range(anchor, head),
    scrollIntoView: true,
  });
  view.focus();
}

function toggleLink(view: EditorView) {
  const selection = view.state.selection.main;
  const existingLink = findLinkRange(view);

  if (existingLink) {
    view.dispatch({
      changes: {
        from: existingLink.from,
        to: existingLink.to,
        insert: existingLink.label,
      },
      selection: EditorSelection.range(
        Math.max(
          existingLink.from,
          Math.min(selection.from, existingLink.labelEnd) -
            (selection.from > existingLink.labelStart ? 1 : 0),
        ),
        Math.max(
          existingLink.from,
          Math.min(selection.to, existingLink.labelEnd) -
            (selection.to > existingLink.labelStart ? 1 : 0),
        ),
      ),
      scrollIntoView: true,
    });
    view.focus();
    return;
  }

  const target = getInlineWrapTarget(view, "link text");
  const text = target.text;
  const url = "https://example.com";
  const replacement = `[${text}](${url})`;
  const urlStart = target.from + text.length + 3;

  view.dispatch({
    changes: { from: target.from, to: target.to, insert: replacement },
    selection: EditorSelection.range(urlStart, urlStart + url.length),
    scrollIntoView: true,
  });
  view.focus();
}

function findLinkRange(view: EditorView) {
  const selection = view.state.selection.main;
  const text = view.state.doc.toString();

  for (const match of text.matchAll(/\[([^\]\n]+)]\(([^)\n]+)\)/g)) {
    if (match.index === undefined) {
      continue;
    }

    const from = match.index;
    const to = from + match[0].length;

    if (
      selection.from === selection.to
        ? selection.from > from && selection.from < to
        : selection.from < to && selection.to > from
    ) {
      const labelStart = from + 1;
      const labelEnd = labelStart + match[1].length;

      return {
        from,
        to,
        label: match[1],
        labelStart,
        labelEnd,
      };
    }
  }

  return null;
}

function toggleCodeFence(view: EditorView) {
  const selection = view.state.selection.main;
  const selectedText = view.state.sliceDoc(selection.from, selection.to);
  const fenceMatch = selectedText.match(/^```[^\n]*\n([\s\S]*)\n```$/);

  if (fenceMatch) {
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert: fenceMatch[1] },
      selection: EditorSelection.range(
        selection.from,
        selection.from + fenceMatch[1].length,
      ),
      scrollIntoView: true,
    });
    view.focus();
    return;
  }

  // Leave the cursor on the language word and open the language menu: picking
  // one names the block and, for an empty block, fills in starter code. In a
  // list item the block continues the item (`live-lists.ts`).
  const fence = `\`\`\`\n${selectedText || ""}\n\`\`\``;
  if (!insertBlockInListItem(view, fence, 3)) insertBlock(view, fence, 3);
  startCompletion(view);
}

/**
 * A starter drawing (`lib/visuals/starters.ts`), with its title selected so the
 * first keystroke renames it; the source stays open beside the drawing. In a
 * list item it continues the item, like a code block.
 */
function insertVisualStarter(view: EditorView, starter: VisualStarter) {
  const offset = starter.fence.indexOf(starter.select);
  if (insertBlockInListItem(view, starter.fence, offset)) {
    // The list helper indents the lines, so find the title again.
    const head = view.state.selection.main.head;
    view.dispatch({ selection: EditorSelection.range(head, head + starter.select.length) });
    return;
  }
  insertBlock(view, starter.fence, offset, starter.select.length);
}

/**
 * `editor.openLinkCompletion()`: types `[[` at the selection and opens the
 * wiki-link completion, narrowed by `filter` when one is given. The narrowing
 * is keyed to the marker just inserted, so an unrelated `[[` still offers
 * every document the author can reach.
 */
function openLinkCompletionAt(
  view: EditorView,
  filter?: (link: WikiLinkInfo) => boolean,
) {
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: "[[" },
    selection: EditorSelection.cursor(from + 2),
  });
  if (filter) {
    narrowLinkCompletion(view, { markerFrom: from, filter });
  }
  view.focus();
  startCompletion(view);
}

/** An open extension dialog (`editor.openDialog`), rendered by the host. */
function ExtensionDialog({
  request,
  editorModules,
  context,
  onClose,
}: {
  request: { extensionId: string; id: string; props: JsonValue | undefined };
  editorModules: EditorModule[];
  context: { documentId: string; folderId: string | null; settings: Record<string, unknown> };
  onClose: (result: JsonValue | null) => void;
}) {
  const Dialog = editorModules.find(
    (candidate) => candidate.manifestId === request.extensionId,
  )?.dialogs[request.id];

  useEffect(() => {
    // A dialog id no loaded module declares resolves as dismissed, never hangs.
    if (!Dialog) onClose(null);
  }, [Dialog, onClose]);

  if (!Dialog) return null;

  return (
    <Dialog
      ctx={{ extensionId: request.extensionId, ...context }}
      props={request.props}
      close={(result) => onClose(result ?? null)}
    />
  );
}

/**
 * The Live-mode hover card for a link an extension previews: its preview, and
 * either a way into the linked document or the extension's action (e.g. the
 * dictionary's "Define" on an unresolved term).
 */
function ExtensionLinkHoverCard({
  hover,
  extensions,
  onAction,
  onClose,
}: {
  hover: LinkHoverTarget;
  extensions: DocumentExtensions | null;
  onAction: (command: string, args?: JsonValue) => void;
  onClose: () => void;
}) {
  // A web link: the page's own preview card.
  if (hover.url) {
    return (
      <LinkHoverCard anchor={hover.anchor} title="" variant="page" footer={<WebLinkOpen url={hover.url} />} onClose={onClose}>
        <WebLinkPreview url={hover.url} />
      </LinkHoverCard>
    );
  }
  const resolved = resolveLinkPreview(hover.link, extensions);
  if (!resolved) return null;
  const { preview } = resolved;

  return (
    <LinkHoverCard
      anchor={hover.anchor}
      title={preview.title}
      variant={resolved.core ? "page" : undefined}
      footer={
        preview.action ? (
          <button
            type="button"
            className="vault-md-definition-card-action"
            onClick={() => onAction(preview.action!.command, preview.action!.args)}
          >
            {preview.action.label}
          </button>
        ) : hover.link.href ? (
          <LinkCardOpenLink href={hover.link.href} />
        ) : null
      }
      onClose={onClose}
    >
      {resolved.core && hover.link.href ? (
        <DocumentExcerptPreview
          href={hover.link.href}
          title={preview.title}
          initial={preview.markdown}
          renderMarkdown={(markdown) => (
            <MarkdownDocument markdown={markdown} disableLinks contained={false} />
          )}
        />
      ) : preview.markdown ? (
        <MarkdownDocument
          markdown={preview.markdown}
          disableLinks
          compact
          contained={false}
        />
      ) : (
        <p className="vault-md-definition-card-empty">{preview.emptyText ?? ""}</p>
      )}
    </LinkHoverCard>
  );
}

function insertMarkdownAtSelection(view: EditorView, markdown: string) {
  // An image inserted in a list item continues the item (`live-lists.ts`).
  if (insertBlockInListItem(view, markdown, null)) return;

  const selection = view.state.selection.main;
  const line = view.state.doc.lineAt(selection.from);
  const needsLeadingBreak = selection.from > line.from;
  const insert = `${needsLeadingBreak ? "\n\n" : ""}${markdown}`;

  view.dispatch({
    changes: { from: selection.from, to: selection.to, insert },
    selection: EditorSelection.cursor(selection.from + insert.length),
    scrollIntoView: true,
  });
  view.focus();
}

function firstSupportedAssetFile(files?: FileList | null) {
  if (!files) {
    return null;
  }

  return (
    Array.from(files).find((file) =>
      [
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/gif",
        "application/pdf",
      ].includes(file.type),
    ) ?? null
  );
}

function insertVaultRegion(view: EditorView) {
  const selection = view.state.selection.main;
  const selectedText = view.state.sliceDoc(selection.from, selection.to);
  const body = selectedText || "Region content";
  const text = `<!-- vault-region id="region-id" title="Region title" foldable collapsed -->\n${body}\n<!-- /vault-region -->`;
  const idOffset = text.indexOf("region-id");
  const cursorOffset = idOffset >= 0 ? idOffset : null;

  insertBlock(view, text, cursorOffset);
}

function insertAssetGroup(view: EditorView) {
  const selection = view.state.selection.main;
  const fromLine = view.state.doc.lineAt(selection.from);
  const toLine = view.state.doc.lineAt(selection.to);
  const lines = [];

  for (
    let lineNumber = fromLine.number;
    lineNumber <= toLine.number;
    lineNumber += 1
  ) {
    lines.push(view.state.doc.line(lineNumber));
  }

  const selectedAssetLines = lines
    .map((line) => line.text.trim())
    .filter(Boolean)
    .filter((line) => parseAssetEmbedSource(line));
  const body =
    selectedAssetLines.length > 0
      ? selectedAssetLines.join("\n")
      : "![[asset:<asset-id>|Image]]\n![[asset:<asset-id>|Image]]";
  const columns =
    selectedAssetLines.length >= 2 && selectedAssetLines.length <= 4
      ? String(selectedAssetLines.length)
      : "auto";
  const fence = formatAssetGroupFence({
    layout: "grid",
    align: "center",
    width: "full",
    gap: "medium",
    columns: columns as AssetGroupColumns,
    caption: null,
  });
  const replacement = `${fence}\n${body}\n:::`;
  const replacingRealSelection =
    selectedAssetLines.length > 0 &&
    lines.every((line) => {
      const trimmed = line.text.trim();

      return !trimmed || Boolean(parseAssetEmbedSource(trimmed));
    });

  if (replacingRealSelection) {
    const from = fromLine.from;
    const to = toLine.to;

    view.dispatch({
      changes: { from, to, insert: replacement },
      selection: EditorSelection.cursor(from + replacement.length),
      scrollIntoView: true,
    });
    view.focus();
    return;
  }

  insertBlock(view, replacement, replacement.indexOf("<asset-id>"));
}

const listStyleTargets: Partial<Record<MarkdownFormat, ListStyleTarget>> = {
  bulletList: "bullet",
  orderedList: "ordered",
  taskList: "task",
};

function toggleLinePrefix(
  view: EditorView,
  prefix: string,
  format: MarkdownFormat,
) {
  const selection = view.state.selection.main;
  const fromLine = view.state.doc.lineAt(selection.from);
  const toLine = view.state.doc.lineAt(selection.to);
  const listTarget = listStyleTargets[format];

  // Lists switch type in place, keeping each line's indentation
  // (`planListStyleToggle`), so a nested item stays nested.
  if (listTarget) {
    const doc = view.state.doc;
    const changes = planListStyleToggle(
      doc.toJSON(),
      fromLine.number - 1,
      toLine.number - 1,
      listTarget,
    ).map((edit) => {
      const line = doc.line(edit.line + 1);
      return { from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert };
    });

    view.dispatch({
      changes,
      selection: view.state.selection.map(view.state.changes(changes), 1),
      scrollIntoView: true,
    });
    view.focus();
    return;
  }

  const lines = [];

  for (let lineNumber = fromLine.number; lineNumber <= toLine.number; lineNumber += 1) {
    lines.push(view.state.doc.line(lineNumber));
  }

  const prefixMatches = lines.map((line) =>
    getRemovablePrefixLength(format, line.text, prefix),
  );
  const allHavePrefix = prefixMatches.every((length) => length > 0);
  const changes = lines.map((line) => {
    const removablePrefixLength = getRemovablePrefixLength(
      format,
      line.text,
      prefix,
    );

    if (allHavePrefix) {
      return {
        from: line.from,
        to: line.from + removablePrefixLength,
        insert: "",
      };
    }

    const lineText = line.text;
    const existingPrefix = prefixToReplace(format, lineText);
    const from = line.from;
    const to = existingPrefix ? line.from + existingPrefix.length : line.from;

    return { from, to, insert: prefix };
  });
  const transaction = view.state.update({
    changes,
    selection: view.state.selection.map(
      view.state.changes(changes),
      1,
    ),
    scrollIntoView: true,
  });

  view.dispatch(transaction);
  view.focus();
}

function getRemovablePrefixLength(
  format: MarkdownFormat,
  lineText: string,
  prefix: string,
) {
  if (format === "heading1" || format === "heading2" || format === "heading3") {
    return lineText.startsWith(prefix) ? prefix.length : 0;
  }

  if (format === "blockquote") {
    return lineText.match(/^(>\s+)/)?.[0].length ?? 0;
  }

  return lineText.startsWith(prefix) ? prefix.length : 0;
}

function prefixToReplace(format: MarkdownFormat, lineText: string) {
  if (format === "heading1" || format === "heading2" || format === "heading3") {
    return lineText.match(/^(#{1,6}\s+)/)?.[0] ?? null;
  }

  if (format === "blockquote") {
    return lineText.match(/^(>\s+)/)?.[0] ?? null;
  }

  return null;
}
