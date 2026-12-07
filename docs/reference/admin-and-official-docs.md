# Admin and official docs

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §13
> ("Admin and Official Docs"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

Current admin/docs status:

```txt
Implemented as a first vertical slice with DB-backed admin checks, user moderation, and manual official docs publishing.
```

Admin routes:

```txt
/dashboard/admin
/dashboard/admin/docs
/dashboard/admin/docs/[docId]
```

Public official docs routes:

```txt
/docs
/docs/guides/[slug]
```

Important files:

| Path | Purpose |
|---|---|
| `server/authz.ts` | `requireActiveUser()`, `requireAdmin()`, active ban detection |
| `server/admin.ts` | Admin user list/search, role changes, ban/unban actions |
| `server/official-docs.ts` | Official docs list/read/create/save actions |
| `app/dashboard/admin/page.tsx` | User moderation UI |
| `app/dashboard/admin/docs/page.tsx` | Official docs admin list/create UI |
| `app/dashboard/admin/docs/[docId]/page.tsx` | Official docs manual editor route |
| `components/markdown/OfficialDocEditor.tsx` | Manual-save Markdown editor for official docs |
| `app/banned/page.tsx` | Active-ban explanation page |
| `app/docs/page.tsx` | Hybrid official docs index: workspace shell when signed in, public docs layout when anonymous |
| `app/docs/guides/[slug]/page.tsx` | Hybrid official guide renderer: workspace shell when signed in, public docs layout when anonymous |

Current moderation behavior:

```txt
- Admin role lives in `users.role`.
- Active bans are rows with `banned_at` and either no `banned_until` or a future `banned_until`.
- `requireActiveUser()` redirects active bans to `/banned`.
- `requireAdmin()` checks `users.role = 'admin'` from the database.
- Document, friend, profile, admin, and official-doc mutations use active-user/admin gates.
- Admins cannot ban themselves or demote themselves.
```

Current official docs behavior:

```txt
- Official docs are separate from collaborative user documents.
- Repo-backed docs live under `content/docs/**/*.md`, are canonical, and appear read-only in `/dashboard/admin/docs`.
- DB-backed docs live in `official_docs`, are editable from `/dashboard/admin/docs/[docId]`, and are useful for quick admin-authored pages.
- Admin editor uses CodeMirror with manual save, source/split/preview modes, and HTML tag autocomplete.
- Admin editor exposes category and sort order metadata.
- No Yjs collaboration token or room is created for official docs.
- Public official docs render repo docs plus DB docs with `status = 'published'`.
- `/docs` and `/docs/guides/[slug]` use a documentation-site layout with a left sidebar grouped by category.
- `/docs` and `/docs/guides/[slug]` are dynamic DB-backed routes so production builds do not require the target DB schema to exist at build time.
- Repo doc slugs win collisions. DB docs that collide with repo slugs are hidden publicly and blocked from saving until their slug changes.
```

Known admin/docs caveats:

```txt
- There is no seeded first admin yet; set `users.role = 'admin'` manually for the first trusted account after migration.
- There is no audit log table yet for moderation actions.
- Initial repo docs exist for Markdown basics, wiki links/embeds, callouts, CSS snippets, safe HTML/embeds, and sharing/permissions.
```
