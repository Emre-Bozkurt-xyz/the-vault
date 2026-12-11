"use client";

import { openNewDocumentDialog } from "@/lib/new-document-events";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Archive,
  Blocks,
  BookOpen,
  FilePlus,
  FileText,
  Globe2,
  History,
  Home,
  ImageIcon,
  LayoutGrid,
  Link2,
  LogOut,
  Paintbrush,
  Palette,
  Plus,
  Save,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Slash,
  UserRound,
  Users,
  X,
  type LucideIcon,
  ListChecks,
  ListPlus,
  Puzzle,
} from "lucide-react";

import { rankCommands } from "@/components/workspace/command-ranking";
import {
  orderByGroup,
  pointerMoved,
  type PointerPosition,
} from "@/components/workspace/palette-list";
import { clientExtensions } from "@/extensions/registry.client";
import { getPaletteCommands } from "@/lib/extension-host/manifests";
import { useVaultTheme } from "@/components/theme-provider";
import { openWorkspaceSettings } from "@/components/settings/SettingsModalController";
import { useGlobalShortcuts } from "@/components/shortcuts/KeybindingsProvider";
import {
  useActiveDocumentCommand,
  useRecentWorkspacePages,
  useWorkspaceIsAdmin,
  useWorkspaceTasksEnabled,
} from "@/components/workspace/WorkspaceChrome";
import type {
  WorkspacePageDescriptor,
  WorkspacePageType,
} from "@/components/workspace/workspace-types";
import {
  dispatchWorkspaceCloseActiveTab,
  dispatchWorkspaceTabCommand,
  dispatchWorkspaceDocumentRemoved,
} from "@/components/workspace/workspace-events";
import {
  dispatchDocumentCommand,
  requestOpenRightPanel,
} from "@/lib/document-command-events";
import { signOutAction } from "@/server/auth-actions";
import { clearOfflinePages } from "@/lib/pwa/offline-pages";
import {
  archiveDocumentAction,
  createManualDocumentVersionAction,
  publishDocumentAction,
  unpublishDocumentAction,
} from "@/server/documents";
import { captureTaskFromClient } from "@/lib/tasks/capture-client";
import { openQuickAddTask } from "@/components/tasks/QuickAddTaskDialog";
import { cn } from "@/lib/utils";
import { publishLocalLiveEvent } from "@/lib/live/bus";

type CommandSearchResult = {
  id: string;
  kind: "document" | "public" | "asset" | "guide";
  title: string;
  href: string;
  detail: string;
};

type WorkspaceCommand = {
  id: string;
  /** The canonical `/token` (without the slash) shown and matched in the list. */
  slug: string;
  label: string;
  group: string;
  /** Extra terms (besides slug/label/group) used for `/...` filtering. */
  keywords: string;
  icon: LucideIcon;
  run: () => void | Promise<void>;
  /** Instead of running, put this text in the bar and keep the palette open. */
  fillQuery?: string;
};

const pageTypeIcon: Record<WorkspacePageType, LucideIcon> = {
  new: Home,
  document: FileText,
  public: Globe2,
  guide: BookOpen,
  gallery: LayoutGrid,
  assets: ImageIcon,
  tasks: ListChecks,
  snippets: Paintbrush,
  settings: Settings,
  admin: ShieldCheck,
};

/** A `documentId`-only FormData for the document server actions. */
function documentForm(documentId: string): FormData {
  const form = new FormData();
  form.set("documentId", documentId);
  return form;
}

export const openCommandPaletteEventName = "vault:open-command-palette";

/** Opens the command palette from non-keyboard entry points (mobile chrome). */
export function openWorkspaceCommandPalette() {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new Event(openCommandPaletteEventName));
}

