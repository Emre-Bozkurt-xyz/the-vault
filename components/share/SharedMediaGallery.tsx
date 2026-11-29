"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Link from "next/link";
import {
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Download,
  Eye,
  File as FileIcon,
  FileArchive,
  FileText,
  Film,
  Folder,
  ImageIcon,
  Loader2,
  MoreHorizontal,
  Play,
  Search,
  X,
} from "lucide-react";

import type { AssetLibraryItem } from "@/components/assets/AssetLibraryClient";
import { JustifiedGrid } from "@/components/assets/JustifiedGrid";
import { ViewControls, type KindFilter } from "@/components/assets/LibraryToolbar";
import { RENDER_STEP, formatDuration } from "@/components/assets/MediaItemViews";
import { MediaViewer } from "@/components/assets/MediaViewer";
import { RenditionImage } from "@/components/assets/RenditionImage";
import { assetTypeLabel, downloadAsset } from "@/components/assets/asset-ui";
import { useBulkDownload } from "@/components/assets/useBulkDownload";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useCloseOnBack } from "@/components/ui/use-close-on-back";
import { useMediaQuery } from "@/components/workspace/panel-visibility";
import { ZIP_NOTICES, fileCountLabel, type ZipNotice } from "@/lib/bulk-download";
import { formatBytes } from "@/lib/format";
import {
  EMPTY_SELECTION,
  applySelectionClick,
  parseMediaSort,
  parseMediaView,
  selectAll,
  selectionMode,
  sortMediaAssets,
  tileAspect,
  type MediaSelection,
  type MediaSort,
  type MediaView,
} from "@/lib/media-library";
import { cn } from "@/lib/utils";

export type SharedGalleryFolder = {
  id: string;
  name: string;
  files: number;
  folders: number;
  href: string;
  /** Its own "Download as .zip", when downloads are allowed. */
  zipHref: string | null;
};

/** The share page's formats: the library's, minus the Details table. */
const SHARE_VIEWS: readonly MediaView[] = ["masonry", "grid", "list"];
const DEFAULT_SORT: MediaSort = "taken";
/** From this many files a search field helps more than it clutters. */
const SEARCH_FROM = 24;
/** How long a finger must rest on a tile to start selecting. */
const LONG_PRESS_MS = 450;
const LONG_PRESS_SLOP = 10;

// A visitor's view and sort, remembered in their browser (no account here).
const PREFS_KEY = "vault:shared-gallery";
const PREFS_EVENT = "vault:shared-gallery-prefs";

function readPrefs(): string {
  try {
    return window.localStorage.getItem(PREFS_KEY) ?? "";
  } catch {
    return "";
  }
}

function subscribePrefs(onChange: () => void) {
  window.addEventListener(PREFS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(PREFS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function useSharedGalleryPrefs() {
  const raw = useSyncExternalStore(subscribePrefs, readPrefs, () => "");
  const prefs = useMemo(() => {
    let parsed: { view?: unknown; sort?: unknown } = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }
    const view = parseMediaView(parsed.view);
    return {
      view: SHARE_VIEWS.includes(view) ? view : "masonry",
      sort: parsed.sort === undefined ? DEFAULT_SORT : parseMediaSort(parsed.sort),
    };
  }, [raw]);
  const save = (next: Partial<{ view: MediaView; sort: MediaSort }>) => {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, ...next }));
    } catch {
      // Private mode: the choice just isn't remembered.
    }
    window.dispatchEvent(new Event(PREFS_EVENT));
  };
  return [prefs, save] as const;
}

type Notice = { id: number; message: string; tone: "default" | "error"; durationMs: number };

/**
 * A short status line floating at the bottom of the page (this page has no
 * workspace toast). One at a time; a newer one replaces it.
 */
function useNotice(initial: ZipNotice | null) {
  const [notice, setNotice] = useState<Notice | null>(() =>
    initial ? { id: 0, message: ZIP_NOTICES[initial], tone: "error", durationMs: 12_000 } : null,
  );
  const counter = useRef(0);
  const show = useCallback((message: string, tone: Notice["tone"] = "default", durationMs = 4500) => {
    counter.current += 1;
    setNotice({ id: counter.current, message, tone, durationMs });
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), notice.durationMs);
    return () => window.clearTimeout(timer);
  }, [notice]);
  return { notice, show, dismiss: () => setNotice(null) };
}

