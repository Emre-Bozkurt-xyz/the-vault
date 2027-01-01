"use client";

import { useEffect, useState } from "react";
import { Copy, Loader2, RefreshCw, Trash2, UserPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UserSearchField } from "@/components/user-search-field";
import { dispatchAssetsChanged } from "@/lib/asset-events";
import type { SharedFolderRole } from "@/lib/asset-folders";
import { useLiveFriends } from "@/lib/live/friends";
import type { FolderSharing } from "@/server/asset-folder-sharing";

const ROLE_LABELS: Record<SharedFolderRole, string> = {
  editor: "Can add and organize",
  viewer: "Can view",
};

const selectClass =
  "h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

/**
 * The people half of a folder's Share dialog (docs/39): who is in, with their
 * role, and an invitation link that lets anyone with a Vault account join.
 * Every change saves as it is made; the server answers with the new state.
 */
export function FolderPeopleSection({
  folderId,
  onCopy,
}: {
  folderId: string;
  onCopy: (url: string, automatic?: boolean) => Promise<void>;
}) {
  const [sharing, setSharing] = useState<FolderSharing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Remounts the search field after an invitation, which empties it.
  const [invited, setInvited] = useState(0);
  const base = `/api/assets/folders/${folderId}`;
  const friends = useLiveFriends();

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

  async function invite(form: FormData) {
    const userId = String(form.get("userId") ?? "");
    const query = String(form.get("query") ?? "").trim();
    if (!userId && !query) return;
    const role = form.get("role") === "viewer" ? "viewer" : "editor";
    if (await call("/people", "POST", { ...(userId ? { userId } : { query }), role })) {
      setInvited((current) => current + 1);
    }
  }

  const urlOf = (path: string) => `${window.location.origin}${path}`;

  async function makeLink(body: object) {
    const next = await call("/join-link", "POST", body);
    if (next?.joinLink) await onCopy(urlOf(next.joinLink.path), true);
  }

  const link = sharing?.joinLink ?? null;

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label="People">
      <form
        className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          void invite(new FormData(event.currentTarget));
        }}
      >
        <div className="col-span-2 sm:col-span-1">
          <UserSearchField
            key={invited}
            placeholder="Name, username, or email"
            priorityUsers={friends.map((friend) => ({
              id: friend.id,
              nickname: friend.name,
              username: friend.username ?? null,
              email: friend.email,
              image: friend.image ?? null,
              priorityLabel: "Friend",
            }))}
            required
          />
        </div>
        <select name="role" defaultValue="editor" aria-label="What they can do" className={selectClass}>
          <RoleOptions />
        </select>
        <Button type="submit" disabled={busy || !sharing}>
          <UserPlus data-icon="inline-start" />
          Invite
        </Button>
      </form>

      {!sharing ? (
        error ? null : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </p>
        )
      ) : (
        <>
          {sharing.members.length > 0 ? (
            <ul className="divide-y divide-border/60 rounded-md border border-border/70" aria-label="People with access">
              {sharing.members.map((member) => (
                <li key={member.userId} className="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{member.name}</span>
                    {member.username ? (
                      <span className="block truncate text-xs text-muted-foreground">@{member.username}</span>
                    ) : null}
                  </span>
                  <select
                    aria-label={`What ${member.name} can do`}
                    value={member.role}
                    disabled={busy}
                    onChange={(event) =>
                      void call("/people", "POST", { userId: member.userId, role: event.target.value })
                    }
                    className={selectClass}
                  >
                    <RoleOptions />
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${member.name}`}
                    title={link ? "Remove (the invitation link is replaced too)" : "Remove"}
                    disabled={busy}
                    onClick={() => void call(`/people?userId=${member.userId}`, "DELETE")}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          {link ? (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md border border-border/70 p-3">
              <p className="text-sm">
                <span className="block font-medium">Invitation link</span>
                <span className="block text-xs text-muted-foreground">
                  Anyone who opens it and signs in to Vault can join. Removing someone replaces it.
                </span>
              </p>
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={urlOf(link.path)}
                  aria-label="Invitation link"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button type="button" variant="outline" onClick={() => void onCopy(urlOf(link.path))}>
                  <Copy data-icon="inline-start" />
                  Copy
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="What people who join can do"
                  value={link.role}
                  disabled={busy}
                  onChange={(event) => void call("/join-link", "POST", { role: event.target.value })}
                  className={selectClass}
                >
                  <RoleOptions />
                </select>
                <div className="ml-auto flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    title="Make a new link; the current one stops working"
                    onClick={() => void makeLink({ replace: true })}
                  >
                    <RefreshCw data-icon="inline-start" />
                    New link
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void call("/join-link", "DELETE")}
                  >
                    Turn off
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              disabled={busy}
              onClick={() => void makeLink({ role: "editor" })}
            >
              <UserPlus data-icon="inline-start" />
              Create invitation link
            </Button>
          )}
          <p className="text-xs text-muted-foreground">
            What people add belongs to this folder and uses your storage. They can move things to your Bin, and only you
            can restore or delete them for good.
          </p>
        </>
      )}
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function RoleOptions() {
  return (
    <>
      <option value="editor">{ROLE_LABELS.editor}</option>
      <option value="viewer">{ROLE_LABELS.viewer}</option>
    </>
  );
}
