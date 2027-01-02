"use client";

import { useEffect, useRef, useState } from "react";
import { Link2, Share2 } from "lucide-react";

import {
  ChoiceText,
  LinkMenuEnd,
  ShareLinkRow,
  type RoleDetails,
  type ShareRole,
} from "@/components/share/ShareParts";
import { SharePeople, type SharePerson } from "@/components/share/SharePeople";
import { useCopyLink } from "@/components/share/useCopyLink";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import { consumePendingDocumentCommand, subscribeToDocumentCommand } from "@/lib/document-command-events";
import { useLiveFriends, type LiveFriend } from "@/lib/live/friends";
import {
  removeCollaboratorAction,
  shareDocumentAction,
  updateCollaboratorRoleAction,
  updateDocumentShareLinkAction,
} from "@/server/documents";

type Collaborator = {
  userId: string;
  name: string | null;
  email: string | null;
  image?: string | null;
  role: "owner" | ShareRole;
};

type FolderCollaborator = {
  userId: string;
  name: string | null;
  email: string | null;
  image?: string | null;
  role: ShareRole;
  folderName: string;
};

type ActiveShareLink = {
  id: string;
  scope: "anyone" | "members";
  role: ShareRole;
} | null;

const ROLES: RoleDetails = {
  editor: "Read and change this document.",
  viewer: "Read this document.",
};

const LINK_MODES = [
  {
    id: "anyone-viewer",
    label: "Anyone can view",
    detail: "No account needed.",
    row: "Anyone can view, no account needed.",
  },
  {
    id: "members-viewer",
    label: "Only signed-in people can view",
    detail: "They need a Vault account.",
    row: "Only signed-in people can view.",
  },
  {
    // Reading an edit link needs no account (docs/04 §"Supported link modes").
    id: "members-editor",
    label: "Signed-in people can edit",
    detail: "Everyone else with the link can view.",
    row: "Signed-in people can edit, anyone can view.",
  },
] as const;

type LinkMode = (typeof LINK_MODES)[number]["id"];

const nameOf = (person: { name: string | null; email: string | null }) =>
  person.name ?? person.email ?? "Unnamed user";

/**
 * "Share" for a document: people with a role, people who have it through a
 * folder, and one link. Changes save as they are made; the page re-renders with
 * the new state.
 */
export function DocumentShareDialog({
  documentId,
  collaborators,
  folderCollaborators = [],
  friends,
  activeShareLink,
}: {
  documentId: string;
  collaborators: Collaborator[];
  folderCollaborators?: FolderCollaborator[];
  friends: LiveFriend[];
  activeShareLink: ActiveShareLink;
}) {
  // Live: a friendship accepted or ended elsewhere reaches the open picker.
  const liveFriends = useLiveFriends(friends);
  const popupRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Opened directly by the `/share` command palette action, including the case
  // where this dialog was just mounted by revealing the context panel.
  useEffect(() => {
    const reveal = () => setOpen(true);

    if (consumePendingDocumentCommand(["open-share"])) {
      reveal();
    }

    return subscribeToDocumentCommand((type) => {
      if (type === "open-share") {
        reveal();
      }
    });
  }, []);

  /** Runs one change; resolves to whether it worked, after showing why not. */
  async function save(
    action: (form: FormData) => Promise<{ error: string | null } | void>,
    fields: Record<string, string>,
  ) {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      for (const [name, value] of Object.entries({ documentId, ...fields })) form.set(name, value);
      const result = await action(form);
      if (result?.error) {
        setError(result.error);
        return false;
      }
      return true;
    } catch {
      setError("Something went wrong. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const people: SharePerson[] = [
    ...collaborators.flatMap((person) =>
      person.role === "owner"
        ? []
        : [{ ...person, role: person.role, name: nameOf(person), detail: person.name ? person.email : null }],
    ),
    ...folderCollaborators.map((person) => ({
      ...person,
      name: nameOf(person),
      through: `Through folder “${person.folderName}”`,
    })),
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" variant="outline" />}>
        <Share2 className="size-4" />
        Share
      </DialogTrigger>
      {/* Focus and scrolling as in the media Share dialog (`ShareLinkDialog`). */}
      <DialogContent
        ref={popupRef}
        initialFocus={popupRef}
        className="grid-cols-[minmax(0,1fr)] gap-5 [@media(max-height:34rem)]:max-h-[94dvh] [@media(max-height:34rem)]:overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>Share document</DialogTitle>
        </DialogHeader>
        <SharePeople
          people={people}
          friends={liveFriends}
          roles={ROLES}
          defaultRole="viewer"
          busy={busy}
          error={error}
          onInvite={(who, role) => save(shareDocumentAction, { ...who, role })}
          onRoleChange={(person, role) => void save(updateCollaboratorRoleAction, { userId: person.userId, role })}
          onRemove={(person) => void save(removeCollaboratorAction, { userId: person.userId })}
        />
        <section aria-label="Link" className="border-t border-border/60 pt-5">
          <DocumentLinkRow
            link={activeShareLink}
            busy={busy}
            onModeChange={(mode) => save(updateDocumentShareLinkAction, { mode })}
          />
        </section>
      </DialogContent>
    </Dialog>
  );
}

function DocumentLinkRow({
  link,
  busy,
  onModeChange,
}: {
  link: ActiveShareLink;
  busy: boolean;
  onModeChange: (mode: LinkMode | "off") => Promise<boolean>;
}) {
  const { copied, copy } = useCopyLink();
  const mode = link ? LINK_MODES.find(({ id }) => id === `${link.scope}-${link.role}`) : undefined;

  return (
    <ShareLinkRow
      icon={Link2}
      name="Share link"
      // While off, this is what Create makes.
      detail={(mode ?? LINK_MODES[0]).row}
      on={link !== null}
      disabled={busy}
      copied={copied}
      onCreate={() => void onModeChange("anyone-viewer")}
      onCopy={() => link && void copy(`/share/${link.id}`)}
      menu={
        <>
          <DropdownMenuRadioGroup
            value={mode?.id ?? null}
            onValueChange={(next: LinkMode) => {
              if (next !== mode?.id) void onModeChange(next);
            }}
          >
            {LINK_MODES.map(({ id, label, detail }) => (
              <DropdownMenuRadioItem key={id} value={id} closeOnClick className="py-1.5">
                <ChoiceText label={label} detail={detail} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <LinkMenuEnd onTurnOff={() => void onModeChange("off")} />
        </>
      }
    />
  );
}