/**
 * The public side of a media share link (`/s/<token>`): no workspace, no
 * account, just the shared folder (or file). Subfolders, a phone-gallery
 * mosaic of thumbnails (the library's `JustifiedGrid`), the library's
 * full-screen viewer, and, when the owner allows it, downloads: one file
 * (hover a tile, or the viewer), a selection (tick circles, a long-press on a
 * phone, or Select) downloaded file by file or as one zip, a subfolder, or
 * everything here as a zip. Visitors can filter by type, search a big
 * folder, sort, and switch to a grid or list; view and sort are remembered
 * in their browser.
 */
export function SharedMediaGallery({
  title,
  sharedBy,
  path,
  folders,
  assets,
  allowDownload,
  zipHref,
  zipAction,
  folderId,
  zipNotice = null,
  singleItem = false,
}: {
  title: string;
  sharedBy: string;
  /** Root-first crumbs inside the shared tree; the last is the current folder. */
  path: { name: string; href: string }[];
  folders: SharedGalleryFolder[];
  assets: AssetLibraryItem[];
  allowDownload: boolean;
  /** "Download all" for this folder (a zip), or null. */
  zipHref: string | null;
  /** Where "Download selected as .zip" posts, or null. */
  zipAction: string | null;
  /** The folder shown, posted with a selection zip. */
  folderId: string | null;
  /** Why the last zip didn't start (`?zip=`), shown once. */
  zipNotice?: ZipNotice | null;
  singleItem?: boolean;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [kind, setKind] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");
  const [prefs, savePrefs] = useSharedGalleryPrefs();
  const { notice, show: showNotice, dismiss: dismissNotice } = useNotice(zipNotice);
  const coarsePointer = useMediaQuery("(pointer: coarse)", false);

  // The notice came in the URL: drop it, so a reload doesn't repeat it.
  useEffect(() => {
    if (!zipNotice) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("zip");
    // `null`, not Next's own state, so the router keeps its URL in step.
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [zipNotice]);

  // What's on screen, in screen order; the viewer steps through the same list.
  const needle = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      sortMediaAssets(
        assets.filter(
          (asset) =>
            (kind === "all" || asset.kind === kind) &&
            (!needle || asset.displayName.toLowerCase().includes(needle)),
        ),
        prefs.sort,
      ),
    [assets, kind, needle, prefs.sort],
  );
  const shownIds = useMemo(() => shown.map((asset) => asset.id), [shown]);

  // Selection exists to download, so only where downloads are allowed.
  const canSelect = allowDownload && !singleItem && assets.length > 0;
  const [selection, setSelection] = useState<MediaSelection>(EMPTY_SELECTION);
  // Entered on purpose (Select, a long-press): stays on with nothing ticked.
  const [selectMode, setSelectMode] = useState(false);
  const selectedIds = useMemo(() => new Set(selection.assetIds), [selection]);
  // Only what is on screen counts: a filter hides, and so deselects.
  const selectedAssets = useMemo(() => shown.filter((asset) => selectedIds.has(asset.id)), [shown, selectedIds]);
  const selecting = canSelect && (selectMode || selectedAssets.length > 0);
  const clearSelection = useCallback(() => {
    setSelection(EMPTY_SELECTION);
    setSelectMode(false);
  }, []);
  // On a phone, Back leaves selection mode rather than the page.
  useCloseOnBack(clearSelection, selecting && coarsePointer);

  const bulk = useBulkDownload(({ started, total, cancelled }) => {
    if (cancelled) {
      showNotice(`Stopped after ${fileCountLabel(started)} of ${total.toLocaleString()}.`);
    } else {
      showNotice(
        total === 1
          ? "Your download has started."
          : `${fileCountLabel(started)} sent to your downloads.`,
      );
      clearSelection();
    }
  });

  function toggle(asset: AssetLibraryItem) {
    setSelection((current) => applySelectionClick(current, { kind: "asset", id: asset.id, mode: "toggle", order: shownIds }));
  }

  // Touch: a finger resting on a tile selects it, like a phone gallery; the
  // click that follows the lift is swallowed.
  const press = useRef<{ id: string; x: number; y: number; timer: number } | null>(null);
  const swallowClick = useRef(false);
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  const pressHandlers = canSelect
    ? {
        onPointerDown(event: ReactPointerEvent<HTMLElement>) {
          // A long-press whose lift produced no click must not eat the next tap.
          swallowClick.current = false;
          if (event.pointerType === "mouse") return;
          const item = (event.target as Element).closest<HTMLElement>("[data-asset-id]");
          const id = item?.dataset.assetId;
          if (!id) return;
          cancelPress();
          const timer = window.setTimeout(() => {
            press.current = null;
            swallowClick.current = true;
            navigator.vibrate?.(12);
            setSelectMode(true);
            setSelection((current) =>
              current.assetIds.includes(id)
                ? current
                : { ...current, assetIds: [...current.assetIds, id], anchor: id },
            );
          }, LONG_PRESS_MS);
          press.current = { id, x: event.clientX, y: event.clientY, timer };
        },
        onPointerMove(event: ReactPointerEvent<HTMLElement>) {
          const origin = press.current;
          if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > LONG_PRESS_SLOP) {
            cancelPress();
          }
        },
        onPointerUp: cancelPress,
        onPointerCancel: cancelPress,
        onContextMenu(event: ReactMouseEvent<HTMLElement>) {
          // Android opens the image menu on a long-press: ours selects instead.
          if (swallowClick.current || press.current) event.preventDefault();
        },
      }
    : {};

  function handleItemClick(asset: AssetLibraryItem, index: number, event: ReactMouseEvent) {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    const modified = event.shiftKey || event.metaKey || event.ctrlKey;
    if (canSelect && (selecting || modified)) {
      const mode = modified ? selectionMode(event) : "toggle";
      setSelection((current) => applySelectionClick(current, { kind: "asset", id: asset.id, mode, order: shownIds }));
      return;
    }
    setOpen(index);
  }

  // Esc clears the selection, Ctrl/⌘+A selects everything shown.
  useEffect(() => {
    if (!canSelect || open !== null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [role='dialog'], [role='menu']")) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        setSelection(selectAll(shownIds, []));
      } else if (event.key === "Escape" && selecting) {
        event.preventDefault();
        clearSelection();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canSelect, open, shownIds, selecting, clearSelection]);

  function downloadSelected() {
    const files = selectedAssets;
    if (files.length === 1) {
      downloadAsset(files[0]);
      showNotice("Your download has started.");
      clearSelection();
      return;
    }
    void bulk.start(files);
  }

  /** One zip of the selection: a plain form post, so the browser downloads it. */
  function zipSelected() {
    if (!zipAction || selectedAssets.length === 0) return;
    const form = document.createElement("form");
    form.method = "post";
    form.action = zipAction;
    form.hidden = true;
    const fields: [string, string][] = [
      ...(folderId ? ([["f", folderId]] as [string, string][]) : []),
      ...selectedAssets.map((asset) => ["ids", asset.id] as [string, string]),
    ];
    for (const [name, value] of fields) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
    form.remove();
    showNotice(`Zipping ${fileCountLabel(selectedAssets.length)}. It will appear in your downloads.`);
    clearSelection();
  }

  const totalBytes = assets.reduce((total, asset) => total + asset.sizeBytes, 0);
  const counts = [
    folders.length > 0 ? `${folders.length} ${folders.length === 1 ? "folder" : "folders"}` : null,
    fileCountLabel(assets.length),
    assets.length > 0 ? formatBytes(totalBytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const single = singleItem ? (assets[0] ?? null) : null;
  const filtering = kind !== "all" || needle.length > 0;

  return (
    <div className={cn("@container grid gap-6", selecting && "pb-28")}>
      <header className="grid gap-4 border-b border-border/60 pb-5 sm:pb-6 @3xl:flex @3xl:items-end @3xl:justify-between">
        <div className="min-w-0">
          <Crumbs path={path} singleItem={singleItem} />
          <h1 className="mt-2 break-words text-2xl font-semibold tracking-tight vault-display sm:mt-3 sm:text-4xl">
            {title}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden
                className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-[0.65rem] font-semibold uppercase text-primary"
              >
                {sharedBy.trim().charAt(0) || "?"}
              </span>
              <span className="truncate">Shared by {sharedBy}</span>
            </span>
            {single ? (
              <span>
                · {assetTypeLabel(single)} · {formatBytes(single.sizeBytes)}
              </span>
            ) : (
              <span>· {counts}</span>
            )}
            {!allowDownload ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2 py-0.5 text-xs"
                title="The owner turned off downloads for this link. You can still view everything."
              >
                <Eye className="size-3" aria-hidden /> View only
              </span>
            ) : null}
          </div>
        </div>

        {allowDownload && single ? (
          <button
            type="button"
            onClick={() => {
              downloadAsset(single);
              showNotice("Your download has started.");
            }}
            className={cn(buttonVariants({ size: "lg" }), "w-full shrink-0 @3xl:w-auto")}
          >
            <Download data-icon="inline-start" />
            Download
          </button>
        ) : zipHref && allowDownload && assets.length + folders.length > 0 ? (
          <a
            href={zipHref}
            onClick={() => showNotice("Preparing your zip. It will appear in your downloads.")}
            className={cn(buttonVariants({ size: "lg" }), "w-full shrink-0 @3xl:w-auto")}
            title="Everything here, subfolders included, as one .zip"
          >
            <FileArchive data-icon="inline-start" />
            Download all
          </a>
        ) : null}
      </header>

      {folders.length > 0 ? (
        <section aria-label="Folders" className="grid gap-2 @md:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-4">
          {folders.map((folder) => (
            <FolderCard key={folder.id} folder={folder} onZip={() => showNotice("Preparing your zip. It will appear in your downloads.")} />
          ))}
        </section>
      ) : null}

      {single ? (
        <div className="mx-auto w-full min-w-0 max-w-3xl">
          <SharedCard asset={single} onOpen={() => setOpen(0)} />
        </div>
      ) : assets.length > 0 ? (
        <section aria-label="Files" className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {assets.length >= SEARCH_FROM ? (
              <label className="relative min-w-0 flex-1 basis-44">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <span className="sr-only">Search these files</span>
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && query) {
                      event.preventDefault();
                      setQuery("");
                    }
                  }}
                  placeholder={`Search ${fileCountLabel(assets.length)}…`}
                  className="h-9 pl-9"
                />
              </label>
            ) : (
              <p className="flex-1 text-sm font-medium text-muted-foreground">
                {folders.length > 0 ? fileCountLabel(assets.length) : null}
              </p>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              {canSelect ? (
                <button
                  type="button"
                  onClick={() => (selecting ? clearSelection() : setSelectMode(true))}
                  aria-pressed={selecting}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "h-9 gap-1.5 px-2.5",
                    selecting && "border-primary/50 bg-primary/10",
                  )}
                >
                  {selecting ? <X className="size-4" /> : <CircleCheck className="size-4" />}
                  {selecting ? "Cancel" : "Select"}
                </button>
              ) : null}
              <ViewControls
                kind={kind}
                onKindChange={setKind}
                sort={prefs.sort}
                onSortChange={(sort) => savePrefs({ sort })}
                view={prefs.view}
                onViewChange={(view) => savePrefs({ view })}
                views={SHARE_VIEWS}
              />
            </div>
          </div>

          {canSelect && selecting && selectedAssets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {coarsePointer ? "Tap" : "Click"} files to select them.{" "}
              <button
                type="button"
                onClick={() => setSelection(selectAll(shownIds, []))}
                className="font-medium text-foreground underline underline-offset-4"
              >
                Select all {shown.length.toLocaleString()}
              </button>
            </p>
          ) : null}

          {shown.length === 0 ? (
            <p className="rounded-md border border-dashed border-border/80 px-5 py-10 text-center text-sm text-muted-foreground">
              {needle ? <>No file names match “{query.trim()}”.</> : "Nothing of that type here."}{" "}
              {filtering ? (
                <button
                  type="button"
                  onClick={() => {
                    setKind("all");
                    setQuery("");
                  }}
                  className="underline underline-offset-4"
                >
                  Show everything
                </button>
              ) : null}
            </p>
          ) : (
            <div {...pressHandlers}>
              <FileList
                key={`${kind}|${needle}|${prefs.sort}|${prefs.view}`}
                view={prefs.view}
                assets={shown}
                tile={(asset, index) => ({
                  selected: selectedIds.has(asset.id),
                  selecting,
                  canSelect,
                  allowDownload,
                  onClick: (event) => handleItemClick(asset, index, event),
                  onToggle: () => toggle(asset),
                  onDownload: () => downloadAsset(asset),
                })}
              />
            </div>
          )}
        </section>
      ) : folders.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/80 px-5 py-14 text-center">
          <Folder className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 text-sm text-muted-foreground">This folder is empty.</p>
        </div>
      ) : null}

      {selecting ? (
        <SelectionBar
          count={selectedAssets.length}
          bytes={selectedAssets.reduce((total, asset) => total + asset.sizeBytes, 0)}
          allSelected={selectedAssets.length === shown.length}
          progress={bulk.state.active ? bulk.state : null}
          onDownload={downloadSelected}
          onZip={zipAction ? zipSelected : null}
          onSelectAll={() => setSelection(selectAll(shownIds, []))}
          onClear={clearSelection}
          onStop={bulk.cancel}
        />
      ) : null}

      {notice ? <NoticePill notice={notice} raised={selecting} onDismiss={dismissNotice} /> : null}

      {open !== null ? (
        <MediaViewer
          items={single ? [single] : shown}
          index={open}
          onIndexChange={setOpen}
          onClose={() => setOpen(null)}
          allowOriginals={allowDownload}
          closeOnBack
        />
      ) : null}
    </div>
  );
}

