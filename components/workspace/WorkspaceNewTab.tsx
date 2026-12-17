"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FileText, Plus, Search } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { HomeTodayTasks } from "@/components/tasks/HomeTodayTasks";
import { TitleAccent } from "@/components/vault-brand";
import { Button } from "@/components/ui/button";
import { buildFolderPaths, withoutHiddenDocuments } from "@/lib/folder-paths";
import { formatShortDate } from "@/lib/format";
import { createDocumentAction } from "@/server/documents";
import {
  hasNewDocumentDialog,
  openNewDocumentDialog,
} from "@/lib/new-document-events";
import { liveKeys } from "@/lib/live/query-keys";
import { deriveWorkspaceTreeLists } from "@/lib/live/workspace-tree";
import { fetchWorkspaceTree } from "@/lib/live/workspace-tree-sync";
import type { WorkspaceDocumentItem } from "@/components/workspace/workspace-types";

type WorkspaceNewTabProps = {
  recentDocuments: WorkspaceDocumentItem[];
  searchableDocuments: WorkspaceDocumentItem[];
  userLabel: string;
  /** Shows the Today section; the Tasks extension's. */
  tasksEnabled?: boolean;
};

const recentLimit = 8;
const compactLimit = 4;

function updatedLabel(date: Date, now: number | null) {
  if (now === null) return formatShortDate(date);
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)}d ago`;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric",
  });
}

/**
 * The live file tree's documents when the workspace chrome has the tree
 * cached (docs/29_LIVE_UPDATES_PLAN.md §2.5), so Recent follows renames and
 * other tabs' changes; null outside it. Reads the cache only, never fetches.
 * Documents in hidden (dot) folders and dot documents are left out, as in the
 * server's props.
 */
function useLiveDocuments() {
  const queryClient = useQueryClient();
  const { data: tree } = useQuery({
    queryKey: liveKeys.workspaceTree(),
    queryFn: () => fetchWorkspaceTree(queryClient),
    enabled: false,
  });
  return useMemo(() => {
    if (!tree) return null;
    const lists = deriveWorkspaceTreeLists(tree);
    const folders = [...lists.folders, ...lists.sharedFolders];
    return {
      documents: withoutHiddenDocuments(folders, [
        ...lists.owned,
        ...lists.shared,
      ]),
      paths: buildFolderPaths(folders),
    };
  }, [tree]);
}

export function WorkspaceNewTab({
  recentDocuments: renderedRecentDocuments,
  searchableDocuments: renderedSearchableDocuments,
  userLabel,
  tasksEnabled = false,
}: WorkspaceNewTabProps) {
  const live = useLiveDocuments();
  const liveDocuments = live?.documents;
  // Start with the same absolute dates on server and client, then share one
  // clock across all rows while this tab is open.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const frame = requestAnimationFrame(tick);
    const timer = setInterval(tick, 60_000);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, []);
  const [expanded, setExpanded] = useState(false);
  const searchableDocuments = liveDocuments ?? renderedSearchableDocuments;
  const recentDocuments = useMemo(
    () =>
      liveDocuments
        ? [...liveDocuments]
            .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
            .slice(0, recentLimit)
        : renderedRecentDocuments,
    [liveDocuments, renderedRecentDocuments],
  );
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const visibleDocuments = useMemo(() => {
    if (!normalizedQuery) {
      return recentDocuments;
    }

    return searchableDocuments
      .filter((document) =>
        [
          document.title,
          document.visibility,
          document.role,
          document.updatedAt.toLocaleDateString(),
        ]
          .filter(Boolean)
          .some((value) =>
            String(value).toLowerCase().includes(normalizedQuery),
          ),
      )
      .slice(0, 12);
  }, [normalizedQuery, recentDocuments, searchableDocuments]);
  const canExpand = !normalizedQuery && recentDocuments.length > compactLimit;
  const rows =
    canExpand && !expanded
      ? visibleDocuments.slice(0, compactLimit)
      : visibleDocuments;

  return (
    <div className="@container mx-auto w-full max-w-[46rem] px-5 py-[clamp(2rem,10vh,7rem)] sm:px-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="vault-display flex min-w-0 flex-wrap items-baseline gap-x-[0.2em] text-[clamp(2.25rem,9cqw,3.5rem)] leading-tight [&>em]:min-w-0">
          Hello,{" "}
          <TitleAccent>
            <span className="block truncate pr-[0.06em]" title={userLabel}>
              {userLabel}
            </span>
          </TitleAccent>
        </h1>
        <form
          className="shrink-0"
          action={createDocumentAction}
          onSubmit={(event) => {
            if (hasNewDocumentDialog()) {
              event.preventDefault();
              openNewDocumentDialog();
            }
          }}
        >
          <Button
            type="submit"
            aria-label="New document"
            title="New document"
            className="size-10 gap-2 @sm:h-9 @sm:w-auto @sm:px-3"
          >
            <Plus aria-hidden="true" data-icon="inline-start" />
            <span className="hidden @sm:inline">New document</span>
          </Button>
        </form>
      </div>

      <label className="mt-7 flex h-12 items-center gap-3 rounded-lg border border-border/75 bg-muted/40 px-4 text-muted-foreground transition-colors focus-within:border-ring focus-within:bg-background focus-within:text-foreground">
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <input
          type="search"
          aria-label="Search documents"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search documents"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
        />
      </label>

      <section aria-labelledby="workspace-recent" className="mt-7">
        <div className="flex h-8 items-center justify-between text-sm">
          <h2 id="workspace-recent" className="font-medium text-foreground/65">
            {normalizedQuery ? "Search results" : "Recent"}
          </h2>
          {canExpand ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls="recent-documents"
              onClick={() => setExpanded(!expanded)}
              className="py-2 text-xs text-muted-foreground hover:text-foreground"
            >
              {expanded ? "Show less" : `Show all ${recentDocuments.length}`}
            </button>
          ) : null}
        </div>
        <div id="recent-documents" className="-mx-2 mt-1">
          {rows.map((document) => {
            const path = document.folderId
              ? live?.paths.get(document.folderId)
              : null;
            return (
              <Link
                key={document.id}
                href={document.href}
                title={path ? `${path}/${document.title}` : document.title}
                className="group flex h-11 min-w-0 items-center gap-3 rounded-md px-2 transition-colors hover:bg-muted/60 focus-visible:bg-muted"
              >
                {document.icon ? (
                  <span
                    className="w-4 shrink-0 text-center text-sm"
                    aria-hidden
                  >
                    {document.icon}
                  </span>
                ) : (
                  <FileText
                    className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                    aria-hidden
                  />
                )}
                <span className="truncate text-[0.9375rem]">
                  {document.title}
                </span>
                {path ? (
                  <span className="hidden max-w-[32%] truncate text-xs text-muted-foreground @sm:block">
                    {path}
                  </span>
                ) : null}
                <time
                  dateTime={document.updatedAt.toISOString()}
                  title={now === null ? formatShortDate(document.updatedAt) : document.updatedAt.toLocaleString()}
                  className="ml-auto shrink-0 text-xs text-muted-foreground"
                >
                  {updatedLabel(document.updatedAt, now)}
                </time>
              </Link>
            );
          })}
          {rows.length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              {normalizedQuery
                ? "No matching documents."
                : "No documents yet. Create one to get started."}
            </p>
          ) : null}
        </div>
      </section>

      {tasksEnabled && !normalizedQuery ? <HomeTodayTasks /> : null}
    </div>
  );
}
