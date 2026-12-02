"use client";

import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  FileQuestion,
  FolderOpen,
  Loader2,
  Upload,
  UploadCloud,
  X,
} from "lucide-react";

import { copyWithToast } from "@/components/assets/asset-ui";
import { MAX_DROPPED_FILES, collectDroppedFiles, filesFromDirectoryInput } from "@/components/assets/folder-drop";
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
import {
  fileCount,
  matchRestoreFiles,
  missingListText,
  type MissingAsset,
  type RestoreMatch,
} from "@/lib/asset-restore";
import { restoreMissingAsset, runWithConcurrency } from "@/lib/asset-restore-client";
import { UploadCancelledError } from "@/lib/asset-upload-client";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { attachVideoPoster } from "@/lib/video-poster";

/** Restores at once; each large one already sends parts in parallel. */
const RESTORE_CONCURRENCY = 3;

type Phase = "pick" | "review" | "running" | "done";

type JobStatus = "queued" | "uploading" | "finishing" | "done" | "error" | "cancelled";

type Job = {
  key: string;
  asset: MissingAsset;
  file: File;
  status: JobStatus;
  loaded: number;
  error: string | null;
};

type Summary = {
  restored: number;
  failed: { asset: MissingAsset; error: string }[];
  cancelled: number;
  stillMissing: MissingAsset[];
};

/**
 * "Restore missing files": drop your own copies (files or whole folders),
 * review what matched, then put each back under its original record. Matching
 * is by exact size plus name (`matchRestoreFiles`); same-size files with
 * another name are offered unticked. Closing during a run asks first.
 */
export function RestoreMissingDialog({
  open,
  onOpenChange,
  missing,
  onFinished,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  missing: MissingAsset[];
  /** After a run: refreshes the library; resolves to what is still missing (null if unknown). */
  onFinished: () => Promise<MissingAsset[] | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && busy) {
            setConfirmStop(true);
            return;
          }
          onOpenChange(next);
        }}
      >
        <DialogContent className="flex max-h-[min(88dvh,46rem)] flex-col gap-0 p-0 sm:max-w-2xl">
          {open ? (
            <RestoreFlow
              missing={missing}
              onBusyChange={setBusy}
              registerStop={(stop) => {
                stopRef.current = stop;
              }}
              onClose={() => onOpenChange(false)}
              onFinished={onFinished}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        icon={AlertCircle}
        title="Stop restoring?"
        description="Files already restored stay restored. The rest stay missing until you restore them."
        cancelLabel="Keep going"
        confirmLabel="Stop and close"
        onConfirm={() => {
          setConfirmStop(false);
          stopRef.current?.();
          stopRef.current = null;
          setBusy(false);
          onOpenChange(false);
          void onFinished();
        }}
      />
    </>
  );
}