/**
 * Where you are inside the share. Wide: the trail (long ones fold their
 * middle into "…"). Phone: one "‹ Parent" link back up, which is what a thumb
 * wants.
 */
function Crumbs({ path, singleItem }: { path: { name: string; href: string }[]; singleItem: boolean }) {
  if (path.length <= 1) {
    return (
      <p className="text-[0.7rem] font-semibold uppercase tracking-[0.26em] text-muted-foreground">
        Shared {singleItem ? "file" : "folder"}
      </p>
    );
  }
  const parent = path[path.length - 2];
  const trail =
    path.length > 4
      ? [path[0], { name: "…", href: "" }, ...path.slice(-2)]
      : path;
  return (
    <>
      <Link
        href={parent.href}
        className="-ml-1.5 inline-flex max-w-full items-center gap-0.5 rounded-md py-1 pl-0.5 pr-2 text-sm font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground @md:hidden"
      >
        <ChevronLeft className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{parent.name}</span>
      </Link>
      <nav
        aria-label="Folder path"
        className="hidden flex-wrap items-center gap-0.5 text-[0.7rem] font-semibold uppercase tracking-[0.26em] @md:flex"
      >
        {trail.map((crumb, index) => (
          <span key={`${crumb.href}:${index}`} className="flex min-w-0 items-center gap-0.5">
            {index > 0 ? <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground/70" /> : null}
            {index === trail.length - 1 ? (
              <span aria-current="page" className="truncate text-foreground/80">
                {crumb.name}
              </span>
            ) : crumb.href ? (
              <Link href={crumb.href} className="truncate rounded px-1 text-muted-foreground transition hover:text-foreground">
                {crumb.name}
              </Link>
            ) : (
              <span className="px-1 text-muted-foreground" title={path.slice(1, -2).map((hidden) => hidden.name).join(" / ")}>
                …
              </span>
            )}
          </span>
        ))}
      </nav>
    </>
  );
}

function FolderCard({ folder, onZip }: { folder: SharedGalleryFolder; onZip: () => void }) {
  const summary = [
    folder.folders > 0 ? `${folder.folders} ${folder.folders === 1 ? "folder" : "folders"}` : null,
    fileCountLabel(folder.files),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="group flex min-w-0 items-center rounded-lg border border-border/70 bg-card shadow-sm transition hover:border-primary/50 hover:shadow-md focus-within:border-primary/50">
      <Link
        href={folder.href}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
          <Folder className="size-[1.1rem]" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{folder.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{summary}</span>
        </span>
      </Link>
      {folder.zipHref && folder.files + folder.folders > 0 ? (
        <a
          href={folder.zipHref}
          onClick={onZip}
          aria-label={`Download ${folder.name} as .zip`}
          title="Download as .zip"
          className="mr-2 grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <Download className="size-4" />
        </a>
      ) : null}
    </div>
  );
}

type TileProps = {
  selected: boolean;
  selecting: boolean;
  canSelect: boolean;
  allowDownload: boolean;
  onClick: (event: ReactMouseEvent) => void;
  onToggle: () => void;
  onDownload: () => void;
};

/** The files, in the chosen view, built a screenful at a time. */
function FileList({
  view,
  assets,
  tile,
}: {
  view: MediaView;
  assets: AssetLibraryItem[];
  tile: (asset: AssetLibraryItem, index: number) => TileProps;
}) {
  // The parent keys this by filter/sort/view, so the count starts over with the list.
  const [limit, setLimit] = useState(RENDER_STEP);
  const sentinel = useRef<HTMLDivElement>(null);
  const visible = assets.slice(0, limit);
  const more = assets.length > limit;

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !more) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => current + RENDER_STEP);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [more, limit]);

  const body =
    view === "grid" ? (
      <div className="grid min-w-0 grid-cols-3 gap-0.5 sm:gap-1 @lg:grid-cols-4 @2xl:grid-cols-5 @5xl:grid-cols-6">
        {visible.map((asset, index) => (
          <div key={asset.id} className="relative aspect-square min-w-0">
            <SharedTile asset={asset} {...tile(asset, index)} />
          </div>
        ))}
      </div>
    ) : view === "list" ? (
      <div role="list" className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
        {visible.map((asset, index) => (
          <SharedRow key={asset.id} asset={asset} {...tile(asset, index)} />
        ))}
      </div>
    ) : (
      <JustifiedGrid
        entries={visible.map((asset, index) => ({
          key: asset.id,
          aspect: tileAspect({ width: asset.width, height: asset.height, pictured: asset.thumbUrl !== null }),
          node: <SharedTile asset={asset} {...tile(asset, index)} />,
        }))}
      />
    );

  return (
    <>
      {body}
      {more ? (
        <div ref={sentinel} className="py-6 text-center text-xs text-muted-foreground">
          Showing {visible.length.toLocaleString()} of {assets.length.toLocaleString()}…
        </div>
      ) : null}
    </>
  );
}

