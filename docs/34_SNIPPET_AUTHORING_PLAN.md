# Snippet authoring plan: one styling model for people and agents

> **State, 2026-12-11:** In progress. Slices 1-5 are built; slice 6 (seeing
> the result) waits on a decision. Progress is in "Open steps" at the end.

## Goal

Make CSS snippets a coherent building experience, in the editor and over MCP:
what a snippet says should apply the same way in Read mode, Live mode and on
shared pages, and when it cannot, the compiler should say so instead of
reporting `ok`.

It started from an agent's first real snippet (2026-12-11, "Warm serif" on the
Welcome page): paragraphs kept the app's font and colour in Live mode while
list items changed, because Live has no paragraph element and snippets had no
way to style the document as a whole. Its feedback and the review of it are
summarized in the decisions below.

## Decisions (agreed with the user, 2026-12-11)

1. **A document root.** A snippet may write `:scope { … }` to style the
   document body itself: in Read the canvas, in Live CodeMirror's
   `.cm-content`. Only inheritable typography, colour, background and custom
   properties are allowed there, because the root is the containment box (S4:
   its `contain`/`isolation` live in a lower layer, so an unlayered snippet
   rule would otherwise win). Read and Live both inherit from it: inside a
   scoped canvas `.vault-markdown` inherits colour and font, and paragraph,
   list and Live line heights read `--vault-doc-line-height`, which a root
   `line-height` also sets. `:scope` anywhere but the start of a selector is
   dropped (in a plain stylesheet it would mean `:root`).
2. **Theme conditions.** `light-dark()` already works (the app sets
   `color-scheme` for every theme) and is documented. For whole rules a
   selector may start with `:theme(dark|light|midnight|graphite|paper)`,
   compiled to a condition on the page root outside the scope; the rule still
   only styles inside the document.
3. **Live paragraphs.** Live marks plain paragraph lines
   `vault-cm-preview-paragraph`, and `.vault-md-p` is widened to it like the
   other line classes. A paragraph spanning several source lines is several
   Live lines, so per-line box styling can differ from Read.
4. **Say what only applies in Read.** The compiler adds `info` diagnostics
   (not warnings, not errors; status stays `ok`): classes Live never draws
   (`.vault-md-ul`, `.vault-md-ol`), one line-level class nested inside another
   (`.vault-md-blockquote .vault-md-p`), sibling combinators between line
   classes (blank lines are lines in Live), a child combinator right after
   `:scope`, and `var()` names that are neither Vault variables nor defined in
   the snippet.
5. **Guide first.** The guide opens with how the modes differ, then `:scope`,
   theming and variables, so people and agents learn the model before the class
   list.
6. **Live lines take no vertical margin** (superseded the same day by
   CodeMirror's gap patch, docs/35; the rule and its note are gone). Found when the user's
   caret landed lines below the click on the Welcome page). CodeMirror measures
   each line without its margins, so scoped Live lines get `margin-block: 0`
   and `float: none` from a layered `!important` rule no snippet can beat, and
   the compiler notes margins on line blocks. Turning margins into padding was
   rejected: it moves borders.
7. **Seeing the result** (later). A way for an agent to see a rendered
   document (a screenshot, or a per-mode report of what matched). It needs a
   headless browser on the server, a new service, so it waits for the user's
   go-ahead on the design.

## Open steps

| State | Step | Notes |
|---|---|---|
| [x] | 1. `:scope` root, root allowlist, inheritance in Read and Live | Done 2026-12-11 |
| [x] | 2. `:theme()` conditions, `light-dark()` documented | Done 2026-12-11 |
| [x] | 3. Live paragraph line class and alias | Done 2026-12-11 |
| [x] | 4. `info` diagnostics for Read-only rules, margins on lines and unknown variables | Done 2026-12-11; the snippet editor shows them as Notes |
| [x] | 5. Guide, contract and MCP descriptions | Done 2026-12-11 |
| [ ] | 6. Let agents see the result | Design and ask first: a headless browser is a new service. Options: a screenshot per mode, or a per-mode report of which rules matched |
| [ ] | 7. Rewrite the Welcome page's "Warm serif" snippet with `:scope` | Deployed 2026-12-11 (`1a1dd7b`); needs a session whose Vault tools include the snippet tools |
| [ ] | 8. Folder snippets: attach to a folder, every document inside gets them (folder chain first, then the document's own) | Chosen by the user 2026-12-11; schema change |
| [ ] | 9. Personal theme: snippets applied to every document the user views, for them only | Chosen 2026-12-11 |
| [ ] | 10. Bundled fonts: a few open-licence fonts served from Vault, usable by name | Chosen 2026-12-11; font files in the repo |
| [ ] | 11. Snippet settings (owner-set `--snip-*` values per document), block hooks (`{.snip-x}` on a block), CSS nesting | Chosen 2026-12-11; hooks and nesting after `35_LIVE_BLOCK_ARCHITECTURE_PLAN.md` step 2 |
