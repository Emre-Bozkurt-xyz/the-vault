"use client";

import { useMemo, useState, type FormEvent } from "react";
import { FolderInput, Library, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { FolderPickerPanel, type FolderPickerGroup } from "@/components/workspace/FolderPicker";
import {
  checkFolderMove,
  descendantFolderIds,
  normalizeFolderName,
} from "@/lib/asset-folders";
import { canAddTo, moveDestinations, type LibraryFolderNode } from "@/lib/media-rights";

/** New folder / rename: validates locally, shows the server's refusal inline. */
export function FolderNameDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  initialName = "",
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel: string;
  initialName?: string;
  /** Resolve to close; throw to show the error and stay open. */
  onSubmit: (name: string) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Keyed so each opening starts from `initialName` with no stale error. */}
        {open ? (
          <FolderNameForm
            key={initialName}
            title={title}
            description={description}
            confirmLabel={confirmLabel}
            initialName={initialName}
            onCancel={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function FolderNameForm({
  title,
  description,
  confirmLabel,
  initialName,
  onCancel,
  onSubmit,
}: {
  title: string;
  description?: string;
  confirmLabel: string;
  initialName: string;
  onCancel: () => void;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = normalizeFolderName(name);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(result.name);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not save.");
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      <div className="grid gap-1.5">
        <Input
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onFocus={(event) => event.currentTarget.select()}
          placeholder="Folder name"
          aria-label="Folder name"
          aria-invalid={error ? true : undefined}
          maxLength={200}
        />
        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !name.trim()}>
            {saving ? <Loader2 data-icon="inline-start" className="animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export type MoveSelection = {
  assets: { id: string; folderId: string | null }[];
  folderIds: string[];
};

/**
 * "Move to…": the folder tree with the library root on top, or, for something
 * in a folder someone shared, that folder's tree alone. Destinations the
 * server would refuse (into itself or below, too deep, a name clash) are
 * disabled with the reason, using the same rules the server runs.
 */
export function MoveToFolderDialog({
  open,
  onOpenChange,
  folders,
  selection,
  onMove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folders: LibraryFolderNode[];
  selection: MoveSelection;
  onMove: (targetFolderId: string | null, targetName: string) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* On a phone, leave the search box alone so the keyboard does not cover the tree. */}
      <DialogContent className="sm:max-w-lg" initialFocus={(type) => type !== "touch"}>
        {open ? (
          <MoveToFolderForm
            folders={folders}
            selection={selection}
            onCancel={() => onOpenChange(false)}
            onMove={onMove}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MoveToFolderForm({
  folders: everyFolder,
  selection,
  onCancel,
  onMove,
}: {
  folders: LibraryFolderNode[];
  selection: MoveSelection;
  onCancel: () => void;
  onMove: (targetFolderId: string | null, targetName: string) => Promise<void>;
}) {
  // Start where the first item lives, with its ancestors expanded.
  const startId =
    selection.assets[0]?.folderId ??
    everyFolder.find((folder) => folder.id === selection.folderIds[0])?.parentId ??
    null;
  const { folders, includesRoot } = useMemo(() => moveDestinations(everyFolder, startId), [everyFolder, startId]);
  const [target, setTarget] = useState<string | null>(startId);
  const groups = useMemo<FolderPickerGroup[]>(() => [{ id: "assets", folders }], [folders]);
  const [moving, setMoving] = useState(false);
  const count = selection.assets.length + selection.folderIds.length;

  // Folders being moved (and what's inside them) can't be destinations, nor can view-only ones.
  const blocked = useMemo(() => {
    const ids = new Set(folders.filter((folder) => !canAddTo(folder)).map((folder) => folder.id));
    for (const id of selection.folderIds) {
      ids.add(id);
      for (const descendant of descendantFolderIds(folders, id)) ids.add(descendant);
    }
    return ids;
  }, [folders, selection.folderIds]);

  const refusal = useMemo(() => {
    for (const folderId of selection.folderIds) {
      const check = checkFolderMove(folders, folderId, target);
      if (!check.ok && check.reason !== "same-place") {
        const name = folders.find((folder) => folder.id === folderId)?.name ?? "A folder";
        return check.reason === "name-taken"
          ? `“${name}” already exists there.`
          : check.reason === "too-deep"
            ? "That would nest folders too deep."
            : "A folder can't go inside itself.";
      }
    }
    const allThere =
      selection.assets.every((asset) => asset.folderId === target) &&
      selection.folderIds.every(
        (id) => folders.find((folder) => folder.id === id)?.parentId === target,
      );
    return allThere ? "Already here." : null;
  }, [folders, selection, target]);

  const targetName =
    target === null ? "All files" : (folders.find((folder) => folder.id === target)?.name ?? "folder");

  async function confirm() {
    setMoving(true);
    try {
      await onMove(target, targetName);
    } finally {
      setMoving(false);
    }
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Move {count === 1 ? "1 item" : `${count} items`}</DialogTitle>
        <DialogDescription>Choose where it goes.</DialogDescription>
      </DialogHeader>
      <FolderPickerPanel
        groups={groups}
        value={target}
        onChange={setTarget}
        rootOption={includesRoot ? { label: "All files", icon: Library } : undefined}
        disabledIds={blocked}
        className="overflow-hidden rounded-md border border-border/70"
      />
      <DialogFooter className="sm:justify-between">
        <p className="min-h-5 text-xs text-muted-foreground" aria-live="polite">
          {refusal ?? `Into ${targetName}`}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" disabled={refusal !== null || moving} onClick={() => void confirm()}>
            {moving ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <FolderInput data-icon="inline-start" />
            )}
            Move here
          </Button>
        </div>
      </DialogFooter>
    </div>
  );
}
