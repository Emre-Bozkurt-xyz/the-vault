"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { FileText } from "lucide-react";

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
import { navigateFromOverlay } from "@/components/ui/use-close-on-back";
import { FolderPicker, type FolderPickerGroup } from "@/components/workspace/FolderPicker";
import { dispatchWorkspaceDocumentChanged } from "@/components/workspace/workspace-events";
import type {
  WorkspaceDocumentItem,
  WorkspaceFolderItem,
  WorkspaceSharedFolderItem,
} from "@/components/workspace/workspace-types";
import {
  BUILT_IN_TEMPLATES,
  fillTemplate,
  isTemplatesFolderName,
  localTemplateContext,
  type BuiltInTemplate,
} from "@/lib/document-templates";
import { findFolderTemplate, isFolderTemplateDocument } from "@/lib/folder-templates";
import { handOffNewDocumentCaret } from "@/lib/new-document-caret";
import { subscribeToNewDocumentRequests } from "@/lib/new-document-events";
import { localTimestampOf } from "@/lib/template-macros";
import { cn } from "@/lib/utils";
import { showWorkspaceToast } from "@/lib/workspace-toast";
import type { SkeletonRow, TemplateSkeleton } from "@/lib/template-skeleton";
import { createDocumentFromTemplateAction } from "@/server/documents";
import { templateSkeletonsAction } from "@/server/template-previews";

type TemplateChoice =
  | { kind: "builtin"; template: BuiltInTemplate }
  | { kind: "document"; doc: WorkspaceDocumentItem }
  /** The chosen folder's template (its own `.template` or an ancestor's). */
  | { kind: "folder"; doc: WorkspaceDocumentItem; folderName: string };

const choiceId = (choice: TemplateChoice) => (choice.kind === "builtin" ? choice.template.id : `doc:${choice.doc.id}`);

const blankChoice: TemplateChoice = { kind: "builtin", template: BUILT_IN_TEMPLATES[0] };

/**
 * "New document": pick a template (built-in, one of yours: any document in a
 * folder named "Templates", or the folder's own: a `.template` in the chosen
 * folder or above it), name it and choose its folder: one of the user's own,
 * or one shared with them as an editor. Opened through `openNewDocumentDialog`
 * from every "New document" entry point.
 */