export function WorkspaceCommandPalette() {
  const router = useRouter();
  const { setTheme } = useVaultTheme();
  const activeDocument = useActiveDocumentCommand();
  const isAdmin = useWorkspaceIsAdmin();
  const tasksEnabled = useWorkspaceTasksEnabled();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CommandSearchResult[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  // Only keyboard-driven selection changes scroll the list; mouse hover also
  // moves the selection, and scrolling on hover would yank the list around.
  const keyboardNavRef = useRef(false);
  const pointerRef = useRef<PointerPosition | null>(null);
  const trimmedQuery = query.trim();

  // `/` flips the bar from search into command mode; the text after the slash
  // filters the command list (space-separated terms, all must match).
  const isCommandMode = query.trimStart().startsWith("/");
  const commandTerm = isCommandMode
    ? query.trimStart().slice(1).trim().toLowerCase()
    : "";

  const commands = useMemo<WorkspaceCommand[]>(() => {
    const navigate = (href: string) => () => {
      router.push(href);
    };

    const list: WorkspaceCommand[] = [
      {
        id: "new-document",
        slug: "new",
        label: "New document",
        group: "Create",
        keywords: "create note doc",
        icon: FilePlus,
        run: () => {
          openNewDocumentDialog();
        },
      },
      {
        id: "go-home",
        slug: "home",
        label: "Go to workspace",
        group: "Go to",
        keywords: "workspace",
        icon: Home,
        run: navigate("/workspace"),
      },
      {
        id: "close-tab",
        slug: "close",
        label: "Close tab",
        group: "Go to",
        keywords: "tab close shut",
        icon: X,
        run: () => dispatchWorkspaceCloseActiveTab(),
      },
      {
        id: "new-tab",
        slug: "newtab",
        label: "New tab",
        group: "Go to",
        keywords: "tab open blank",
        icon: Plus,
        run: () => dispatchWorkspaceTabCommand("new"),
      },
      {
        id: "reopen-closed-tab",
        slug: "reopen",
        label: "Reopen closed tab",
        group: "Go to",
        keywords: "tab restore undo closed",
        icon: History,
        run: () => dispatchWorkspaceTabCommand("reopen"),
      },
      ...(tasksEnabled
        ? [
            {
              id: "go-tasks",
              slug: "tasks",
              label: "Open tasks",
              group: "Go to",
              keywords: "agenda todo week month backlog schedule",
              icon: ListChecks,
              run: navigate("/tasks"),
            },
            {
              id: "quick-add-task",
              slug: "add-task",
              label: "Add task…",
              group: "Tasks",
              keywords: "todo capture new inbox quick",
              icon: ListPlus,
              run: () => openQuickAddTask(),
            },
          ]
        : []),
      {
        id: "go-gallery",
        slug: "gallery",
        label: "Open gallery",
        group: "Go to",
        keywords: "public explore",
        icon: LayoutGrid,
        run: navigate("/gallery"),
      },
      {
        id: "go-assets",
        slug: "assets",
        label: "Open assets",
        group: "Go to",
        keywords: "images library files",
        icon: ImageIcon,
        run: navigate("/assets"),
      },
      {
        id: "go-snippets",
        slug: "snippets",
        label: "Manage snippets",
        group: "Appearance",
        keywords: "css styling style theme custom",
        icon: Paintbrush,
        run: navigate("/snippets"),
      },
      {
        id: "go-guides",
        slug: "guides",
        label: "Open guides",
        group: "Go to",
        keywords: "docs help official",
        icon: BookOpen,
        run: navigate("/docs"),
      },
      {
        id: "go-friends",
        slug: "friends",
        label: "Open friends",
        group: "Go to",
        keywords: "requests people social contacts",
        icon: Users,
        run: navigate("/dashboard/friends"),
      },
      {
        id: "open-settings",
        slug: "settings",
        label: "Open settings",
        group: "Settings",
        keywords: "preferences config",
        icon: Settings,
        run: () => openWorkspaceSettings(),
      },
      {
        id: "open-extensions",
        slug: "extensions",
        label: "Open extensions",
        group: "Settings",
        keywords: "plugins add-ons calendar stickers calc dictionary",
        icon: Blocks,
        run: () => openWorkspaceSettings("extensions"),
      },
      {
        id: "open-account",
        slug: "account",
        label: "Open account settings",
        group: "Settings",
        keywords: "profile login email",
        icon: UserRound,
        run: () => openWorkspaceSettings("account"),
      },
    ];

    if (isAdmin) {
      list.push({
        id: "go-admin",
        slug: "admin",
        label: "Open admin",
        group: "Go to",
        keywords: "moderation users manage dashboard tags",
        icon: ShieldCheck,
        run: navigate("/dashboard/admin"),
      });
    }

    const themes: { id: Parameters<typeof setTheme>[0]; label: string }[] = [
      { id: "dark", label: "Dark" },
      { id: "light", label: "Light" },
      { id: "midnight", label: "Midnight" },
      { id: "graphite", label: "Graphite" },
      { id: "paper", label: "Paper" },
      { id: "system", label: "System" },
    ];

    for (const theme of themes) {
      list.push({
        id: `theme-${theme.id}`,
        slug: `theme ${theme.id}`,
        label: `Theme: ${theme.label}`,
        group: "Appearance",
        keywords: "appearance",
        icon: Palette,
        run: () => setTheme(theme.id),
      });
    }

    if (activeDocument) {
      const doc = activeDocument;

      if (doc.canShare) {
        list.push({
          id: "doc-share",
          slug: "share",
          label: "Share document",
          group: "This document",
          keywords: "collaborators invite link access",
          icon: Share2,
          run: () => {
            requestOpenRightPanel();
            dispatchDocumentCommand("open-share");
          },
        });
      }

      if (doc.canPublish) {
        if (doc.visibility === "public") {
          list.push({
            id: "doc-unpublish",
            slug: "unpublish",
            label: "Unpublish document",
            group: "This document",
            keywords: "private hide public",
            icon: Globe2,
            run: () => unpublishDocumentAction(documentForm(doc.id)),
          });
        } else {
          list.push({
            id: "doc-publish",
            slug: "publish",
            label: "Publish document",
            group: "This document",
            keywords: "public share web",
            icon: Globe2,
            run: () => publishDocumentAction(documentForm(doc.id)),
          });
        }
      }

      if (doc.visibility === "public" && doc.publicSlug) {
        const slug = doc.publicSlug;
        list.push({
          id: "doc-copy-link",
          slug: "copy-link",
          label: "Copy public link",
          group: "This document",
          keywords: "url share clipboard",
          icon: Link2,
          run: () => {
            void navigator.clipboard?.writeText(
              `${window.location.origin}/public/${slug}`,
            );
          },
        });
      }

      if (doc.canEdit) {
        list.push({
          id: "doc-snapshot",
          slug: "snapshot",
          label: "Save restore point",
          group: "This document",
          keywords: "version backup",
          icon: Save,
          run: () => createManualDocumentVersionAction(documentForm(doc.id)),
        });

        list.push({
          id: "doc-history",
          slug: "history",
          label: "Open restore points",
          group: "This document",
          keywords: "versions restore",
          icon: History,
          run: () => {
            requestOpenRightPanel();
            dispatchDocumentCommand("open-history");
          },
        });
      }

      // Owners attach their CSS snippets from the document's Styling card.
      if (doc.canStyle) {
        list.push({
          id: "doc-attach-snippet",
          slug: "attach-snippet",
          label: "Attach snippet…",
          group: "This document",
          keywords: "css styling style snippet custom appearance",
          icon: Paintbrush,
          run: () => {
            requestOpenRightPanel();
            dispatchDocumentCommand("open-styling");
          },
        });
      }

      // Editor commands of the extensions this viewer can author with, from
      // their manifests (docs/23_EXTENSION_SDK_PLAN.md §7). Only extensions
      // with an editor module: a command needs code to run. Commands that
      // insert are left to the editor's `/` menu (`getPaletteCommands`).
      if (doc.canEdit) {
        for (const entry of clientExtensions) {
          if (!entry.editor || !doc.authoringExtensionIds.includes(entry.manifest.id)) {
            continue;
          }

          for (const command of getPaletteCommands(entry.manifest)) {
            list.push({
              id: `doc-${command.id}`,
              slug: command.id.slice(entry.manifest.id.length + 1),
              label: command.label,
              group: "This document",
              keywords: `extension ${entry.manifest.name} ${command.description ?? ""}`,
              icon: Puzzle,
              run: () => dispatchDocumentCommand(`extension:${command.id}`),
            });
          }
        }
      }


      if (doc.canDelete) {
        list.push({
          id: "doc-archive",
          slug: "archive",
          label: "Archive document",
          group: "This document",
          keywords: "delete remove trash",
          icon: Archive,
          run: () => {
            // Close/switch the tab first so archiving never flashes the doc's
            // notFound state on-screen; then perform the soft delete.
            dispatchWorkspaceDocumentRemoved({ id: doc.id });
            void archiveDocumentAction(doc.id).then((result) => {
              if (!result.ok) {
                // Undo the optimistic removal: refetch it as it really is.
                publishLocalLiveEvent("docs", [doc.id]);
              }
            });
          },
        });
      }
    }

    list.push({
      id: "logout",
      slug: "logout",
      label: "Sign out",
      group: "Account",
      keywords: "log out exit",
      icon: LogOut,
      run: () => {
        clearOfflinePages();
        return signOutAction();
      },
    });

    return list;
  }, [router, setTheme, activeDocument, isAdmin, tasksEnabled]);

  // The page you're on isn't a place to go: leaving it out makes Ctrl+K,
  // Enter jump straight back to the previous page.
  const allRecentPages = useRecentWorkspacePages();
  const pathname = usePathname();
  const recentPages = useMemo(
    () => allRecentPages.filter((page) => (page.href.split("?")[0] ?? page.href) !== pathname),
    [allRecentPages, pathname],
  );

  // Empty search field → recent tabs; `/...` → commands; otherwise content search.
  const mode: "command" | "recent" | "search" = isCommandMode
    ? "command"
    : trimmedQuery
      ? "search"
      : "recent";

  // Empty command term (just `/`) → all commands in browse order (rendered
  // grouped). A query → relevance-ranked flat list (rendered without groups, so
  // section order never buries the best match).
  const filteredCommands = useMemo(() => {
    if (!isCommandMode) {
      return [];
    }

    // `/task <text>` captures into the Inbox. Matched on the raw text (the
    // ranked term is lowercased) and placed first: the ranking would otherwise
    // find nothing for "task call Sam friday".
    const capture = tasksEnabled
      ? /^task(?:\s+([\s\S]*))?$/i.exec(query.trimStart().slice(1).trim())
      : null;

    if (capture) {
      const text = capture[1]?.trim() ?? "";
      const captureCommand: WorkspaceCommand = text
        ? {
            id: "capture-task",
            slug: "task",
            label: `Add task: ${text}`,
            group: "Tasks",
            keywords: "",
            icon: ListChecks,
            run: () => {
              void captureTaskFromClient(text);
            },
          }
        : {
            id: "capture-task-hint",
            slug: "task",
            label: "Add task to Inbox… (type it after /task)",
            group: "Tasks",
            keywords: "",
            icon: ListChecks,
            run: () => {},
            fillQuery: "/task ",
          };

      return [captureCommand, ...(text ? [] : rankCommands(commands, commandTerm))];
    }

    const ranked = rankCommands(commands, commandTerm);

    // Make `/task` discoverable from a partial `/ta`.
    if (tasksEnabled && commandTerm && "task".startsWith(commandTerm)) {
      return [
        {
          id: "capture-task-hint",
          slug: "task",
          label: "Add task to Inbox…",
          group: "Tasks",
          keywords: "",
          icon: ListChecks,
          run: () => {},
          fillQuery: "/task ",
        },
        ...ranked,
      ];
    }

    // The browse list (a bare `/`) is drawn in groups.
    return commandTerm ? ranked : orderByGroup(ranked, (command) => command.group);
  }, [isCommandMode, commandTerm, commands, query, tasksEnabled]);

  // Results in the order they are drawn; the selection indexes this.
  const orderedResults = useMemo(
    () => orderByGroup(results, getResultGroupLabel),
    [results],
  );
  const groupedResults = useMemo(() => groupResults(orderedResults), [orderedResults]);
  const groupedCommands = useMemo(
    () => groupCommands(filteredCommands),
    [filteredCommands],
  );
  const itemCount =
    mode === "command"
      ? filteredCommands.length
      : mode === "recent"
        ? recentPages.length
        : orderedResults.length;

  // The selection goes back to the top when the list shows something else,
  // judged by ids: the same results arriving again, or a recent page being
  // retitled, must not pull it out from under the arrow keys.
  const listKey = [
    open,
    mode,
    ...(mode === "command"
      ? filteredCommands.map((command) => command.id)
      : mode === "recent"
        ? recentPages.map((page) => page.href)
        : orderedResults.map((result) => result.id)),
  ].join("\n");
  const [selectionListKey, setSelectionListKey] = useState(listKey);

  if (selectionListKey !== listKey) {
    setSelectionListKey(listKey);
    setSelectedIndex(0);
  }

  useGlobalShortcuts({
    "global.commandPalette": () => setOpen(true),
  });

  // Touch devices have no keyboard shortcut, so the mobile chrome opens the
  // palette through this event instead.
  useEffect(() => {
    function onOpenRequest() {
      setOpen(true);
    }

    window.addEventListener(openCommandPaletteEventName, onOpenRequest);
    return () =>
      window.removeEventListener(openCommandPaletteEventName, onOpenRequest);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    pointerRef.current = null;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    // Only an active text search hits the content API; command and recent modes
    // are local.
    if (!open || mode !== "search") {
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setLoading(true);
      void fetch(`/api/content/search?q=${encodeURIComponent(trimmedQuery)}`, {
        signal: controller.signal,
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((payload: { results?: CommandSearchResult[] } | null) => {
          setResults(payload?.results ?? []);
        })
        .catch(() => null)
        .finally(() => setLoading(false));
    }, 120);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [open, mode, trimmedQuery]);

  useEffect(() => {
    listRef.current?.scrollTo(0, 0);
  }, [listKey]);

  useEffect(() => {
    if (!keyboardNavRef.current) {
      return;
    }

    keyboardNavRef.current = false;

    // Back at the first row, show the heading above it too.
    if (selectedIndex === 0) {
      listRef.current?.scrollTo(0, 0);
      return;
    }

    const selected = listRef.current?.querySelector(
      '[data-selected="true"], [aria-selected="true"]',
    );
    selected?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const label = useMemo(() => {
    if (mode === "command") {
      return "Commands";
    }
    return mode === "recent" ? "Recent" : "Search results";
  }, [mode]);

  if (!open) {
    return null;
  }

  function closePalette() {
    setOpen(false);
    setQuery("");
  }

  function navigateTo(href: string) {
    closePalette();
    router.push(href);
  }

  function runCommand(command: WorkspaceCommand) {
    if (command.fillQuery !== undefined) {
      setQuery(command.fillQuery);
      inputRef.current?.focus();
      return;
    }

    closePalette();
    void command.run();
  }

  /** Hover selection, for a pointer that is really moving. */
  function selectUnderPointer(event: ReactPointerEvent, index: number) {
    const next = { x: event.clientX, y: event.clientY };
    const moved = pointerMoved(pointerRef.current, next);
    pointerRef.current = next;

    if (moved) {
      keyboardNavRef.current = false;
      setSelectedIndex(index);
    }
  }

  function onInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex((current) =>
        itemCount === 0 ? 0 : (current + 1) % itemCount,
      );
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      keyboardNavRef.current = true;
      setSelectedIndex((current) =>
        itemCount === 0 ? 0 : (current - 1 + itemCount) % itemCount,
      );
      return;
    }

    if (event.key === "Enter") {
      if (mode === "command") {
        const selected = filteredCommands[selectedIndex];
        if (selected) {
          event.preventDefault();
          runCommand(selected);
        }
        return;
      }

      const href =
        mode === "recent"
          ? recentPages[selectedIndex]?.href
          : orderedResults[selectedIndex]?.href;

      if (href) {
        event.preventDefault();
        navigateTo(href);
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] bg-background/72 backdrop-blur-sm"
      // Tapping the backdrop (not the panel) closes the palette — the only
      // dismiss affordance on touch, where there is no Escape key.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closePalette();
        }
      }}
    >
      <div className="mx-auto mt-[12vh] w-[min(44rem,calc(100vw-1.5rem))] overflow-hidden rounded-md border border-border/80 bg-card shadow-2xl shadow-black/45">
        <div className="flex h-12 items-center gap-3 border-b border-border/70 px-3">
          {mode === "command" ? (
            <Slash className="size-4 text-muted-foreground" />
          ) : (
            <Search className="size-4 text-muted-foreground" />
          )}
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Search docs, assets, guides... or type / for commands"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            aria-label="Close command palette"
            onClick={closePalette}
            className="grid size-7 place-items-center rounded text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
        <div ref={listRef} className="max-h-[min(32rem,65vh)] overflow-y-auto p-2">
          <p className="px-2 py-1 text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            {loading && mode === "search" ? "Searching" : label}
          </p>
          {mode === "command" ? (
            filteredCommands.length === 0 ? (
              <p className="px-2 py-8 text-center text-sm text-muted-foreground">
                No matching command.
              </p>
            ) : commandTerm ? (
              // Active query → flat, relevance-ranked list (no section headers,
              // so the best match is always at the top).
              <div className="grid gap-1">
                {filteredCommands.map((command, index) => (
                  <CommandActionRow
                    key={command.id}
                    command={command}
                    selected={index === selectedIndex}
                    onFocus={() => setSelectedIndex(index)}
                    onPointerMove={(event) => selectUnderPointer(event, index)}
                    onRun={() => runCommand(command)}
                  />
                ))}
              </div>
            ) : (
              // Empty query → grouped browse view.
              <div className="grid gap-3">
                {groupedCommands.map((group) => (
                  <section key={group.label} className="grid gap-1">
                    <p className="px-2 text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-muted-foreground/80">
                      {group.label}
                    </p>
                    {group.items.map(({ command, index }) => (
                      <CommandActionRow
                        key={command.id}
                        command={command}
                        selected={index === selectedIndex}
                        onFocus={() => setSelectedIndex(index)}
                        onPointerMove={(event) => selectUnderPointer(event, index)}
                        onRun={() => runCommand(command)}
                      />
                    ))}
                  </section>
                ))}
              </div>
            )
          ) : mode === "recent" ? (
            <div className="grid gap-1">
              {recentPages.length > 0 ? (
                recentPages.map((page, index) => (
                  <RecentPageRow
                    key={page.href}
                    page={page}
                    selected={index === selectedIndex}
                    onFocus={() => setSelectedIndex(index)}
                    onPointerMove={(event) => selectUnderPointer(event, index)}
                    onNavigate={closePalette}
                  />
                ))
              ) : (
                <p className="px-2 py-8 text-center text-sm text-muted-foreground">
                  Type to search, or <span className="font-medium">/</span> for
                  commands.
                </p>
              )}
            </div>
          ) : (
            <div className="grid gap-3">
              {groupedResults.length > 0 ? (
                groupedResults.map((group) => (
                  <section key={group.label} className="grid gap-1">
                    <p className="px-2 text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-muted-foreground/80">
                      {group.label}
                    </p>
                    {group.items.map(({ result, index }) => (
                      <CommandResultLink
                        key={result.id}
                        result={result}
                        selected={index === selectedIndex}
                        onFocus={() => setSelectedIndex(index)}
                        onPointerMove={(event) => selectUnderPointer(event, index)}
                        onNavigate={closePalette}
                      />
                    ))}
                  </section>
                ))
              ) : (
                <p className="px-2 py-8 text-center text-sm text-muted-foreground">
                  {loading ? "Searching..." : "No matching content."}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CommandActionRow({
  command,
  selected,
  onFocus,
  onPointerMove,
  onRun,
}: {
  command: WorkspaceCommand;
  selected: boolean;
  onFocus: () => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onRun: () => void;
}) {
  const Icon = command.icon;

  return (
    <button
      type="button"
      data-selected={selected || undefined}
      onPointerMove={onPointerMove}
      onFocus={onFocus}
      onClick={onRun}
      className={cn(
        "grid grid-cols-[1.5rem_1fr] items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm",
        selected && "bg-muted text-foreground",
        "text-card-foreground",
      )}
    >
      <Icon className="size-4 text-muted-foreground" />
      <span className="flex min-w-0 items-baseline gap-2">
        <code className="shrink-0 font-mono text-xs font-medium text-foreground">
          /{command.slug}
        </code>
        <span className="min-w-0 truncate text-muted-foreground">
          {command.label}
        </span>
      </span>
    </button>
  );
}

function RecentPageRow({
  page,
  selected,
  onFocus,
  onPointerMove,
  onNavigate,
}: {
  page: WorkspacePageDescriptor;
  selected: boolean;
  onFocus: () => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onNavigate: () => void;
}) {
  const Icon = pageTypeIcon[page.type] ?? FileText;

  return (
    <Link
      href={page.href}
      aria-selected={selected}
      onPointerMove={onPointerMove}
      onFocus={onFocus}
      onClick={onNavigate}
      className={cn(
        "grid grid-cols-[1.5rem_1fr] items-center gap-3 rounded-md px-3 py-2.5 text-sm",
        selected && "bg-muted text-foreground",
        "text-card-foreground",
      )}
    >
      <Icon className="size-4 text-muted-foreground" />
      <span className="min-w-0 truncate font-medium">{page.title}</span>
    </Link>
  );
}

function CommandResultLink({
  result,
  selected,
  onFocus,
  onPointerMove,
  onNavigate,
}: {
  result: CommandSearchResult;
  selected: boolean;
  onFocus: () => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onNavigate: () => void;
}) {
  const Icon =
    result.kind === "asset"
      ? ImageIcon
      : result.kind === "guide"
        ? BookOpen
        : result.kind === "public"
          ? Globe2
          : FileText;

  return (
    <Link
      href={result.href}
      aria-selected={selected}
      onPointerMove={onPointerMove}
      onFocus={onFocus}
      onClick={onNavigate}
      className={cn(
        "grid grid-cols-[1.5rem_1fr] gap-3 rounded-md px-3 py-2.5 text-sm",
        selected && "bg-muted text-foreground",
        "text-card-foreground",
      )}
    >
      <Icon className="mt-0.5 size-4 text-muted-foreground" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{result.title}</span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {result.detail}
        </span>
      </span>
    </Link>
  );
}

function groupCommands(commands: WorkspaceCommand[]) {
  const groups = new Map<
    string,
    { label: string; items: { command: WorkspaceCommand; index: number }[] }
  >();

  commands.forEach((command, index) => {
    const group = groups.get(command.group) ?? {
      label: command.group,
      items: [],
    };
    group.items.push({ command, index });
    groups.set(command.group, group);
  });

  return [...groups.values()];
}

function groupResults(results: CommandSearchResult[]) {
  const groups = new Map<
    string,
    { label: string; items: { result: CommandSearchResult; index: number }[] }
  >();

  results.forEach((result, index) => {
    const label = getResultGroupLabel(result);
    const group = groups.get(label) ?? { label, items: [] };
    group.items.push({ result, index });
    groups.set(label, group);
  });

  return [...groups.values()];
}

function getResultGroupLabel(result: CommandSearchResult) {
  if (result.kind === "guide") {
    return "Guides";
  }

  if (result.kind === "asset") {
    return "My assets";
  }

  if (result.kind === "public") {
    return "Public";
  }

  if (result.detail.startsWith("Shared")) {
    return "Shared with me";
  }

  return "My documents";
}
