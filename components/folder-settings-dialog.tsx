"use client";

import { useEffect, useState, useTransition } from "react";
import { FolderOpen, Tags, Users } from "lucide-react";

import { InheritedTagList } from "@/components/inherited-tag-list";
import type { RoleDetails, ShareRole } from "@/components/share/ShareParts";
import { SharePeople, type SharePerson } from "@/components/share/SharePeople";
import { TagAutocompleteInput } from "@/components/tag-autocomplete-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatTagInput } from "@/lib/content-metadata";
import { useLiveFriends } from "@/lib/live/friends";
import { cn } from "@/lib/utils";
import {
  getFolderSettingsData,
  removeFolderCollaboratorAction,
  shareFolderAction,
  updateFolderCollaboratorRoleAction,
  updateFolderDefaultTagsAction,
} from "@/server/folders";

type FolderSettingsData = NonNullable<
  Awaited<ReturnType<typeof getFolderSettingsData>>
>;

type SettingsSection = "tags" | "sharing";

const ROLES: RoleDetails = {
  editor: "Read and change everything inside.",
  viewer: "Read everything inside.",
};

const sections: { id: SettingsSection; label: string; icon: typeof Tags }[] = [
  { id: "tags", label: "Default tags", icon: Tags },
  { id: "sharing", label: "Sharing", icon: Users },
];

/**
 * Per-folder settings. Sharing lives here rather than in its own dialog because
 * both answer the same question — what does this folder impose on everything
 * inside it — and splitting them left the folder menu with two near-identical
 * entries.
 *
 * `initialSection` is only which tab opens focused; the dialog is the single
 * destination either way.
 */
export function FolderSettingsDialog({
  folder,
  initialSection = "tags",
  onClose,
}: {
  folder: { id: string; name: string } | null;
  initialSection?: SettingsSection;
  onClose: () => void;
}) {
  const [data, setData] = useState<FolderSettingsData | null>(null);
  // The tab the user clicked, remembered per folder. Stored this way rather
  // than reset from an effect so opening the dialog on a different folder falls
  // straight back to that caller's `initialSection` with no extra render.
  const [sectionChoice, setSectionChoice] = useState<{
    folderId: string;
    section: SettingsSection;
  } | null>(null);
  const [tagDraft, setTagDraft] = useState("");
  // Kept with its folder, so it never shows on the next one opened.
  const [shareError, setShareError] = useState<{ folderId: string; message: string } | null>(null);
  const [isPending, startTransition] = useTransition();
  const open = folder !== null;
  const isLoaded = Boolean(folder && data && data.folderId === folder.id);
  const section =
    sectionChoice && sectionChoice.folderId === folder?.id
      ? sectionChoice.section
      : initialSection;

  useEffect(() => {
    if (!folder) {
      return;
    }

    let cancelled = false;
    void getFolderSettingsData(folder.id).then((next) => {
      if (cancelled) {
        return;
      }

      setData(next ?? null);
      setTagDraft(formatTagInput(next?.defaultTags ?? []));
    });

    return () => {
      cancelled = true;
    };
  }, [folder]);

  function mutate(action: (fd: FormData) => Promise<unknown>, fd: FormData) {
    setShareError(null);
    startTransition(async () => {
      await action(fd);
      if (folder) {
        const next = await getFolderSettingsData(folder.id);
        setData(next ?? null);
        setTagDraft(formatTagInput(next?.defaultTags ?? []));
      }
    });
  }

  function commitTags(value: string) {
    if (!folder) {
      return;
    }

    const fd = new FormData();
    fd.set("folderId", folder.id);
    fd.set("tags", value);
    mutate(updateFolderDefaultTagsAction, fd);
  }

  // Live, like the document share picker: friendships changed elsewhere
  // reach the open dialog. Seeded from the dialog's own load once it is in.
  const friends = useLiveFriends(isLoaded ? data?.friends : undefined, { enabled: open });
  const people: SharePerson[] = (isLoaded && data ? data.collaborators : []).map((person) => ({
    ...person,
    name: person.name ?? person.email ?? "Unnamed user",
    detail: person.name ? person.email : null,
  }));

  function sharingForm(fields: Record<string, string>) {
    const fd = new FormData();
    for (const [name, value] of Object.entries({ folderId: folder?.id ?? "", ...fields })) fd.set(name, value);
    return fd;
  }

  async function invite(who: { userId: string } | { query: string }, role: ShareRole) {
    if (!folder) return false;
    setShareError(null);
    const result = await shareFolderAction(sharingForm({ ...who, role })).catch(() => ({
      error: "Something went wrong. Try again.",
    }));
    if (result.error) {
      setShareError({ folderId: folder.id, message: result.error });
      return false;
    }
    setData((await getFolderSettingsData(folder.id)) ?? null);
    return true;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[min(88dvh,42rem)] overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b border-border/60 px-5 pb-4 pt-5">
          <DialogTitle className="flex items-center gap-2">
            <FolderOpen className="size-4 text-muted-foreground" />
            Folder settings
          </DialogTitle>
          <DialogDescription>
            Settings for{" "}
            <span className="font-medium text-foreground">{folder?.name}</span>{" "}
            apply to every document inside it, subfolders included.
          </DialogDescription>
        </DialogHeader>

        <div
          role="tablist"
          aria-label="Folder settings sections"
          className="flex gap-1 border-b border-border/60 px-5 pt-3"
        >
          {sections.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              onClick={() =>
                folder && setSectionChoice({ folderId: folder.id, section: id })
              }
              className={cn(
                "-mb-px flex items-center gap-1.5 border-b-2 px-3 pb-2 text-sm transition",
                section === id
                  ? "border-foreground font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-[calc(min(88dvh,42rem)-8.5rem)] min-h-80 overflow-y-auto px-5 py-5">
          {section === "tags" ? (
            <section>
              <h3 className="text-sm font-semibold">Default tags</h3>
              <div className="mt-3 grid gap-1.5">
                <TagAutocompleteInput
                  value={tagDraft}
                  onChange={setTagDraft}
                  onCommit={commitTags}
                  placeholder="tag1 tag2 ..."
                  inputClassName="h-9 w-full rounded-md border border-border/70 bg-background px-3 font-mono text-sm outline-none transition focus:border-primary/60"
                />
                <span className="text-xs text-muted-foreground">
                  Separate tags with spaces. Use underscores for multi-word
                  tags. Saved when you leave the field.
                </span>
              </div>

              <div className="mt-6 border-t border-border/60 pt-5">
                <h3 className="text-sm font-semibold">Inherited from above</h3>
                <div className="mt-3">
                  {!isLoaded ? (
                    <p className="text-sm text-muted-foreground">Loading…</p>
                  ) : data && data.inheritedTags.length > 0 ? (
                    <InheritedTagList tags={data.inheritedTags} />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No parent folder adds tags here.
                    </p>
                  )}
                </div>
              </div>
            </section>
          ) : (
            <SharePeople
              people={people}
              friends={friends}
              roles={ROLES}
              defaultRole="viewer"
              busy={isPending}
              ready={isLoaded}
              error={shareError?.folderId === folder?.id ? shareError?.message : null}
              onInvite={invite}
              onRoleChange={(person, role) =>
                mutate(updateFolderCollaboratorRoleAction, sharingForm({ userId: person.userId, role }))
              }
              onRemove={(person) =>
                mutate(removeFolderCollaboratorAction, sharingForm({ userId: person.userId }))
              }
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
