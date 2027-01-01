"use client";

import { useEffect, useMemo, useState } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";

type UserSearchResult = {
  id: string;
  nickname: string | null;
  username: string | null;
  email: string | null;
  image: string | null;
  priorityLabel?: string;
};

type UserSearchFieldProps = {
  inputName?: string;
  userIdName?: string;
  placeholder?: string;
  required?: boolean;
  priorityUsers?: UserSearchResult[];
  /** Told what the field holds, typed or picked. */
  onQueryChange?: (query: string) => void;
};

export function UserSearchField({
  inputName = "query",
  userIdName = "userId",
  placeholder = "Nickname, username, or email",
  required = false,
  priorityUsers = [],
  onQueryChange,
}: UserSearchFieldProps) {
  const [query, setQuery] = useState("");
  const [selectedUser, setSelectedUser] = useState<UserSearchResult | null>(null);
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const debouncedQuery = useDebouncedValue(query, 180);

  useEffect(() => {
    if (!focused || debouncedQuery.trim().length < 2 || selectedUser) {
      return;
    }

    let cancelled = false;

    fetch(`/api/users/search?q=${encodeURIComponent(debouncedQuery)}`)
      .then((response) => (response.ok ? response.json() : { users: [] }))
      .then((data: { users?: UserSearchResult[] }) => {
        if (!cancelled && focused) {
          setResults(data.users ?? []);
          setOpen(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResults([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, focused, selectedUser]);

  const selectedUserId = selectedUser?.id ?? "";
  const displayResults = useMemo(() => {
    if (!focused || !open || selectedUser) {
      return [];
    }

    const normalizedQuery = query.trim().toLowerCase().replace(/^@/, "");
    const matchingPriorityUsers = priorityUsers
      .filter((user) => matchesUserSearch(user, normalizedQuery))
      .map((user) => ({ ...user, priorityLabel: user.priorityLabel ?? "Friend" }));
    const priorityIds = new Set(matchingPriorityUsers.map((user) => user.id));
    const mergedResults = [
      ...matchingPriorityUsers,
      ...results.filter((user) => !priorityIds.has(user.id)),
    ];

    return normalizedQuery.length >= 2 || matchingPriorityUsers.length > 0
      ? mergedResults
      : [];
  }, [focused, open, priorityUsers, query, results, selectedUser]);

  return (
    <div className="relative">
      <input type="hidden" name={userIdName} value={selectedUserId} />
      <Input
        name={inputName}
        value={query}
        type="search"
        autoComplete="new-password"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        inputMode="search"
        placeholder={placeholder}
        required={required}
        onChange={(event) => {
          setSelectedUser(null);
          setQuery(event.target.value);
          onQueryChange?.(event.target.value);
        }}
        onFocus={() => {
          setFocused(true);
          setOpen(true);
        }}
        onBlur={() => {
          setFocused(false);
          setOpen(false);
        }}
      />
      {displayResults.length > 0 ? (
        <div className="absolute left-0 right-0 top-[calc(100%+0.35rem)] z-20 max-h-64 overflow-y-auto rounded-2xl border border-border/70 bg-popover text-popover-foreground shadow-xl">
          {displayResults.map((user) => (
            <button
              key={user.id}
              type="button"
              className="flex w-full items-center gap-3 border-b border-border/50 px-3 py-3 text-left transition last:border-b-0 hover:bg-muted/60"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setSelectedUser(user);
                const picked = user.username ? `@${user.username}` : (user.email ?? user.nickname ?? "");
                setQuery(picked);
                onQueryChange?.(picked);
                setOpen(false);
              }}
            >
              <Avatar className="size-9">
                <AvatarImage
                  src={user.image ?? undefined}
                  alt={user.nickname ?? user.username ?? user.email ?? "User"}
                />
                <AvatarFallback>
                  {(user.nickname ?? user.username ?? user.email ?? "U")
                    .slice(0, 1)
                    .toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {user.nickname ?? user.username ?? user.email ?? "Unnamed user"}
                  {user.username ? (
                    <span className="ml-2 text-muted-foreground">
                      @{user.username}
                    </span>
                  ) : null}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {user.email}
                  {user.priorityLabel ? (
                    <span className="ml-2 text-primary">{user.priorityLabel}</span>
                  ) : null}
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function matchesUserSearch(user: UserSearchResult, query: string) {
  if (!query) {
    return true;
  }

  return [user.nickname, user.username, user.email]
    .filter(Boolean)
    .some((value) => value?.toLowerCase().includes(query));
}

function useDebouncedValue(value: string, delay: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedValue(value), delay);

    return () => window.clearTimeout(timeout);
  }, [delay, value]);

  return debouncedValue;
}