function RestoreFlow({
  missing,
  onBusyChange,
  registerStop,
  onClose,
  onFinished,
}: {
  missing: MissingAsset[];
  onBusyChange: (busy: boolean) => void;
  registerStop: (stop: (() => void) | null) => void;
  onClose: () => void;
  onFinished: () => Promise<MissingAsset[] | null>;
}) {
  const [phase, setPhase] = useState<Phase>("pick");
  const [files, setFiles] = useState<File[]>([]);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<ReadonlyMap<string, File>>(new Map());
  const [jobs, setJobs] = useState<Job[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  // A double click on "Restore" must not start two runs.
  const runStarted = useRef(false);

  // The list the dialog opened with: a refresh after the run must not reshuffle
  // what is on screen.
  const [targets] = useState(missing);
  const match = useMemo(() => matchRestoreFiles(targets, files), [targets, files]);

  const selected = useMemo(() => {
    const picked: { asset: MissingAsset; file: File }[] = [];
    for (const entry of match.matched) {
      if (unticked.has(entryKey(entry))) continue;
      for (const asset of entry.assets) picked.push({ asset, file: entry.file });
    }
    for (const entry of match.possible) {
      const file = chosen.get(entry.asset.id);
      if (file) picked.push({ asset: entry.asset, file });
    }
    return picked;
  }, [chosen, match, unticked]);

  function addFiles(incoming: File[], truncated = false) {
    setFiles((current) => {
      const seen = new Set(current.map(fileKey));
      const next = [...current];
      for (const file of incoming) {
        const key = fileKey(file);
        if (!seen.has(key)) {
          seen.add(key);
          next.push(file);
        }
      }
      return next;
    });
    setNotice(
      truncated ? `Only the first ${MAX_DROPPED_FILES.toLocaleString("en-US")} files were read. Drop the rest separately.` : null,
    );
    setPhase("review");
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    // Read synchronously inside the event; the folder tree is walked after.
    const pending = collectDroppedFiles(event.dataTransfer);
    setReading(true);
    void pending
      .then((dropped) => addFiles(dropped.slice(0, MAX_DROPPED_FILES).map((item) => item.file), dropped.length > MAX_DROPPED_FILES))
      .catch(() => setNotice("Some of those files could not be read."))
      .finally(() => setReading(false));
  }

  function handlePicked(event: ChangeEvent<HTMLInputElement>, fromFolder: boolean) {
    const list = fromFolder
      ? filesFromDirectoryInput(event.target.files).map((item) => item.file)
      : Array.from(event.target.files ?? []);
    event.target.value = "";
    if (list.length > 0) addFiles(list.slice(0, MAX_DROPPED_FILES), list.length > MAX_DROPPED_FILES);
  }

  async function run() {
    const list: Job[] = selected.map(({ asset, file }) => ({
      key: asset.id,
      asset,
      file,
      status: "queued",
      loaded: 0,
      error: null,
    }));
    if (list.length === 0 || runStarted.current) return;
    runStarted.current = true;

    setJobs(list);
    setPhase("running");
    onBusyChange(true);
    const controller = new AbortController();
    registerStop(() => controller.abort());

    const patch = (key: string, changes: Partial<Job>) =>
      setJobs((current) => current.map((job) => (job.key === key ? { ...job, ...changes } : job)));
    // Byte progress is batched to one render per frame.
    const progress = new Map<string, number>();
    let frame = 0;
    const flush = () => {
      frame = 0;
      setJobs((current) =>
        current.map((job) => {
          const loaded = progress.get(job.key);
          return loaded === undefined ? job : { ...job, loaded };
        }),
      );
    };

    let restored = 0;
    let cancelled = 0;
    const failed: Summary["failed"] = [];

    await runWithConcurrency(list, RESTORE_CONCURRENCY, async (job) => {
      if (controller.signal.aborted) {
        cancelled += 1;
        patch(job.key, { status: "cancelled" });
        return;
      }
      patch(job.key, { status: "uploading" });
      try {
        const result = await restoreMissingAsset(job.asset, job.file, {
          signal: controller.signal,
          onProgress: (update) => {
            if (update.phase === "finishing") {
              progress.delete(job.key);
              patch(job.key, { status: "finishing", loaded: job.file.size });
              return;
            }
            progress.set(job.key, update.loadedBytes);
            if (!frame) frame = window.requestAnimationFrame(flush);
          },
        });
        progress.delete(job.key);
        restored += 1;
        patch(job.key, { status: "done", loaded: job.file.size });
        // A video's poster comes from this browser, like after an upload.
        if (result.kind === "video" && job.asset.status === "ready") {
          void attachVideoPoster(job.asset.id, job.file);
        }
      } catch (error) {
        progress.delete(job.key);
        if (controller.signal.aborted || error instanceof UploadCancelledError) {
          cancelled += 1;
          patch(job.key, { status: "cancelled" });
        } else {
          const message = error instanceof Error ? error.message : "Restore failed.";
          failed.push({ asset: job.asset, error: message });
          patch(job.key, { status: "error", error: message });
        }
      }
    });

    if (frame) window.cancelAnimationFrame(frame);
    registerStop(null);
    if (controller.signal.aborted) return;

    const latest = await onFinished();
    const done = new Set(list.filter((job) => !failed.some((entry) => entry.asset.id === job.key)).map((job) => job.key));
    setSummary({
      restored,
      failed,
      cancelled,
      stillMissing: latest ?? targets.filter((asset) => !done.has(asset.id)),
    });
    setPhase("done");
    onBusyChange(false);
  }

  const pickers = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => handlePicked(event, false)}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => handlePicked(event, true)}
        {...{ webkitdirectory: "", directory: "" }}
      />
    </>
  );

  if (phase === "pick") {
    return (
      <>
        <Header
          title="Restore missing files"
          description={`${fileCount(targets.length)} ${targets.length === 1 ? "has" : "have"} lost ${targets.length === 1 ? "its" : "their"} contents. Add your copies and Vault puts each one back where it was, so documents and links that use it work again.`}
        />
        <Body>
          <DropZone
            reading={reading}
            onDrop={handleDrop}
            onChooseFiles={() => fileInputRef.current?.click()}
            onChooseFolder={() => folderInputRef.current?.click()}
          />
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Files are matched by their exact size and name. A file that is still stored is never replaced, and each restored file is checked against the original before it is kept.
          </p>
          {pickers}
        </Body>
        <Footer>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </Footer>
      </>
    );
  }

  if (phase === "review") {
    const possibleCount = match.possible.length;
    return (
      <>
        <Header
          title="Review matches"
          description={[
            `${fileCount(match.matched.reduce((total, entry) => total + entry.assets.length, 0))} matched`,
            possibleCount > 0 ? `${possibleCount.toLocaleString("en-US")} possible` : null,
            match.unmatchedAssets.length > 0 ? `${fileCount(match.unmatchedAssets.length)} still unmatched` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <Body onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}>
          {notice ? (
            <p className="mb-3 rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground" role="status">
              {notice}
            </p>
          ) : null}

          {match.matched.length > 0 ? (
            <Section title="Matched" hint="Same size and name. Untick any you don't want restored.">
              <ul className="grid gap-0.5">
                {match.matched.map((entry) => {
                  const key = entryKey(entry);
                  return (
                    <li key={key}>
                      <MatchRow
                        entry={entry}
                        checked={!unticked.has(key)}
                        onChange={(checked) =>
                          setUnticked((current) => {
                            const next = new Set(current);
                            if (checked) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {possibleCount > 0 ? (
            <Section
              title="Possible matches"
              hint="Same size, different name. Tick one only if you are sure it is the same file."
            >
              <ul className="grid gap-2">
                {match.possible.map((entry) => (
                  <li key={entry.asset.id} className="rounded-md border border-border/60 px-3 py-2">
                    <AssetLine asset={entry.asset} />
                    <div className="mt-1.5 grid gap-1">
                      {entry.files.map((file) => {
                        const isChosen = chosen.get(entry.asset.id) === file;
                        return (
                          <label key={fileKey(file)} className="flex min-w-0 cursor-pointer items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              checked={isChosen}
                              onChange={(event) =>
                                setChosen((current) => {
                                  const next = new Map(current);
                                  if (event.target.checked) next.set(entry.asset.id, file);
                                  else next.delete(entry.asset.id);
                                  return next;
                                })
                              }
                              className="size-3.5 shrink-0 cursor-pointer accent-foreground"
                            />
                            <span className="min-w-0 truncate">
                              Use <span className="font-medium">{file.name}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {match.matched.length === 0 && possibleCount === 0 ? (
            <div className="grid place-items-center gap-2 rounded-lg border border-dashed border-border px-4 py-8 text-center">
              <FileQuestion className="size-6 text-muted-foreground" />
              <p className="font-medium">None of these files match a missing one</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                A match needs the exact same size and name as the original. Try another folder.
              </p>
            </div>
          ) : null}

          <MissingDetails assets={match.unmatchedAssets} title="Still unmatched" />

          {match.unmatchedFiles.length > 0 ? (
            <details className="mt-3 rounded-md border border-border/60 px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                {`${fileCount(match.unmatchedFiles.length)} you added didn't match anything`}
              </summary>
              <ul className="mt-2 grid max-h-40 gap-0.5 overflow-y-auto text-xs text-muted-foreground">
                {match.unmatchedFiles.map((file) => (
                  <li key={fileKey(file)} className="flex min-w-0 gap-2">
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <span className="shrink-0 tabular-nums">{formatBytes(file.size)}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {pickers}
        </Body>
        <Footer>
          <div className="flex flex-wrap gap-2 sm:mr-auto">
            <Button type="button" variant="ghost" size="sm" onClick={() => fileInputRef.current?.click()}>
              <Upload data-icon="inline-start" />
              Add files
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => folderInputRef.current?.click()}>
              <FolderOpen data-icon="inline-start" />
              Add a folder
            </Button>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled={selected.length === 0} onClick={() => void run()}>
              Restore {fileCount(selected.length)}
            </Button>
          </div>
        </Footer>
      </>
    );
  }

  if (phase === "running") {
    const total = jobs.reduce((sum, job) => sum + job.file.size, 0);
    const loaded = jobs.reduce((sum, job) => sum + (job.status === "done" ? job.file.size : job.loaded), 0);
    const finished = jobs.filter((job) => job.status === "done" || job.status === "error").length;
    const percent = total > 0 ? Math.floor((loaded / total) * 100) : 0;
    return (
      <>
        <Header title={`Restoring ${fileCount(jobs.length)}`} description="Keep this window open until it finishes." />
        <Body>
          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between text-xs text-muted-foreground" aria-live="polite">
              <span>
                {finished.toLocaleString("en-US")} of {jobs.length.toLocaleString("en-US")} done
              </span>
              <span className="tabular-nums">{percent}%</span>
            </div>
            <ProgressBar percent={percent} label="Overall restore progress" />
          </div>
          <ul className="mt-4 grid gap-1" aria-label="Files being restored">
            {jobs.map((job) => (
              <JobRow key={job.key} job={job} />
            ))}
          </ul>
        </Body>
        <Footer>
          <p className="text-xs text-muted-foreground sm:mr-auto">Closing asks before it stops.</p>
        </Footer>
      </>
    );
  }

  // Done.
  const result = summary ?? { restored: 0, failed: [], cancelled: 0, stillMissing: [] };
  const line = [
    `${result.restored.toLocaleString("en-US")} restored`,
    result.failed.length > 0 ? `${result.failed.length.toLocaleString("en-US")} failed` : null,
    `${result.stillMissing.length.toLocaleString("en-US")} still missing`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <Header
        title={result.stillMissing.length === 0 ? "Everything is back" : "Restore finished"}
        description={line}
      />
      <Body>
        {result.restored > 0 ? (
          <p className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>
              {fileCount(result.restored)} {result.restored === 1 ? "is" : "are"} back in place. Thumbnails are made again in the background.
            </span>
          </p>
        ) : null}

        {result.failed.length > 0 ? (
          <Section title="Not restored">
            <ul className="grid gap-1">
              {result.failed.map((entry) => (
                <li key={entry.asset.id} className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2">
                  <AssetLine asset={entry.asset} />
                  <p className="mt-0.5 text-xs text-destructive">{entry.error}</p>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        {result.stillMissing.length > 0 ? (
          <Section
            title="Still missing"
            hint="Look for these in your backups, then restore them the same way. For a copy that was renamed or re-saved, select the file in the library and use Restore from a file in its Details panel."
          >
            <ul className="grid max-h-56 gap-0.5 overflow-y-auto rounded-md border border-border/60 p-1">
              {result.stillMissing.map((asset) => (
                <li key={asset.id} className="px-2 py-1">
                  <AssetLine asset={asset} />
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyWithToast(missingListText(result.stillMissing), "List")}
              >
                <Copy data-icon="inline-start" />
                Copy list
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadText(missingListText(result.stillMissing), "vault-missing-files.txt")}
              >
                <Download data-icon="inline-start" />
                Download list
              </Button>
            </div>
          </Section>
        ) : null}
      </Body>
      <Footer>
        <Button type="button" onClick={onClose} autoFocus>
          Done
        </Button>
      </Footer>
    </>
  );
}

function Header({ title, description }: { title: string; description: string }) {
  return (
    <DialogHeader className="border-b border-border/60 px-5 pb-3 pt-5">
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
    </DialogHeader>
  );
}

function Body({ children, ...props }: { children: ReactNode } & Pick<ComponentProps<"div">, "onDragOver" | "onDrop">) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4" {...props}>
      {children}
    </div>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return <DialogFooter className="border-t border-border/60 px-5 py-3">{children}</DialogFooter>;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mt-4 first:mt-0">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {hint ? <p className="mb-1.5 text-xs text-muted-foreground/80">{hint}</p> : <div className="mb-1.5" />}
      {children}
    </section>
  );
}

function DropZone({
  reading,
  onDrop,
  onChooseFiles,
  onChooseFolder,
}: {
  reading: boolean;
  onDrop: (event: DragEvent) => void;
  onChooseFiles: () => void;
  onChooseFolder: () => void;
}) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  return (
    <div
      onDragEnter={(event) => {
        event.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(event) => {
        depth.current = 0;
        setOver(false);
        onDrop(event);
      }}
      data-testid="restore-drop-zone"
      className={cn(
        "grid place-items-center gap-3 rounded-lg border-2 border-dashed px-4 py-10 text-center transition-colors",
        over ? "border-primary bg-primary/8" : "border-border bg-muted/30",
      )}
    >
      {reading ? (
        <Loader2 className="size-7 animate-spin text-muted-foreground" />
      ) : (
        <UploadCloud className="size-7 text-muted-foreground" />
      )}
      <div>
        <p className="font-medium">{reading ? "Reading files…" : "Drop files or folders here"}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">A whole backup folder is fine; only matching files are used.</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onChooseFiles} disabled={reading}>
          <Upload data-icon="inline-start" />
          Choose files
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onChooseFolder} disabled={reading}>
          <FolderOpen data-icon="inline-start" />
          Choose a folder
        </Button>
      </div>
    </div>
  );
}

function AssetLine({ asset }: { asset: MissingAsset }) {
  return (
    <span className="block min-w-0">
      <span className="block truncate text-sm font-medium" title={asset.displayName}>
        {asset.displayName}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {formatBytes(asset.sizeBytes)} · {asset.folderPath ?? "All files"}
        {asset.status === "trashed" ? " · in the Bin" : ""}
      </span>
    </span>
  );
}

function MatchRow({
  entry,
  checked,
  onChange,
}: {
  entry: RestoreMatch<File>;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const [first, ...rest] = entry.assets;
  const places = [...new Set(entry.assets.map((asset) => asset.folderPath ?? "All files"))];
  return (
    <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 hover:bg-muted/50">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 size-3.5 shrink-0 cursor-pointer accent-foreground"
      />
      <span className="block min-w-0 flex-1">
        <span className="block truncate text-sm font-medium" title={first.displayName}>
          {first.displayName}
          {rest.length > 0 ? <span className="font-normal text-muted-foreground"> · {entry.assets.length} copies</span> : null}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {formatBytes(first.sizeBytes)} · {places.join(", ")}
          {entry.assets.some((asset) => asset.status === "trashed") ? " · in the Bin" : ""}
          {entry.file.name !== first.displayName ? ` · from ${entry.file.name}` : ""}
        </span>
      </span>
    </label>
  );
}

function MissingDetails({ assets, title }: { assets: MissingAsset[]; title: string }) {
  if (assets.length === 0) return null;
  return (
    <details className="mt-3 rounded-md border border-border/60 px-3 py-2">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
        {`${title}: ${fileCount(assets.length)}`}
      </summary>
      <ul className="mt-2 grid max-h-48 gap-1 overflow-y-auto">
        {assets.map((asset) => (
          <li key={asset.id}>
            <AssetLine asset={asset} />
          </li>
        ))}
      </ul>
    </details>
  );
}

function JobRow({ job }: { job: Job }) {
  const percent = job.status === "done" ? 100 : job.file.size > 0 ? Math.floor((job.loaded / job.file.size) * 100) : 0;
  const active = job.status === "uploading" || job.status === "finishing";
  return (
    <li className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 rounded-md px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <JobIcon status={job.status} />
        <span className="min-w-0 flex-1 truncate text-sm" title={job.asset.displayName}>
          {job.asset.displayName}
        </span>
        <span className={cn("shrink-0 text-xs tabular-nums", job.status === "error" ? "text-destructive" : "text-muted-foreground")}>
          {job.status === "queued"
            ? "Waiting"
            : job.status === "finishing"
              ? "Checking…"
              : job.status === "done"
                ? "Restored"
                : job.status === "cancelled"
                  ? "Stopped"
                  : job.status === "error"
                    ? "Failed"
                    : `${percent}%`}
        </span>
      </div>
      {active ? <ProgressBar percent={job.status === "finishing" ? 100 : percent} label={`Restoring ${job.asset.displayName}`} thin /> : null}
      {job.error ? <p className="truncate pl-6 text-xs text-destructive" title={job.error}>{job.error}</p> : null}
    </li>
  );
}

function JobIcon({ status }: { status: JobStatus }) {
  if (status === "done") return <CheckCircle2 className="size-4 shrink-0 text-primary" />;
  if (status === "error") return <AlertCircle className="size-4 shrink-0 text-destructive" />;
  if (status === "cancelled") return <X className="size-4 shrink-0 text-muted-foreground" />;
  if (status === "queued") return <Upload className="size-4 shrink-0 text-muted-foreground" />;
  return <Loader2 className="size-4 shrink-0 animate-spin text-primary" />;
}

function ProgressBar({ percent, label, thin = false }: { percent: number; label: string; thin?: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn("w-full overflow-hidden rounded-full bg-muted", thin ? "h-1" : "h-1.5")}
    >
      <div className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out" style={{ width: `${percent}%` }} />
    </div>
  );
}

function entryKey(entry: RestoreMatch<File>) {
  return entry.assets.map((asset) => asset.id).join(",");
}

function fileKey(file: File) {
  return `${file.webkitRelativePath || file.name}|${file.size}|${file.lastModified}`;
}

function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
