"use client";

import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  Check,
  ChevronRight,
  ChevronsUpDown,
  Folder,
  FolderOpen,
  Folders,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { buildFolderPaths } from "@/lib/folder-paths";
import {
  folderAncestorIds,
  folderTreeRows,
  searchFolders,
  type FolderPickerNode,
  type FolderSearchRow,
  type FolderTreeRow,
} from "@/lib/folder-picker";
import { fuzzyMatch } from "@/lib/fuzzy-match";
import { cn } from "@/lib/utils";

export type { FolderPickerNode };

/** A set of folders shown together: the user's own, "Shared with me", … */
export type FolderPickerGroup = {
  id: string;
  /** Caption above the group's tree; omit for none. */
  label?: string;
  folders: readonly FolderPickerNode[];
};

/** The row for "no folder": "No folder", "All folders", "All files". */
export type FolderPickerRootOption = { label: string; icon?: LucideIcon };

export type FolderPickerPanelProps = {
  groups: readonly FolderPickerGroup[];
  /** The chosen folder; null is the root option. */
  value: string | null;
  onChange: (folderId: string | null) => void;
  /** Omit for no root row. */
  rootOption?: FolderPickerRootOption;
  /** Shown dimmed and not choosable. */
  disabledIds?: ReadonlySet<string>;
  autoFocus?: boolean;
  className?: string;
  /** The search box, for a host that focuses it (the popover). */
  inputRef?: RefObject<HTMLInputElement | null>;
};

type PickerRow =
  | { kind: "root"; key: string; indices: number[] }
  | { kind: "tree"; key: string; groupId: string; row: FolderTreeRow }
  | { kind: "match"; key: string; row: FolderSearchRow; groupLabel?: string };

type PickerSection = { id: string; label?: string; rows: PickerRow[] };

const ROOT_KEY = "root";
const keyOf = (groupId: string, folderId: string) => `${groupId}/${folderId}`;
/** Deeper levels stop indenting, so a deep tree still fits a phone. */
const MAX_INDENT = 8;

/**
 * The inline folder picker: a search box over the folder tree. With an empty
 * query it browses the tree of each group; typing switches to one ranked,
 * fuzzy-matched list across groups ("food/mar" finds Food/Marinades). Arrow
 * keys, Enter and Escape work from the search box (a combobox driving the list
 * through `aria-activedescendant`). Used bare in dialogs and inside
 * {@link FolderPicker}'s popover.
 */
