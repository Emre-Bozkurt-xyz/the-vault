"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, FileQuestion, Loader2, Upload, UploadCloud } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { checkReplacementFile, formatLabel } from "@/lib/asset-restore";
import { restoreMissingAsset } from "@/lib/asset-restore-client";
import type { AssetKind } from "@/db/schema";
import { UploadCancelledError } from "@/lib/asset-upload-client";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { attachVideoPoster } from "@/lib/video-poster";
import { showWorkspaceToast } from "@/lib/workspace-toast";

export type RestoreFromFileTarget = {
  id: string;
  displayName: string;
  kind: AssetKind;
  mimeType: string;
  sizeBytes: number;
};

const ACCEPT: Partial<Record<AssetKind, string>> = {
  image: "image/*",
  video: "video/*",
  pdf: "application/pdf,.pdf",
};

/**
 * "Restore from a file": put a missing file's contents back from any file the
 * user picks, for copies that no longer match by name or size (a renamed
 * download, a re-taken screenshot). It must be the same kind of file; a
 * different size or format is allowed after an "are you sure" that says what
 * differs. The server re-checks the bytes, the limits and the quota, and the
 * record takes the new size and format (`server/asset-restore.ts`).
 */
export function RestoreFromFileDialog({
  target,
  onOpenChange,
  onRestored,
}: {
  /** The missing asset; null closes the dialog. */
  target: RestoreFromFileTarget | null;
  onOpenChange: (open: boolean) => void;
  /** After a successful restore: refresh the library. */
  onRestored: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(next) => {
        if (!next && busy) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        {target ? (
          <RestoreFromFileFlow
            key={target.id}
            target={target}
            onBusyChange={setBusy}
            onDone={() => {
              onOpenChange(false);
              onRestored();
            }}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RestoreFromFileFlow({
  target,
  onBusyChange,
  onDone,
  onCancel,
}: {
  target: RestoreFromFileTarget;
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const [preview, setPreview] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);
  const check = useMemo(() => (file ? checkReplacementFile(target, file) : null), [file, target]);
  const uploading = progress !== null;

  useEffect(
    () => () => {
      controllerRef.current?.abort();
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );

  function choose(next: File | undefined) {
    if (!next || uploading) return;
    setError(null);
    setFile(next);
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    const showable = target.kind === "image" && checkReplacementFile(target, next).ok;
    previewRef.current = showable ? URL.createObjectURL(next) : null;
    setPreview(previewRef.current);
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    choose(event.dataTransfer.files[0]);
  }

  async function restore() {
    if (!file || !check?.ok) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setError(null);
    setProgress(0);
    onBusyChange(true);
    try {
      const result = await restoreMissingAsset(target, file, {
        replace: true,
        signal: controller.signal,
        onProgress: (update) => setProgress(update.totalBytes > 0 ? update.loadedBytes / update.totalBytes : 0),
      });
      // A video's poster (and length) comes from this browser, like after an upload.
      if (result.kind === "video") void attachVideoPoster(target.id, file).catch(() => undefined);
      showWorkspaceToast({
        message: `${target.displayName} is back. ${target.kind === "image" ? "Its thumbnail is made again in the background." : ""}`.trim(),
      });
      onDone();
    } catch (caught) {
      if (controller.signal.aborted || caught instanceof UploadCancelledError) return;
      setError(caught instanceof Error ? caught.message : "Restore failed.");
    } finally {
      controllerRef.current = null;
      setProgress(null);
      onBusyChange(false);
    }
  }

  const original = `${formatLabel(target.mimeType)} · ${formatBytes(target.sizeBytes)}`;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Restore from a file</DialogTitle>
        <DialogDescription>
          Choose your copy of <span className="font-medium text-foreground">{target.displayName}</span> ({original}).
          The name doesn&apos;t need to match. Its name, folder, sharing and every place it&apos;s used stay as they are.
        </DialogDescription>
      </DialogHeader>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={handleDrop}
        data-testid="restore-file-drop-zone"
        className={cn(
          "grid place-items-center gap-3 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors",
          over ? "border-primary bg-primary/8" : "border-border bg-muted/30",
        )}
      >
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- a local object URL
          <img src={preview} alt="" className="max-h-40 max-w-full rounded-md object-contain" />
        ) : file ? (
          <FileQuestion className="size-7 text-muted-foreground" />
        ) : (
          <UploadCloud className="size-7 text-muted-foreground" />
        )}
        {file ? (
          <p className="min-w-0 max-w-full">
            <span className="block truncate text-sm font-medium" title={file.name}>
              {file.name}
            </span>
            <span className="block text-xs text-muted-foreground">
              {file.type ? `${formatLabel(file.type)} · ` : ""}
              {formatBytes(file.size)}
            </span>
          </p>
        ) : (
          <p className="text-sm font-medium">Drop the file here</p>
        )}
        <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={uploading}>
          <Upload data-icon="inline-start" />
          {file ? "Choose another" : "Choose a file"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          hidden
          accept={ACCEPT[target.kind]}
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>

      {check && !check.ok ? (
        <Note tone="error" icon={AlertCircle}>
          {check.reason}
        </Note>
      ) : check?.ok && check.likelySame ? (
        <Note tone="good" icon={CheckCircle2}>
          Same size and type as the original, so it&apos;s very likely the same file.
        </Note>
      ) : check?.ok ? (
        <Note tone="warn" icon={AlertTriangle}>
          <span className="block">This file differs from the original:</span>
          <ul className="mt-1 list-disc pl-4">
            {check.differences.map((difference) => (
              <li key={difference}>{difference}</li>
            ))}
          </ul>
        </Note>
      ) : null}

      {error ? (
        <Note tone="error" icon={AlertCircle}>
          {error}
        </Note>
      ) : null}

      {uploading ? (
        <div
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Restoring"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((progress ?? 0) * 100)}
        >
          <div className="h-full bg-foreground/70 transition-[width]" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
        </div>
      ) : null}

      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            if (uploading) controllerRef.current?.abort();
            else onCancel();
          }}
        >
          {uploading ? "Stop" : "Cancel"}
        </Button>
        <Button
          type="button"
          disabled={!check?.ok || uploading}
          onClick={() => {
            if (check?.ok && !check.likelySame) setConfirming(true);
            else void restore();
          }}
        >
          {uploading ? <Loader2 data-icon="inline-start" className="animate-spin" /> : null}
          {uploading ? "Restoring…" : "Restore"}
        </Button>
      </DialogFooter>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        icon={AlertTriangle}
        title="Use this file anyway?"
        description={`It will replace the missing contents of ${target.displayName}, and the file's size and type will be updated to match.`}
        body={
          check?.ok ? (
            <ul className="list-disc pl-5 text-sm text-muted-foreground">
              {check.differences.map((difference) => (
                <li key={difference}>{difference}</li>
              ))}
            </ul>
          ) : null
        }
        cancelLabel="Choose another"
        confirmLabel="Use this file"
        onConfirm={() => {
          setConfirming(false);
          void restore();
        }}
      />
    </>
  );
}

function Note({
  tone,
  icon: Icon,
  children,
}: {
  tone: "good" | "warn" | "error";
  icon: typeof AlertCircle;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
        tone === "good" && "border-border/60 bg-muted/40 text-muted-foreground",
        tone === "warn" && "border-amber-500/40 bg-amber-500/10 text-foreground",
        tone === "error" && "border-destructive/30 bg-destructive/5 text-destructive",
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
