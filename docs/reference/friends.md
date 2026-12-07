# Friend system

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §11
> ("Friend System"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

Current friend system status:

```txt
Implemented with profile search suggestions, accept/reject, friend list, remove friend, and friend-aware document sharing.
```

Important files:

| Path | Purpose |
|---|---|
| `db/schema.ts` | `friend_requests` and `friendships` tables |
| `server/friends.ts` | Friend request and friendship actions/queries |
| `app/dashboard/friends/page.tsx` | Friend management UI |

Current friend actions:

```txt
sendFriendRequestAction()
acceptFriendRequestAction()
rejectFriendRequestAction()
removeFriendAction()
listFriendPageData()
listFriendsForUser()
```

Known friend system caveats:

```txt
- Friend and document sharing search matches nickname, username, and email through `/api/users/search`.
- User-search inputs suppress browser autofill/autocomplete (`new-password`, no autocorrect/capitalize/spellcheck) so Firefox/Chrome contact suggestions do not cover Vault's custom suggestion popover.
- Manual friend request and document sharing submit fall back to exact username/email when no suggestion is selected.
- Friend-based document sharing verifies friendship server-side before granting access.
```