export function NewDocumentDialog({
  folders,
  documents,
  sharedFolders,
  sharedDocuments,
}: {
  folders: WorkspaceFolderItem[];
  documents: WorkspaceDocumentItem[];
  /** Folders shared with the user (any role), with their subfolders. */
  sharedFolders: WorkspaceSharedFolderItem[];
  /** Documents shared with the user, among them those in shared folders. */
  sharedDocuments: WorkspaceDocumentItem[];
}) {
  const [request, setRequest] = useState<{ folderId: string | null; key: number } | null>(null);
  // Set when the new document's editor will take focus (a `{{cursor}}`).
  const keepFocusRef = useRef(false);

  useEffect(
    () =>
      subscribeToNewDocumentRequests((next) => {
        keepFocusRef.current = false;
        setRequest({ folderId: next.folderId ?? null, key: Date.now() });
      }),
    [],
  );

  return (
    <Dialog open={request !== null} onOpenChange={(open) => (open ? null : setRequest(null))}>
      <DialogContent className="sm:max-w-2xl" finalFocus={() => !keepFocusRef.current}>
        {request ? (
          <NewDocumentForm
            key={request.key}
            initialFolderId={request.folderId}
            folders={folders}
            documents={documents}
            sharedFolders={sharedFolders}
            sharedDocuments={sharedDocuments}
            onDone={(options) => {
              keepFocusRef.current = options?.keepFocus ?? false;
              setRequest(null);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function NewDocumentForm({
  initialFolderId,
  folders,
  documents,
  sharedFolders,
  sharedDocuments,
  onDone,
}: {
  initialFolderId: string | null;
  folders: WorkspaceFolderItem[];
  documents: WorkspaceDocumentItem[];
  sharedFolders: WorkspaceSharedFolderItem[];
  sharedDocuments: WorkspaceDocumentItem[];
  /** `keepFocus`: leave focus alone on close; the new document's editor takes it. */
  onDone: (options?: { keepFocus: boolean }) => void;
}) {
  const router = useRouter();
  // Where the document can be filed: the user's own folders, and shared
  // folders they edit (the server checks again, `canEditFolderContents`).
  const folderGroups = useMemo<FolderPickerGroup[]>(() => {
    const own = new Set(folders.map((folder) => folder.id));
    const editable = sharedFolders.filter((folder) => folder.role === "editor" && !own.has(folder.id));
    return [
      { id: "own", folders },
      ...(editable.length > 0 ? [{ id: "shared", label: "Shared with me", folders: editable }] : []),
    ];
  }, [folders, sharedFolders]);
  // What a folder template is looked up in: every folder the user can see and
  // every document they can read. The walk up ends at the first folder they
  // cannot see, as on the server (`resolveFolderTemplateForUser`).
  const visibleFolders = useMemo(() => {
    const own = new Set(folders.map((folder) => folder.id));
    return [...folders, ...sharedFolders.filter((folder) => !own.has(folder.id))];
  }, [folders, sharedFolders]);
  const readableDocuments = useMemo(() => [...documents, ...sharedDocuments], [documents, sharedDocuments]);
  const yourTemplates = useMemo(() => {
    const templateFolders = new Set(folders.filter((folder) => isTemplatesFolderName(folder.name)).map((folder) => folder.id));
    return documents
      .filter((doc) => doc.folderId && templateFolders.has(doc.folderId) && !isFolderTemplateDocument(doc))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [documents, folders]);
  const choices: TemplateChoice[] = [
    ...BUILT_IN_TEMPLATES.map((template) => ({ kind: "builtin" as const, template })),
    ...yourTemplates.map((doc) => ({ kind: "document" as const, doc })),
  ];

  // Null: no folder. Only a folder the user can file into is honoured.
  const [folderId, setFolderId] = useState<string | null>(() =>
    initialFolderId && folderGroups.some((group) => group.folders.some((f) => f.id === initialFolderId))
      ? initialFolderId
      : null,
  );
  const folderChoice = useMemo<TemplateChoice | null>(() => {
    const match = findFolderTemplate(visibleFolders, readableDocuments, folderId);
    return match ? { kind: "folder", doc: match.document, folderName: match.folder.name } : null;
  }, [folderId, readableDocuments, visibleFolders]);
  // Null until the user picks a card: the selection then follows the Folder
  // dropdown (its template, else Blank). A picked folder template that no
  // longer applies to the chosen folder gives way to following again.
  const [picked, setPicked] = useState<TemplateChoice | null>(null);
  const pickedStillApplies =
    picked !== null && (picked.kind !== "folder" || (folderChoice !== null && choiceId(folderChoice) === choiceId(picked)));
  const selected = pickedStillApplies ? picked : (folderChoice ?? blankChoice);

  // Thumbnails for the folder template and "Your templates": fetched once per
  // document id as shapes (never text), through a permission-checked action.
  // Until one arrives the card keeps its generic thumbnail.
  const [skeletons, setSkeletons] = useState<Record<string, TemplateSkeleton>>({});
  const requestedRef = useRef(new Set<string>());
  const wantedIds = [...(folderChoice && folderChoice.kind === "folder" ? [folderChoice.doc.id] : []), ...yourTemplates.map((doc) => doc.id)]
    .slice(0, 60)
    .filter((id, index, all) => all.indexOf(id) === index);
  const wantedKey = wantedIds.join(",");
  useEffect(() => {
    const requested = requestedRef.current;
    const missing = (wantedKey ? wantedKey.split(",") : []).filter((id) => !requested.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => requested.add(id));
    let settled = false;
    let cancelled = false;
    templateSkeletonsAction(missing)
      .then((next) => {
        settled = true;
        if (!cancelled) setSkeletons((current) => ({ ...current, ...next }));
      })
      .catch(() => {
        settled = true;
      });
    return () => {
      cancelled = true;
      // Superseded before it answered: let the next run ask again.
      if (!settled) missing.forEach((id) => requested.delete(id));
    };
  }, [wantedKey]);

  // The title follows the selection until the user types one.
  const [title, setTitle] = useState(() => suggestedTitle(selected));
  const [titleFor, setTitleFor] = useState(() => choiceId(selected));
  const [titleEdited, setTitleEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  if (!titleEdited && titleFor !== choiceId(selected)) {
    setTitleFor(choiceId(selected));
    setTitle(suggestedTitle(selected));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const created = await createDocumentFromTemplateAction({
      title: title.trim(),
      folderId,
      template: choiceId(selected),
      now: localTimestampOf(new Date()),
    }).catch(() => null);
    if (!created) {
      setSaving(false);
      showWorkspaceToast({ message: "Couldn't create the document.", tone: "error" });
      return;
    }
    const href = `/docs/${created.id}`;
    dispatchWorkspaceDocumentChanged({
      id: created.id,
      title: created.title,
      href,
      folderId: created.folderId,
      role: "owner",
      visibility: "private",
      updatedAt: created.updatedAt,
    });
    // The template's `{{cursor}}`: the editor that opens it places the caret
    // there, so the dialog must not hand focus back to what opened it.
    if (created.caret) handOffNewDocumentCaret(created.id, created.caret);
    navigateFromOverlay(() => router.push(href));
    onDone({ keepFocus: created.caret !== null });
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>New document</DialogTitle>
        <DialogDescription>
          Start from a template, or blank. Your own templates are the documents in a folder named “Templates”. A
          document named “.template” is where new documents in its folder start.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
        <label className="grid gap-1.5 text-sm">
          <span className="text-xs font-medium text-muted-foreground">Title</span>
          <Input
            autoFocus
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setTitleEdited(true);
            }}
            placeholder="Untitled document"
            maxLength={200}
            aria-label="Title"
          />
        </label>
        <div className="grid gap-1.5 text-sm">
          <span aria-hidden className="text-xs font-medium text-muted-foreground">
            Folder
          </span>
          <FolderPicker
            ariaLabel="Folder"
            groups={folderGroups}
            value={folderId}
            onChange={setFolderId}
            rootOption={{ label: "No folder" }}
          />
        </div>
      </div>

      <div className="grid max-h-[50vh] gap-3 overflow-y-auto pr-1">
        {folderChoice ? (
          <TemplateGrid label="From this folder" choices={[folderChoice]} selected={selected} skeletons={skeletons} onChoose={setPicked} />
        ) : null}
        <TemplateGrid label="Templates" choices={choices.filter((c) => c.kind === "builtin")} selected={selected} skeletons={skeletons} onChoose={setPicked} />
        {yourTemplates.length > 0 ? (
          <TemplateGrid
            label="Your templates"
            choices={choices.filter((c) => c.kind === "document")}
            selected={selected}
            skeletons={skeletons}
            onChoose={setPicked}
          />
        ) : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onDone()}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Creating…" : "Create"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function TemplateGrid({
  label,
  choices,
  selected,
  skeletons,
  onChoose,
}: {
  label: string;
  choices: TemplateChoice[];
  selected: TemplateChoice;
  skeletons: Record<string, TemplateSkeleton>;
  onChoose: (choice: TemplateChoice) => void;
}) {
  return (
    <div className="grid gap-2" role="radiogroup" aria-label={label}>
      <p className="text-[0.66rem] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {choices.map((choice) => {
          const on = choiceId(choice) === choiceId(selected);
          const name =
            choice.kind === "builtin"
              ? choice.template.name
              : choice.kind === "folder"
                ? `${choice.folderName} template`
                : choice.doc.title || "Untitled template";
          const description =
            choice.kind === "builtin"
              ? choice.template.description
              : choice.kind === "folder"
                ? "From folder template"
                : "Your template";
          return (
            <button
              key={choiceId(choice)}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChoose(choice)}
              className={cn(
                "grid gap-2 rounded-lg border bg-background p-2.5 text-left transition hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                on ? "border-foreground ring-1 ring-foreground" : "border-border",
              )}
            >
              <TemplateThumbnail
                kind={choice.kind === "builtin" ? choice.template.preview : "lines"}
                skeleton={choice.kind === "builtin" ? undefined : skeletons[choice.doc.id]}
              />
              <span className="grid gap-0.5">
                <span className="truncate text-sm font-medium">{name}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{description}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const skeletonWidths = { 1: "30%", 2: "50%", 3: "75%", 4: "95%" } as const;

function SkeletonRowView({ row }: { row: SkeletonRow }) {
  const bar = (
    <span
      className={cn("rounded-full", row.type === "heading" ? "h-1.5 bg-muted-foreground/45" : "h-1 bg-muted-foreground/25")}
      style={{ width: skeletonWidths[row.width] }}
    />
  );
  return (
    <span className="flex shrink-0 items-center gap-1">
      {row.type === "checkbox" ? <span className="size-1.5 shrink-0 rounded-[2px] border border-muted-foreground/50" /> : null}
      {row.type === "bullet" ? <span className="size-1 shrink-0 rounded-full bg-muted-foreground/40" /> : null}
      {row.type === "quote" ? <span className="h-1.5 w-0.5 shrink-0 rounded-full bg-muted-foreground/40" /> : null}
      {bar}
    </span>
  );
}

/**
 * The card's picture. Built-in templates pass their hand-picked `kind`; folder
 * and "Your templates" cards pass the `skeleton` fetched for them (shapes only)
 * and show the generic lines until it arrives. The box height never changes.
 */
function TemplateThumbnail({ kind, skeleton }: { kind: BuiltInTemplate["preview"]; skeleton?: TemplateSkeleton }) {
  const shape = skeleton ?? null;
  const columns = shape?.kind === "columns" ? shape.count : kind === "columns" ? 3 : 0;
  return (
    <span aria-hidden="true" className="flex h-14 flex-col gap-1.5 overflow-hidden rounded-md border border-border/70 bg-muted/40 p-2">
      {shape?.kind === "rows" ? (
        <span className="flex flex-col gap-1">
          {shape.rows.map((row, i) => (
            <SkeletonRowView key={i} row={row} />
          ))}
        </span>
      ) : kind === "blank" || shape?.kind === "blank" ? (
        <FileText className="m-auto size-5 text-muted-foreground/60" />
      ) : columns > 0 ? (
        <span className="flex h-full gap-1">
          {Array.from({ length: columns }, (_, i) => (
            <span key={i} className="flex-1 rounded-sm bg-muted-foreground/15" />
          ))}
        </span>
      ) : (
        [0.6, 0.9, 0.75, 0.5].map((width, i) => (
          <span key={i} className="flex items-center gap-1">
            {kind === "checklist" ? <span className="size-1.5 shrink-0 rounded-[2px] border border-muted-foreground/50" /> : null}
            <span className="h-1 rounded-full bg-muted-foreground/25" style={{ width: `${width * 100}%` }} />
          </span>
        ))
      )}
    </span>
  );
}

function suggestedTitle(choice: TemplateChoice): string {
  // A folder template's own title is ".template"; never suggest that.
  if (choice.kind === "folder") return "Untitled document";
  if (choice.kind === "document") return choice.doc.title;
  return fillTemplate(choice.template.defaultTitle, localTemplateContext(new Date()));
}
