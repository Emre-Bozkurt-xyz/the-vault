"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, Folder, FolderOpen, ImageIcon, Images, Trash2, Upload, Users } from "lucide-react";

import { UploadProgressList } from "@/components/assets/UploadProgressList";
import { useAssetsSummary } from "@/components/assets/asset-queries";
import { useAssetUploads } from "@/components/assets/useAssetUploads";
import { useUploadAccept } from "@/components/assets/useUploadAccept";
import {
  SidePanel,
  SidePanelAction,
  SidePanelBody,
  SidePanelEmpty,
  SidePanelHeader,
  SidePanelNavItem,
  SidePanelSection,
  useActiveHref,
} from "@/components/workspace/SidePanel";
import { usePanelVisible } from "@/components/workspace/panel-visibility";
import { dispatchAssetsChanged } from "@/lib/asset-events";
import { formatBytes } from "@/lib/format";
import { childFolders, folderPath, type FolderNode } from "@/lib/asset-folders";
import { canAddTo } from "@/lib/media-rights";
import { cn } from "@/lib/utils";

// `view` and `folder` are places; type filters are not, so "All files" stays
// highlighted while one is applied.
const PLACE_KEYS = ["view", "folder"];

/**
 * Assets mode of the left panel: where you are in the library, and nothing
 * else. Places (All files, Shared, Bin), the folder trees (the user's own, and
 * folders other people share with them), and storage; type
 * filters live in the library's toolbar. Uploading works from any page.
 * Data comes from `GET /api/assets?view=summary` on the live query cache
 * (`useAssetsSummary`): it refreshes whenever the user's assets change, in
 * this tab or anywhere else. While the panel is collapsed the query is off, so
 * a change only marks it stale and it loads once when the panel shows again.
 * A failed load keeps whatever it had; the panel is a convenience view.
 */
export function WorkspaceAssetsPanel() {
  const { data = null } = useAssetsSummary(usePanelVisible());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isActive = useActiveHref();

  const uploads = useAssetUploads({
    onSettled: () => dispatchAssetsChanged(),
    autoDismissMs: 3000,
  });

  const storage = data?.storage;
  const uploadAccept = useUploadAccept(storage?.unrestrictedUploadsAllowed ?? false);
  const folders = useMemo(() => data?.folders ?? [], [data?.folders]);
  const sharedFolders = useMemo(() => data?.sharedFolders ?? [], [data?.sharedFolders]);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const openFolder =
    pathname === "/assets"
      ? ([...folders, ...sharedFolders].find((folder) => folder.id === searchParams.get("folder")) ?? null)
      : null;
  const openFolderId = openFolder?.id ?? null;
  // Uploading from the panel while a folder is open puts files in that folder,
  // unless it is someone else's and view-only.
  const uploadFolderId = canAddTo(openFolder) ? openFolderId : null;

  return (
    <SidePanel>
      <SidePanelHeader
        icon={ImageIcon}
        title="Assets"
        subtitle="Photos, videos and files"
        actions={
          <SidePanelAction
            icon={Upload}
            label={uploadFolderId ? "Upload to this folder" : "Upload"}
            onClick={() => fileInputRef.current?.click()}
          />
        }
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={uploadAccept}
        className="sr-only"
        onChange={(event) => {
          const files = event.target.files ? Array.from(event.target.files) : [];
          event.target.value = "";
          if (files.length > 0) uploads.enqueue(files, undefined, { folderId: uploadFolderId });
        }}
      />

      <SidePanelBody>
        {uploads.items.length > 0 ? (
          <UploadProgressList
            items={uploads.items}
            onCancel={uploads.cancel}
            onDismiss={uploads.dismiss}
            className="mb-3"
          />
        ) : null}

        <SidePanelSection title="Library">
          <SidePanelNavItem
            href="/assets"
            icon={Images}
            label="All files"
            trailing={data ? data.counts.all : null}
            active={isActive("/assets", { filterKeys: PLACE_KEYS })}
          />
          <SidePanelNavItem
            href="/assets?view=shared"
            icon={Users}
            label="Shared"
            trailing={data && data.sharedCount ? data.sharedCount : null}
            active={isActive("/assets?view=shared")}
          />
          <SidePanelNavItem
            href="/assets?view=bin"
            icon={Trash2}
            label="Bin"
            trailing={data && data.binCount ? data.binCount : null}
            active={isActive("/assets?view=bin")}
          />
        </SidePanelSection>

        <SidePanelSection title="Folders" count={data ? folders.length : undefined}>
          {data === null ? null : folders.length === 0 ? (
            <SidePanelEmpty>
              No folders yet. Use New in the library, or drop a folder onto it.
            </SidePanelEmpty>
          ) : (
            <FolderTreeNav folders={folders} activeId={openFolderId} />
          )}
        </SidePanelSection>

        {sharedFolders.length > 0 ? (
          <SidePanelSection title="Shared with me">
            <FolderTreeNav folders={sharedFolders} activeId={openFolderId} />
          </SidePanelSection>
        ) : null}
      </SidePanelBody>

      {storage ? <StorageMeter used={storage.usedBytes} quota={storage.quotaBytes} /> : null}
    </SidePanel>
  );
}

