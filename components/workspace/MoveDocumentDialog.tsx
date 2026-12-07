"use client";

import { useMemo, useState } from "react";
import { FolderInput } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FolderPickerPanel, type FolderPickerGroup } from "@/components/workspace/FolderPicker";
import type { WorkspaceDocumentItem, WorkspaceFolderItem } from "@/components/workspace/workspace-types";
import { buildFolderPaths } from "@/lib/folder-paths";

/**
 * "Move to…" for one document: the folder picker over the user's own folders,
 * with "No folder" on top. `doc` null is closed.
 */
export function MoveDocumentDialog({
  doc,
  folders,
  onClose,
  onMove,
}: {
  doc: WorkspaceDocumentItem | null;
  folders: WorkspaceFolderItem[];
  onClose: () => void;
  onMove: (documentId: string, folderId: string | null) => void;
}) {
  return (
    <Dialog open={doc !== null} onOpenChange={(open) => (open ? null : onClose())}>
      {/* On a phone, leave the search box alone so the keyboard does not cover the tree. */}
      <DialogContent className="sm:max-w-lg" initialFocus={(type) => type !== "touch"}>
        {doc ? (
          <MoveDocumentForm
            key={doc.id}
            doc={doc}
            folders={folders}
            onCancel={onClose}
            onMove={(folderId) => {
              onMove(doc.id, folderId);
              onClose();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MoveDocumentForm({
  doc,
  folders,
  onCancel,
  onMove,
}: {
  doc: WorkspaceDocumentItem;
  folders: WorkspaceFolderItem[];
  onCancel: () => void;
  onMove: (folderId: string | null) => void;
}) {
  const current = doc.folderId ?? null;
  // A document filed in a folder shared with its owner starts on "No folder".
  const [target, setTarget] = useState<string | null>(() =>
    current && folders.some((folder) => folder.id === current) ? current : null,
  );
  const groups = useMemo<FolderPickerGroup[]>(() => [{ id: "own", folders }], [folders]);
  const paths = useMemo(() => buildFolderPaths(folders), [folders]);
  const unchanged = target === current;

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle className="truncate">Move “{doc.title || "Untitled"}”</DialogTitle>
        <DialogDescription>Choose where it goes.</DialogDescription>
      </DialogHeader>
      <FolderPickerPanel
        groups={groups}
        value={target}
        onChange={setTarget}
        rootOption={{ label: "No folder" }}
        className="overflow-hidden rounded-md border border-border/70"
      />
      <DialogFooter className="sm:justify-between">
        <p className="min-h-5 min-w-0 truncate text-xs text-muted-foreground" aria-live="polite">
          {unchanged
            ? "Already here."
            : target === null
              ? "Out of its folder"
              : `Into ${paths.get(target) ?? "folder"}`}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" disabled={unchanged} onClick={() => onMove(target)}>
            <FolderInput data-icon="inline-start" />
            Move here
          </Button>
        </div>
      </DialogFooter>
    </div>
  );
}
