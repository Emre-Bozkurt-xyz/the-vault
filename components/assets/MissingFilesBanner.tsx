"use client";

import { ArchiveRestore, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { fileCount } from "@/lib/asset-restore";

/**
 * Shown at the top of the media library while some of the user's files have
 * lost their contents in storage. Calm on purpose: nothing is broken that the
 * user can't fix with their own copies. Dismissing it is for good, for these
 * files: the page shows it again only when others go missing.
 */
export function MissingFilesBanner({
  count,
  onRestore,
  onDismiss,
}: {
  count: number;
  onRestore: () => void;
  onDismiss: () => void;
}) {
  if (count <= 0) return null;

  return (
    <div
      role="status"
      data-testid="missing-files-banner"
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border/70 bg-muted/40 px-4 py-3 sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-md bg-background text-muted-foreground ring-1 ring-border/70">
          <ArchiveRestore className="size-4" />
        </span>
        <p className="min-w-0 pt-1 text-sm">
          <span className="font-medium">
            {fileCount(count)} {count === 1 ? "is" : "are"} missing {count === 1 ? "its" : "their"} contents.
          </span>{" "}
          <span className="text-muted-foreground">Restore them from your copies.</span>
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        <Button type="button" variant="outline" onClick={onRestore}>
          Restore files
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground"
          aria-label="Dismiss"
          title="Dismiss"
          onClick={onDismiss}
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}
