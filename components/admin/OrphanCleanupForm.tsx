"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { deleteOrphanedAssetObjectsAction, type OrphanCleanupState } from "@/server/assets-admin";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB`;
}

/**
 * The only way stored files with no asset record get deleted: an admin reviews
 * the count from the last cleanup report and confirms. The server re-checks
 * everything (deployment marker, unchanged count, size limit) before deleting.
 */
export function OrphanCleanupForm({ orphanObjects, orphanBytes }: { orphanObjects: number; orphanBytes: number }) {
  const [state, action, pending] = useActionState<OrphanCleanupState, FormData>(
    deleteOrphanedAssetObjectsAction,
    null,
  );

  return (
    <form action={action} className="grid gap-2 border border-border/60 bg-background/45 p-3 text-sm">
      <p>
        The last run found <strong>{orphanObjects.toLocaleString()}</strong> stored{" "}
        {orphanObjects === 1 ? "file" : "files"} ({formatBytes(orphanBytes)}) that no asset refers to.
        They are kept until you delete them here.
      </p>
      <input type="hidden" name="expectedCount" value={orphanObjects} />
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input type="checkbox" name="confirm" className="mt-0.5" required />
        <span>
          I understand these {orphanObjects.toLocaleString()} files will be deleted for good. Vault refuses
          if the count changed, if the bucket does not carry this database&apos;s deployment marker, or if it is
          more than a small share of the bucket.
        </span>
      </label>
      <div>
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? "Checking…" : `Delete ${orphanObjects.toLocaleString()} orphaned files`}
        </Button>
      </div>
      {state ? (
        <p className={state.tone === "error" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
