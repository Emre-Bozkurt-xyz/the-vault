# Public notes

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §12
> ("Public Notes"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

Current public notes status:

```txt
Implemented for owner-published documents.
```

Public route:

```txt
/public/[slug]
```

Current behavior:

```txt
- Owner can publish/unpublish a document from the document page.
- Publishing generates a stable `public_slug` if one does not already exist.
- Unpublishing keeps the slug reserved and sets visibility back to private.
- `/public/[slug]` selects title/content/updated_at plus owner nickname/username/avatar for public, non-deleted documents.
- The dashboard Public Notes tab lists all published documents globally, not only the current user's own published documents.
- Public Notes cards link to `/public/[slug]` and show owner nickname/username only, not owner email.
- Published note pages credit the owner under the title with nickname/name, username when available, avatar/fallback, and update date.
- Published note pages emit per-document OpenGraph/Twitter metadata with title, Markdown-derived snippet, owner author metadata, canonical URL, and a generated rendered-document preview image at `/public/[slug]/og`.
- Published note pages use very tight mobile gutters and a `vault-public-markdown` class with narrower mobile list/callout/blockquote spacing so public docs do not feel squeezed on phones.
- Public documents show a badge in dashboard/editor views.
- Published documents expose a copy-link button in the editor.
```

Known public note caveats:

```txt
-
```
