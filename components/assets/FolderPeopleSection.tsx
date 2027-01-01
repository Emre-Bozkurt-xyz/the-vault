"use client";

import { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";

import { LinkMenuEnd, RoleChoices, RoleMenu, ShareLinkRow } from "@/components/assets/ShareDialogParts";
import { useCopyLink } from "@/components/assets/useCopyLink";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { UserSearchField } from "@/components/user-search-field";
import { dispatchAssetsChanged } from "@/lib/asset-events";
import type { SharedFolderRole } from "@/lib/asset-folders";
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

/** Add someone, and the people already in. */
export function FolderPeople({ state: { sharing, busy, error, call } }: { state: FolderSharingState }) {
  const friends = useLiveFriends();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<SharedFolderRole>("editor");
  // Remounts the search field after an invitation, which empties it.
  const [invited, setInvited] = useState(0);
  const members = sharing?.members ?? [];
  const memberIds = new Set(members.map((member) => member.userId));

  async function invite(form: FormData) {
    const userId = String(form.get("userId") ?? "");
    const typed = String(form.get("query") ?? "").trim();
    if (!userId && !typed) return;
    if (await call("/people", "POST", { ...(userId ? { userId } : { query: typed }), role })) {
      setInvited((current) => current + 1);
      setQuery("");
    }
  }

  async function remove(member: FolderSharing["members"][number]) {
    const hadLink = Boolean(sharing?.joinLink);
    if (await call(`/people?userId=${member.userId}`, "DELETE")) {
      showWorkspaceToast({
        message: hadLink
          ? `${member.name} was removed, and the invite link was replaced so they can't rejoin.`
          : `${member.name} was removed.`,
        durationMs: 4000,
      });
    }
  }

  return (
    <section aria-label="People" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void invite(new FormData(event.currentTarget));
        }}
      >
        <UserSearchField
          key={invited}
          placeholder="Add people by name or email"
          onQueryChange={setQuery}
          priorityUsers={friends
            .filter((friend) => !memberIds.has(friend.id))
            .map((friend) => ({
              id: friend.id,
              nickname: friend.name,
              username: friend.username ?? null,
              email: friend.email,
              image: friend.image ?? null,
              priorityLabel: "Friend",
            }))}
          required
        />
        {query.trim() ? (
          <div className="flex items-center justify-end gap-2">
            <RoleMenu label="Role" role={role} disabled={busy} onChange={setRole} />
            <Button type="submit" size="sm" disabled={busy || !sharing}>
              Invite
            </Button>
          </div>
        ) : null}
      </form>

      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {members.length > 0 ? (
        <ul aria-label="People with access" className="-mr-1 grid max-h-[38dvh] gap-3 overflow-y-auto pr-1">
          {members.map((member) => (
            <li key={member.userId} className="flex items-center gap-3">
              <Avatar className="size-8">
                <AvatarImage src={member.image ?? undefined} alt="" />
                <AvatarFallback>{member.name.slice(0, 1).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{member.name}</p>
                {member.username ? (
                  <p className="truncate text-xs text-muted-foreground">@{member.username}</p>
                ) : null}
              </div>
              <RoleMenu
                label={member.name}
                role={member.role}
                disabled={busy}
                onChange={(next) => void call("/people", "POST", { userId: member.userId, role: next })}
                onRemove={() => void remove(member)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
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
            <RoleChoices role={link.role} onChange={(role) => void call("/join-link", "POST", { role })} />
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
