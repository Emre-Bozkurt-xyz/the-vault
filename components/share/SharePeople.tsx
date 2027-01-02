"use client";

import { useState } from "react";

import { RoleMenu, roleLabel, type RoleDetails, type ShareRole } from "@/components/share/ShareParts";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { UserSearchField } from "@/components/user-search-field";
import type { LiveFriend } from "@/lib/live/friends";

export type SharePerson = {
  userId: string;
  name: string;
  /** Under the name: a username, an email. */
  detail?: string | null;
  image?: string | null;
  role: ShareRole;
  /** Access that comes from somewhere else ("Through folder Trip"), so it can't be changed here. */
  through?: string;
};

/**
 * The people half of every Share dialog (documents, document folders, media
 * folders): a field to add someone, whose role and Invite button appear once it
 * holds something, and a line per person with a role menu.
 */
export function SharePeople({
  people,
  friends,
  roles,
  defaultRole,
  busy,
  ready = true,
  error,
  onInvite,
  onRoleChange,
  onRemove,
}: {
  people: SharePerson[];
  /** Offered first when adding someone. */
  friends: readonly LiveFriend[];
  /** What each role means here. */
  roles: RoleDetails;
  defaultRole: ShareRole;
  busy: boolean;
  /** False while the people are still loading. */
  ready?: boolean;
  error?: string | null;
  /** Resolves to whether it worked, which empties the field. */
  onInvite: (who: { userId: string } | { query: string }, role: ShareRole) => Promise<boolean>;
  onRoleChange: (person: SharePerson, role: ShareRole) => void;
  onRemove: (person: SharePerson) => void;
}) {
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<ShareRole>(defaultRole);
  // Remounts the search field after an invitation, which empties it.
  const [invited, setInvited] = useState(0);
  const added = new Set(people.filter((person) => !person.through).map((person) => person.userId));

  async function invite(form: FormData) {
    const userId = String(form.get("userId") ?? "");
    const typed = String(form.get("query") ?? "").trim();
    if (!userId && !typed) return;
    if (await onInvite(userId ? { userId } : { query: typed }, role)) {
      setInvited((current) => current + 1);
      setQuery("");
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
            .filter((friend) => !added.has(friend.id))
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
            <RoleMenu label="Role" role={role} roles={roles} disabled={busy} onChange={setRole} />
            <Button type="submit" size="sm" disabled={busy || !ready}>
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

      {people.length > 0 ? (
        <ul aria-label="People with access" className="-mr-1 grid max-h-[38dvh] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto pr-1">
          {people.map((person) => (
            <li key={`${person.userId} ${person.through ?? ""}`} className="flex items-center gap-3">
              <Avatar className="size-8">
                <AvatarImage src={person.image ?? undefined} alt="" />
                <AvatarFallback>{person.name.slice(0, 1).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{person.name}</p>
                {person.through || person.detail ? (
                  <p className="truncate text-xs text-muted-foreground">{person.through ?? person.detail}</p>
                ) : null}
              </div>
              {person.through ? (
                <span className="shrink-0 px-2.5 text-[0.8rem] text-muted-foreground">{roleLabel(person.role)}</span>
              ) : (
                <RoleMenu
                  label={person.name}
                  role={person.role}
                  roles={roles}
                  disabled={busy}
                  onChange={(next) => onRoleChange(person, next)}
                  onRemove={() => onRemove(person)}
                />
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