export function FolderPickerPanel({
  groups,
  value,
  onChange,
  rootOption,
  disabledIds,
  autoFocus,
  className,
  inputRef: externalInputRef,
}: FolderPickerPanelProps) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const ownInputRef = useRef<HTMLInputElement>(null);
  const inputRef = externalInputRef ?? ownInputRef;
  const scrollRef = useRef<HTMLDivElement>(null);
  const pointerTypeRef = useRef<string>("mouse");
  // Set when the active row moved by keyboard (or on open), so it scrolls into view.
  const revealRef = useRef(true);

  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;

  const selectedKey = useMemo(() => {
    if (value === null) return rootOption ? ROOT_KEY : null;
    const group = groups.find((candidate) => candidate.folders.some((folder) => folder.id === value));
    return group ? keyOf(group.id, value) : null;
  }, [groups, rootOption, value]);

  // Start with the chosen folder revealed. With no root row, a lone top folder
  // stands in for it, so it starts open.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
    const group = groups.find((candidate) => candidate.folders.some((folder) => folder.id === value));
    const open = new Set(group ? folderAncestorIds(group.folders, value) : []);
    const tops = rootOption ? [] : groups.flatMap(({ folders }) => folders.filter((folder) => !folder.parentId));
    if (tops.length === 1) open.add(tops[0]!.id);
    return open;
  });
  const [activeKey, setActiveKey] = useState<string | null>(selectedKey);

  const sections = useMemo<PickerSection[]>(() => {
    if (!searching) {
      const browse: PickerSection[] = [];
      if (rootOption) browse.push({ id: ROOT_KEY, rows: [{ kind: "root", key: ROOT_KEY, indices: [] }] });
      for (const group of groups) {
        const rows = folderTreeRows(group.folders, expanded).map<PickerRow>((row) => ({
          kind: "tree",
          key: keyOf(group.id, row.folder.id),
          groupId: group.id,
          row,
        }));
        if (rows.length > 0) browse.push({ id: group.id, label: group.label, rows });
      }
      return browse;
    }
    const labels = new Map(groups.map((group) => [group.id, group.label]));
    const rootMatch = rootOption ? fuzzyMatch(query, rootOption.label) : null;
    const rows: PickerRow[] = [
      ...(rootMatch ? [{ kind: "root" as const, key: ROOT_KEY, indices: rootMatch.indices }] : []),
      ...searchFolders(groups, query).map<PickerRow>((row) => ({
        kind: "match",
        key: keyOf(row.groupId, row.folder.id),
        row,
        groupLabel: labels.get(row.groupId),
      })),
    ];
    return [{ id: "results", rows }];
  }, [expanded, groups, query, rootOption, searching]);

  const rows = useMemo(() => sections.flatMap((section) => section.rows), [sections]);
  const activeIndex = Math.max(
    0,
    rows.findIndex((row) => row.key === activeKey),
  );
  const active = rows[activeIndex];
  const rowId = (index: number) => `${baseId}-row-${index}`;
  const hasFolders = groups.some((group) => group.folders.length > 0);

  useEffect(() => {
    if (!revealRef.current) return;
    revealRef.current = false;
    document.getElementById(`${baseId}-row-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, baseId, sections]);

  function updateQuery(next: string) {
    setQuery(next);
    // A new search starts on its best match; clearing it returns to the choice.
    setActiveKey(next.trim() ? null : selectedKey);
    revealRef.current = !next.trim();
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }

  function moveActive(key: string) {
    revealRef.current = true;
    setActiveKey(key);
  }

  function setFolderExpanded(folderId: string, open: boolean) {
    setExpanded((current) => {
      if (current.has(folderId) === open) return current;
      const next = new Set(current);
      if (open) next.add(folderId);
      else next.delete(folderId);
      return next;
    });
  }

  function choose(row: PickerRow) {
    if (row.kind === "root") {
      onChange(null);
      return;
    }
    const folderId = row.row.folder.id;
    if (!disabledIds?.has(folderId)) onChange(folderId);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        if (rows.length === 0) return;
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = Math.min(rows.length - 1, Math.max(0, activeIndex + step));
        moveActive(rows[next]!.key);
        return;
      }
      case "ArrowRight":
      case "ArrowLeft": {
        if (searching || active?.kind !== "tree") return;
        event.preventDefault();
        const { row, groupId } = active;
        if (event.key === "ArrowRight") {
          if (!row.hasChildren) return;
          // Open it; on an open folder, step onto its first child.
          if (!row.expanded) setFolderExpanded(row.folder.id, true);
          else if (rows[activeIndex + 1]) moveActive(rows[activeIndex + 1]!.key);
        } else if (row.expanded) {
          setFolderExpanded(row.folder.id, false);
        } else if (row.parentId) {
          moveActive(keyOf(groupId, row.parentId));
        }
        return;
      }
      case "Enter": {
        // Never submit a surrounding form.
        event.preventDefault();
        if (active) choose(active);
        return;
      }
      case "Escape": {
        // Clear a search first; with none, let the popover or dialog close.
        if (!query) return;
        event.preventDefault();
        event.stopPropagation();
        updateQuery("");
        return;
      }
    }
  }

  // Rows never take focus: the search box keeps it (mouse), while a tap lets it
  // go so a phone's keyboard closes.
  const rowPointerProps = (row: PickerRow) => ({
    onPointerDown: (event: { pointerType: string }) => {
      pointerTypeRef.current = event.pointerType;
    },
    onMouseDown: (event: { preventDefault: () => void }) => {
      if (pointerTypeRef.current === "mouse") event.preventDefault();
    },
    onMouseMove: () => {
      if (row.key !== active?.key) setActiveKey(row.key);
    },
  });

  const indexOf = new Map(rows.map((row, position) => [row.key, position]));
  const renderRow = (row: PickerRow) => {
    const index = indexOf.get(row.key) ?? -1;
    const isActive = index === activeIndex;
    const isSelected = row.key === selectedKey;
    const common = {
      id: rowId(index),
      "data-active": isActive || undefined,
      ...rowPointerProps(row),
    };
    const rowClass = (disabled: boolean) =>
      cn(
        "flex min-h-9 w-full cursor-default items-center gap-1.5 rounded-md pr-2 text-sm select-none sm:min-h-8",
        isSelected && "bg-primary/10 font-medium text-foreground",
        isActive && "bg-accent text-accent-foreground",
        disabled && "cursor-not-allowed opacity-45",
      );
    const check = isSelected ? <Check aria-hidden className="ml-auto size-4 shrink-0" /> : null;

    if (row.kind === "root") {
      const Icon = rootOption?.icon ?? Folders;
      return (
        <div
          key={row.key}
          {...common}
          aria-selected={isSelected}
          role={searching ? "option" : "treeitem"}
          aria-level={searching ? undefined : 1}
          onClick={() => choose(row)}
          className={cn(rowClass(false), searching ? "pl-2" : "pl-1")}
        >
          {searching ? null : <span aria-hidden className="size-7 shrink-0 sm:size-6" />}
          <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">
            <Highlighted text={rootOption?.label ?? ""} indices={row.indices} />
          </span>
          {check}
        </div>
      );
    }

    const folder = row.row.folder;
    const disabled = disabledIds?.has(folder.id) ?? false;
    const FolderIcon = isSelected ? FolderOpen : Folder;
    const icon = (
      <FolderIcon aria-hidden className={cn("size-4 shrink-0", isSelected ? "text-primary" : "text-muted-foreground")} />
    );

    if (row.kind === "match") {
      const { path, parentPath, nameIndices, parentPathIndices } = row.row;
      return (
        <div
          key={row.key}
          {...common}
          aria-selected={isSelected}
          role="option"
          aria-disabled={disabled || undefined}
          title={row.groupLabel ? `${path} (${row.groupLabel})` : path}
          onClick={() => choose(row)}
          className={cn(rowClass(disabled), "pl-2")}
        >
          {icon}
          <span className="min-w-0 max-w-[75%] shrink-0 truncate">
            <Highlighted text={folder.name} indices={nameIndices} />
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {parentPath ? <Highlighted text={parentPath} indices={parentPathIndices} /> : null}
          </span>
          {check}
        </div>
      );
    }

    const { depth, hasChildren, expanded: open } = row.row;
    return (
      <div
        key={row.key}
        {...common}
        aria-selected={isSelected}
        role="treeitem"
        aria-level={depth + 1}
        aria-expanded={hasChildren ? open : undefined}
        aria-disabled={disabled || undefined}
        onClick={() => choose(row)}
        onDoubleClick={() => hasChildren && setFolderExpanded(folder.id, !open)}
        className={cn(rowClass(disabled), "pl-1")}
      >
        {Array.from({ length: Math.min(depth, MAX_INDENT) }, (_, level) => (
          <span key={level} aria-hidden className="w-4 shrink-0" />
        ))}
        {hasChildren ? (
          // Mouse and touch only; the keyboard opens folders with ←/→.
          <span
            aria-hidden
            onClick={(event) => {
              event.stopPropagation();
              setFolderExpanded(folder.id, !open);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-foreground/5 hover:text-foreground sm:size-6"
          >
            <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          </span>
        ) : (
          <span aria-hidden className="size-7 shrink-0 sm:size-6" />
        )}
        {icon}
        <span className="min-w-0 truncate">{folder.name}</span>
        {check}
      </div>
    );
  };

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <div className="flex items-center gap-2 border-b border-border/70 px-2.5">
        <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={query}
          onChange={(event) => updateQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search folders…"
          aria-label="Search folders"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-haspopup={searching ? "listbox" : "tree"}
          aria-autocomplete="list"
          aria-activedescendant={active ? rowId(activeIndex) : undefined}
          autoComplete="off"
          spellCheck={false}
          className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              updateQuery("");
              inputRef.current?.focus();
            }}
            className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground transition hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
      <div ref={scrollRef} className="max-h-72 overflow-x-hidden overflow-y-auto overscroll-contain p-1">
        <div id={listId} role={searching ? "listbox" : "tree"} aria-label="Folders">
          {sections.map((section) =>
            section.label ? (
              <div key={section.id} role="group" aria-label={section.label} className="mt-1 first:mt-0">
                <p
                  aria-hidden
                  className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
                >
                  {section.label}
                </p>
                {section.rows.map(renderRow)}
              </div>
            ) : (
              <Fragment key={section.id}>{section.rows.map(renderRow)}</Fragment>
            ),
          )}
        </div>
        {searching && rows.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">No folders match</p>
        ) : null}
        {!searching && !hasFolders ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">No folders yet.</p>
        ) : null}
      </div>
    </div>
  );
}

/** `text` with the characters at `indices` emphasised (weight, not colour alone). */
function Highlighted({ text, indices }: { text: string; indices: readonly number[] }) {
  if (indices.length === 0) return <>{text}</>;
  const marks = new Set(indices);
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const hit = marks.has(i);
    const last = parts[parts.length - 1];
    if (last && last.hit === hit) last.text += text.charAt(i);
    else parts.push({ text: text.charAt(i), hit });
  }
  return (
    <>
      {parts.map((part, i) =>
        part.hit ? (
          <mark key={i} className="bg-transparent font-semibold text-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

export type FolderPickerProps = Omit<FolderPickerPanelProps, "autoFocus" | "className" | "inputRef"> & {
  /** The trigger's accessible name, e.g. "Folder". */
  ariaLabel: string;
  /** For the trigger. */
  className?: string;
  /** `sm` is 2rem tall (toolbars); the default 2.25rem (forms). */
  size?: "default" | "sm";
  disabled?: boolean;
};

/**
 * A button showing the chosen folder that opens {@link FolderPickerPanel} in a
 * popover; choosing a row closes it. Works inside a Dialog (it layers above).
 */
export function FolderPicker({ ariaLabel, className, size = "default", disabled, ...panel }: FolderPickerProps) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const valueId = useId();
  const { groups, value, rootOption, onChange } = panel;

  const chosen = useMemo(() => {
    if (value === null) return null;
    for (const group of groups) {
      const folder = group.folders.find((candidate) => candidate.id === value);
      if (folder) return { folder, path: buildFolderPaths([...group.folders]).get(folder.id) ?? folder.name };
    }
    return null;
  }, [groups, value]);

  const Icon = chosen ? Folder : (rootOption?.icon ?? Folders);
  const label = chosen?.folder.name ?? rootOption?.label ?? "Choose a folder";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={valueId}
        title={chosen?.path}
        className={cn(
          "flex w-full min-w-0 items-center gap-2 rounded-md border bg-background px-2 text-left text-sm transition outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50 data-popup-open:border-ring",
          size === "sm" ? "h-8 border-border/70" : "h-9 border-input",
          className,
        )}
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span id={valueId} className={cn("min-w-0 flex-1 truncate", !chosen && !rootOption && "text-muted-foreground")}>
          {label}
        </span>
        <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        aria-label={ariaLabel}
        // On a phone, leave the search box alone so the keyboard does not cover the list.
        initialFocus={(type) => (type === "touch" ? false : inputRef.current)}
        className="w-[min(20rem,calc(100vw-2rem))]"
      >
        <FolderPickerPanel
          {...panel}
          inputRef={inputRef}
          onChange={(folderId) => {
            onChange(folderId);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
