"use client";

import { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";

import { LinkMenuEnd, RoleChoices, ShareLinkRow, type RoleDetails } from "@/components/share/ShareParts";
import { SharePeople, type SharePerson } from "@/components/share/SharePeople";
import { useCopyLink } from "@/components/share/useCopyLink";
import { dispatchAssetsChanged } from "@/lib/asset-events";
import { useLiveFriends } from "@/lib/live/friends";
import { showWorkspaceToast } from "@/lib/workspace-toast";
import type { FolderSharing } from "@/server/asset-folder-sharing";

/**
 * Who a folder is shared with and its invite link (docs/39). Every change
 * saves as it is made; the server answers with the new state.
 */
export function useFolderSharing(folderId: string) {
  const [sharing, setSharing] = useState<FolderSharing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/assets/folders/${folderId}`;

  useEffect(() => {
    let cancelled = false;
    void fetch(`${base}/people`)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return (await response.json()) as FolderSharing;
      })
      .then((loaded) => {
        if (!cancelled) setSharing(loaded);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load who has access.");
      });
    return () => {
      cancelled = true;
    };
  }, [base]);

  /** Resolves to the new state, or null after showing what went wrong. */
  async function call(path: string, method: "POST" | "DELETE", body?: object) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = (await response.json().catch(() => null)) as (FolderSharing & { error?: string }) | null;
      if (!response.ok || !payload) throw new Error(payload?.error ?? "Something went wrong.");
      setSharing(payload);
      dispatchAssetsChanged();
      return payload;
    } catch (callError) {
      setError(callError instanceof Error ? callError.message : "Something went wrong.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  return { sharing, busy, error, call };
}

type FolderSharingState = ReturnType<typeof useFolderSharing>;

const ROLES: RoleDetails = {
  editor: "Add, organize and bin files. Uses your storage.",
  viewer: "See and download everything.",
};

/** Add someone, and the people already in. */
export function FolderPeople({ state: { sharing, busy, error, call } }: { state: FolderSharingState }) {
  const friends = useLiveFriends();

  async function remove(person: SharePerson) {
    const hadLink = Boolean(sharing?.joinLink);
    if (await call(`/people?userId=${person.userId}`, "DELETE")) {
      showWorkspaceToast({
        message: hadLink
          ? `${person.name} was removed, and the invite link was replaced so they can't rejoin.`
          : `${person.name} was removed.`,
        durationMs: 4000,
      });
    }
  }

  return (
    <SharePeople
      people={(sharing?.members ?? []).map((member) => ({
        ...member,
        detail: member.username ? `@${member.username}` : null,
      }))}
      friends={friends}
      roles={ROLES}
      defaultRole="editor"
      busy={busy}
      ready={sharing !== null}
      error={error}
      onInvite={async (who, role) => (await call("/people", "POST", { ...who, role })) !== null}
      onRoleChange={(person, role) => void call("/people", "POST", { userId: person.userId, role })}
      onRemove={(person) => void remove(person)}
    />
  );
}

/** The link that lets people add themselves. */
export function InviteLinkRow({ state: { sharing, busy, call } }: { state: FolderSharingState }) {
  const { copied, copy } = useCopyLink();
  const link = sharing?.joinLink ?? null;

  async function save(body: object) {
    const next = await call("/join-link", "POST", body);
    if (next?.joinLink) await copy(next.joinLink.path, { automatic: true });
  }

  return (
    <ShareLinkRow
      icon={UserPlus}
      name="Invite link"
      detail={
        link
          ? `Anyone signed in can join and ${link.role === "editor" ? "edit" : "view"}.`
          : "Friends sign in and join the folder."
      }
      on={link !== null}
      disabled={busy || !sharing}
      copied={copied}
      onCreate={() => void save({ role: "editor" })}
      onCopy={() => link && void copy(link.path)}
      menu={
        link ? (
          <>
            <RoleChoices role={link.role} roles={ROLES} onChange={(role) => void call("/join-link", "POST", { role })} />
            <LinkMenuEnd
              onReplace={() => void save({ replace: true })}
              onTurnOff={() => void call("/join-link", "DELETE")}
            />
          </>
        ) : null
      }
    />
  );
}