/** One slim meter, shown once. The Bin still counts until it empties. */
function StorageMeter({ used, quota }: { used: number; quota: number }) {
  const ratio = quota > 0 ? Math.min(used / quota, 1) : 0;
  const percent = Math.round(ratio * 100);

  return (
    <div className="shrink-0 border-t border-border/70 px-4 py-3">
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Storage used"
      >
        <div
          className={cn("h-full rounded-full transition-all", ratio >= 0.9 ? "bg-destructive" : "bg-primary")}
          style={{ width: `${Math.max(ratio * 100, used > 0 ? 2 : 0)}%` }}
        />
      </div>
      <p className="mt-1.5 text-[0.7rem] text-muted-foreground">
        {formatBytes(used)} of {quota > 0 ? formatBytes(quota) : "unlimited"} used
      </p>
    </div>
  );
}

/**
 * The media folder tree as navigation. A branch is open when it leads to the
 * open folder, unless the user toggled it; their choice wins.
 */
function FolderTreeNav({ folders, activeId }: { folders: FolderNode[]; activeId: string | null }) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const onActivePath = useMemo(
    () => new Set(folderPath(folders, activeId).map((folder) => folder.id)),
    [activeId, folders],
  );

  function renderLevel(parentId: string | null) {
    return childFolders(folders, parentId).map((folder) => {
      const hasChildren = folders.some((child) => child.parentId === folder.id);
      const open = overrides[folder.id] ?? onActivePath.has(folder.id);
      const active = folder.id === activeId;

      return (
        <li key={folder.id}>
          <div
            className={cn(
              "group flex h-8 min-w-0 items-center rounded-md text-sm transition",
              active
                ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
            )}
          >
            <button
              type="button"
              aria-label={open ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
              aria-expanded={hasChildren ? open : undefined}
              disabled={!hasChildren}
              onClick={() => setOverrides((current) => ({ ...current, [folder.id]: !open }))}
              className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground disabled:invisible"
            >
              <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
            </button>
            <Link
              href={`/assets?folder=${folder.id}`}
              aria-current={active ? "page" : undefined}
              className="flex min-w-0 flex-1 items-center gap-2 pr-2"
            >
              {active ? (
                <FolderOpen className="size-4 shrink-0 text-foreground" aria-hidden />
              ) : (
                <Folder className="size-4 shrink-0" aria-hidden />
              )}
              <span className={cn("truncate", active ? "text-foreground" : "text-foreground/90")}>
                {folder.name}
              </span>
            </Link>
          </div>
          {open && hasChildren ? (
            <ul className="ml-3 border-l border-border/50 pl-1">{renderLevel(folder.id)}</ul>
          ) : null}
        </li>
      );
    });
  }

  return <ul>{renderLevel(null)}</ul>;
}