function SelectCircle({
  name,
  selected,
  selecting,
  onToggle,
  className,
}: {
  name: string;
  selected: boolean;
  selecting: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={selected ? `Deselect ${name}` : `Select ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        // A bigger hit area than the circle itself, for thumbs.
        "grid size-8 place-items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
        selected || selecting
          ? "opacity-100"
          : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:pointer-events-none",
        className,
      )}
    >
      <span
        className={cn(
          "grid size-6 place-items-center rounded-full border shadow-sm backdrop-blur transition",
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-white/85 bg-black/25 text-transparent hover:bg-black/40",
        )}
      >
        <Check className="size-3.5" />
      </span>
    </button>
  );
}

/** A mosaic or grid tile: the picture edge to edge, its name on hover. */
function SharedTile({
  asset,
  selected,
  selecting,
  canSelect,
  allowDownload,
  onClick,
  onToggle,
  onDownload,
}: TileProps & { asset: AssetLibraryItem }) {
  const pictured = asset.thumbUrl !== null;
  return (
    <div
      data-asset-id={asset.id}
      className="group relative size-full select-none [-webkit-touch-callout:none]"
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={asset.displayName}
        aria-pressed={selecting ? selected : undefined}
        className="relative block size-full overflow-hidden rounded-[3px] bg-muted text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_img]:pointer-events-none"
      >
        <RenditionImage
          src={asset.thumbUrl}
          alt={asset.altText ?? asset.displayName}
          className={cn("size-full object-cover transition-transform duration-200", selected && "scale-[0.94] rounded-[3px]")}
          fallback={
            <span className="flex size-full flex-col items-center justify-center gap-2 px-2 text-muted-foreground">
              <KindIcon kind={asset.kind} />
              <span className="text-xs">{assetTypeLabel(asset)}</span>
            </span>
          }
        />
        {asset.kind === "video" ? (
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-[0.7rem] font-medium text-white tabular-nums transition-opacity group-hover:opacity-0">
            <Play className="size-3 fill-current" aria-hidden />
            {asset.durationMs ? formatDuration(asset.durationMs) : "Video"}
          </span>
        ) : null}
        <span
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-2.5 pb-1.5 pt-8 text-white transition-opacity",
            pictured ? "opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100" : "opacity-100",
          )}
        >
          <span className="block truncate text-xs font-medium sm:text-sm">{asset.displayName}</span>
        </span>
        {selected ? (
          <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[3px] ring-[3px] ring-inset ring-primary" />
        ) : null}
      </button>
      {canSelect ? (
        <SelectCircle
          name={asset.displayName}
          selected={selected}
          selecting={selecting}
          onToggle={onToggle}
          className="absolute left-0.5 top-0.5"
        />
      ) : null}
      {allowDownload && !selecting ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDownload();
          }}
          aria-label={`Download ${asset.displayName}`}
          title="Download"
          className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-full bg-black/45 text-white opacity-0 shadow-sm backdrop-blur transition hover:bg-black/70 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 group-hover:opacity-100 [@media(hover:none)]:hidden"
        >
          <Download className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

/** A list row: thumbnail, name, what it is, and its own download. */
function SharedRow({
  asset,
  selected,
  selecting,
  canSelect,
  allowDownload,
  onClick,
  onToggle,
  onDownload,
}: TileProps & { asset: AssetLibraryItem }) {
  return (
    <div role="listitem" data-asset-id={asset.id} className="group relative flex min-w-0 items-center select-none [-webkit-touch-callout:none]">
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selecting ? selected : undefined}
        className={cn(
          "flex min-h-12 w-full min-w-0 items-center gap-3 rounded-md border px-2 py-1.5 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
          selected ? "border-primary/60 bg-primary/10" : "border-transparent hover:border-border/70 hover:bg-muted/50",
          allowDownload && "pr-12",
        )}
      >
        <span className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded bg-muted text-muted-foreground [&_img]:pointer-events-none">
          <RenditionImage src={asset.thumbUrl} alt="" className="size-full object-cover" fallback={<KindIcon kind={asset.kind} small />} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{asset.displayName}</span>
          {/* Phones get the facts under the name, where there's room. */}
          <span className="block truncate text-xs text-muted-foreground @xl:hidden">
            {assetTypeLabel(asset)} · {formatBytes(asset.sizeBytes)}
            {asset.kind === "video" && asset.durationMs ? ` · ${formatDuration(asset.durationMs)}` : ""}
          </span>
        </span>
        <span className="hidden w-28 shrink-0 truncate text-xs text-muted-foreground @xl:block">{assetTypeLabel(asset)}</span>
        <span className="hidden w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground @xl:block">
          {asset.kind === "video" && asset.durationMs ? formatDuration(asset.durationMs) : ""}
        </span>
        <span className="hidden w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground @xl:block">
          {formatBytes(asset.sizeBytes)}
        </span>
      </button>
      {canSelect ? (
        <SelectCircle
          name={asset.displayName}
          selected={selected}
          selecting={selecting}
          onToggle={onToggle}
          className="absolute left-2.5 top-1/2 -translate-y-1/2"
        />
      ) : null}
      {allowDownload && !selecting ? (
        <button
          type="button"
          onClick={onDownload}
          aria-label={`Download ${asset.displayName}`}
          title="Download"
          className="absolute right-1.5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <Download className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

/** The single shared file, at display size with its name under it. */
function SharedCard({ asset, onOpen }: { asset: AssetLibraryItem; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group mb-4 block w-full overflow-hidden rounded-lg border border-border/70 bg-card text-left shadow-sm transition hover:border-primary/50 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <span className="relative block bg-muted">
        <RenditionImage
          src={asset.displayUrl}
          alt={asset.altText ?? asset.displayName}
          width={asset.width}
          height={asset.height}
          className="h-auto max-h-[75vh] w-full object-contain"
          fallback={
            <span className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 text-muted-foreground">
              <KindIcon kind={asset.kind} />
              <span className="text-xs">{assetTypeLabel(asset)}</span>
            </span>
          }
        />
        {asset.kind === "video" ? (
          <span className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="grid size-16 place-items-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur transition group-hover:scale-105">
              <Play className="ml-1 size-7 fill-current" aria-hidden />
            </span>
          </span>
        ) : null}
      </span>
      <span className="flex items-center gap-3 px-3 py-2.5">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{asset.displayName}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {assetTypeLabel(asset)} · {formatBytes(asset.sizeBytes)}
            {asset.kind === "video" && asset.durationMs ? ` · ${formatDuration(asset.durationMs)}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground transition group-hover:text-foreground">
          {asset.kind === "video" ? "Play" : asset.kind === "image" ? "View full screen" : "Open"}
        </span>
      </span>
    </button>
  );
}

/**
 * The bar while selecting: the count and size, Select all, Download, and a
 * zip of the selection under More. Thumb-sized and full width on a phone, a
 * pill on wider screens. While files go out one by one it shows how far it
 * is, and Stop.
 */
function SelectionBar({
  count,
  bytes,
  allSelected,
  progress,
  onDownload,
  onZip,
  onSelectAll,
  onClear,
  onStop,
}: {
  count: number;
  bytes: number;
  allSelected: boolean;
  progress: { done: number; total: number } | null;
  onDownload: () => void;
  onZip: (() => void) | null;
  onSelectAll: () => void;
  onClear: () => void;
  onStop: () => void;
}) {
  const shell =
    "fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 mx-auto flex items-center gap-1 rounded-2xl border border-border/80 bg-popover/95 p-1.5 text-sm text-popover-foreground shadow-xl shadow-black/20 backdrop-blur sm:inset-x-auto sm:left-1/2 sm:w-max sm:max-w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:rounded-full sm:py-1 sm:pl-4 sm:pr-1";

  if (progress) {
    const share = progress.total > 0 ? progress.done / progress.total : 0;
    return (
      <div role="status" aria-live="polite" className={cn(shell, "overflow-hidden")}>
        <Loader2 className="ml-2 size-4 shrink-0 animate-spin text-primary sm:ml-0" aria-hidden />
        <span className="min-w-0 flex-1 px-2 sm:flex-none">
          <span className="block truncate font-medium tabular-nums">
            Downloading {progress.done.toLocaleString()} of {progress.total.toLocaleString()}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            If your browser asks, allow multiple downloads.
          </span>
        </span>
        <button type="button" onClick={onStop} className={barButtonClass}>
          <X className="size-5 sm:size-4" />
          <span>Stop</span>
        </button>
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-muted">
          <span className="block h-full bg-primary transition-[width] duration-300" style={{ width: `${share * 100}%` }} />
        </span>
      </div>
    );
  }

  return (
    <div role="toolbar" aria-label="Selection" className={shell}>
      <button
        type="button"
        onClick={onClear}
        aria-label="Clear selection (Esc)"
        title="Clear selection (Esc)"
        className="order-first grid size-12 shrink-0 place-items-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 sm:order-last sm:size-8 sm:rounded-full"
      >
        <X className="size-5 sm:size-4" />
      </button>
      <span className="min-w-0 flex-1 px-1 sm:mr-2 sm:flex-none sm:px-0" aria-live="polite">
        <span className="block truncate text-base font-semibold tabular-nums sm:text-sm sm:font-medium">
          {count > 0 ? `${count.toLocaleString()} selected` : "Nothing selected"}
        </span>
        {count > 0 ? (
          <span className="block truncate text-xs tabular-nums text-muted-foreground sm:hidden">{formatBytes(bytes)}</span>
        ) : null}
      </span>
      {count > 0 ? (
        <span className="mr-1 hidden text-xs tabular-nums text-muted-foreground sm:inline">{formatBytes(bytes)}</span>
      ) : null}
      {!allSelected ? (
        <button type="button" onClick={onSelectAll} className={barButtonClass} title="Select all (Ctrl A)">
          <CheckSquare className="size-5 sm:size-4" />
          <span>All</span>
        </button>
      ) : null}
      {count > 0 ? (
        <>
          <button
            type="button"
            onClick={onDownload}
            title={count === 1 ? "Download" : `Download ${count.toLocaleString()} files, one by one`}
            className={cn(barButtonClass, "text-primary")}
          >
            <Download className="size-5 sm:size-4" />
            <span>Download</span>
          </button>
          {onZip && count > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More download options" title="More" className={barButtonClass}>
                <MoreHorizontal className="size-5 sm:size-4" />
                <span className="sm:sr-only">More</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top" className="min-w-60">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={onDownload}>
                    <Download /> Download {count.toLocaleString()} files
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onZip}>
                    <FileArchive /> Download as one .zip
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={onClear}>
                    <X /> Clear selection
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

const barButtonClass =
  "flex h-12 min-w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[0.7rem] font-medium text-foreground transition hover:bg-muted active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[popup-open]:bg-muted sm:h-8 sm:min-w-0 sm:flex-row sm:gap-1.5 sm:rounded-full sm:px-3 sm:text-sm";

function NoticePill({ notice, raised, onDismiss }: { notice: Notice; raised: boolean; onDismiss: () => void }) {
  return (
    <div
      key={notice.id}
      role={notice.tone === "error" ? "alert" : "status"}
      className={cn(
        "fixed left-1/2 z-50 flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-start gap-2 rounded-xl border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2",
        raised ? "bottom-[calc(5.5rem+env(safe-area-inset-bottom))]" : "bottom-[calc(1rem+env(safe-area-inset-bottom))]",
        notice.tone === "error" ? "border-destructive/50" : "border-border/80",
      )}
    >
      <span className={cn("min-w-0 flex-1 py-0.5", notice.tone === "error" && "text-destructive")}>{notice.message}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground transition hover:bg-muted hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function KindIcon({ kind, small = false }: { kind: AssetLibraryItem["kind"]; small?: boolean }) {
  const Icon = kind === "video" ? Film : kind === "pdf" ? FileText : kind === "image" ? ImageIcon : FileIcon;
  return <Icon className={small ? "size-4" : "size-8"} />;
}
