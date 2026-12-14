# Live block architecture plan: one document structure for Live and Read

> **State, 2026-12-13:** In progress; steps 0-3 built, step 4 left. The spike (step 0) is done; the user
> chose `patch-package` plus an upstream pull request, and this plan before
> the snippet capabilities. Progress is in "Open steps" at the end.

## Goal

Live mode should feel like Notion and look like Read mode, built on a sound
structure rather than per-case workarounds. Today Live is CodeMirror's source
editor with each line restyled to imitate the rendered document: a heading
line, a quote line and a list line each carry their own `vault-cm-preview-*`
class and their own copy of Read's typography. Two DOMs, two stylesheets, a
map of class aliases between them for snippets, and gates where the imitation
breaks (lists have no container, a quote has no element around its lines,
margins misplace the caret).

## The finding (step 0, 2026-12-11)

1. **CodeMirror can wrap lines in real block elements.** `EditorView.blockWrappers`
   (`@codemirror/view` ≥ 6.36; we run 6.43) puts DOM elements around groups of
   lines, nested, and measures their padding and borders. So Live can build
   the same block tree Read renders: a `.vault-md-p` around a paragraph's lines,
   `.vault-md-blockquote` around a quote, `.vault-md-ul` > `.vault-md-li`
   around a list.
2. **Margins are CodeMirror's one blind spot, and it is a small one.**
   `DocView.measureVisibleLineHeights` sums each line's (or wrapper's)
   bounding-box height and the space at a wrapper's top and bottom, but not the
   gap between siblings, which is where vertical margins live. Every margin
   between blocks therefore shifts each click below it lower (the bug the user
   hit on the Welcome page). Counting that gap as space above the next block is
   a five-line change.
3. **Measured** (`e2e/spike-live-blocks.spec.ts`, a 16-section document, clicks
   from top to bottom, caret checked each time):

   | Variant | Unpatched | Patched |
   |---|---|---|
   | No wrappers, no CSS | correct | correct |
   | Wrappers, no CSS | correct | correct |
   | Wrappers with padding and borders | correct | correct |
   | Wrappers with Read-like margins | 7 of 7 wrong, up to 4 lines low | correct |
   | No wrappers, margins on lines | 7 of 7 wrong | correct |

## Design

- **One structure.** Live builds block wrappers from the Lezer Markdown tree
  for every block Read renders as an element: paragraphs, headings, quotes,
  lists and items, and the existing Live blocks (callouts, tables, code, math,
  embeds) inside them. Each wrapper carries the same contract class as Read.
  Line decorations stay only for what is inside a line: hidden syntax, inline
  marks (which also take their contract classes), widgets.
- **One stylesheet.** The document's typography and block spacing are written
  once against the contract classes and apply to both surfaces. Live's own
  copies of heading sizes, quote borders and list indentation go away;
  `lib/snippets/live-aliases.ts` goes away; snippets apply to Live as written,
  nested selectors and list containers included, with no notes needed for
  them.
- **Spacing like Read.** Blocks are spaced by the same margins as Read. The
  blank source lines between blocks collapse to no height unless the caret is
  on one (where a new block is being started), so the page reads like Read.
- **CodeMirror measures gaps.** The patch from finding 2 ships with the
  editor and is offered upstream; once CodeMirror has it, the patch goes.
- **Kept on purpose.** The `:scope` root allowlist stays: it protects the
  containment box, a security boundary, not a workaround. The rule that Live
  lines take no vertical margin goes once gaps are measured.

## Risks and how each is checked

| Risk | Check |
|---|---|
| Typing in other scripts (IME composition) inside wrappers | CodeMirror fixed composition-in-wrapper bugs in 6.40-6.43; Playwright composition events plus a manual check on Windows and Android |
| Cost on long documents | Wrappers come from the syntax tree already parsed; measure a 5,000-line document before and after (plan 25's method) |
| Block handle, drag selection, remote cursors, Live blocks | Their existing Playwright specs, run on every slice |
| Lists (`live-lists.ts` lays out indentation per line today) | Rebuild on nested wrappers; the list specs and `live-lists.test.ts` must pass unchanged |
| Read and Live drifting apart again | A parity spec: one fixture document, each block's font, size, colour and spacing compared between modes |

## Decided (2026-12-11)

1. **How to ship the CodeMirror fix.** Chosen: `patch-package` (a dev
   dependency, applied on `npm ci`, so the Docker build needs `patches/` copied
   in), plus a pull request to `codemirror/view` from the user's account.
   Alternative: keep the margin rule (no patch) and space Live blocks with
   padding only, which keeps borders slightly off Read.
2. **Order.** Chosen: this plan's steps 1-4 first, then the snippet
   capabilities in `34_SNIPPET_AUTHORING_PLAN.md` (folder snippets, personal
   theme, bundled fonts, settings and block hooks), since block hooks and
   nesting land naturally on the new structure.

## Open steps

| State | Step | Notes |
|---|---|---|
| [x] | 0. Spike: block wrappers and the gap measurement | 2026-12-11, results above; spike code in `components/markdown/live-block-wrappers.ts` behind `localStorage["vault:live-block-wrappers"]` |
| [~] | 1. Ship the CodeMirror gap patch; the spike's click test becomes a regression spec (desktop and phone); drop the Live margin rule | In Vault 2026-12-11: `patches/`, `scripts/apply-patches.mjs`, `e2e/live-click-accuracy.spec.ts`, margin rule and note removed. Upstream: fix plus two tests ready against `main` 6.44.3 (396 passing; both new tests fail without it); CodeMirror moved to `code.haverbeke.berlin`, so submitting needs the user's account there. 2026-12-13: the shipped patch counted `display: none` lines (hidden frontmatter) as a gap from the top of the screen, so clicks in those documents landed a screen too high; it now skips undisplayed children, with a frontmatter case in the click spec. The prepared upstream patch needs the same guard and a test before it is submitted. The Vault patch also keeps the wrapper elements around a line being composed in (6.44.3 still recreates them): a second fix to offer upstream |
| [~] | 2. Block wrappers for every block, with contract classes; Live's per-line typography removed; one stylesheet | 2026-12-11: headings, paragraphs and non-callout quotes (with their paragraphs) wrapped; theme heading sizes, quote line borders, the paragraph line class and their aliases removed; Live's font and in-wrapper line height moved into the editor theme (unlayered beats layered, which had shipped monospace Live text in `1a1dd7b`); phone heading sizes shared by both modes in the editor. Parity spec: `e2e/snippets.spec.ts` "without a snippet". Kitchen's recipe card found "a heading above" by a class containing `head`; it now also knows the contract heading classes. Left: callouts and fenced code as wrapped blocks |
| [x] | 3. Lists on nested wrappers; blank lines between blocks collapse unless the caret is there | Deployed 2026-12-13 (`64f0f1f`). Nested `ul`/`ol` > `li` wrappers with the browser's own markers (bullets, `list-style`, `::marker` from one stylesheet), loose lists with paragraphs as remark decides; a plain wrapper for every other top-level block, so one rule spaces them all; `live-gaps.ts` closes blank lines. Read changed too: a checkbox sits in the marker column (loose task lists were pushed far right), and two paragraphs in one item or quote stand 0.5rem apart. The list alias and the compiler's list notes are gone; only `+` between blocks is noted. Found on the way: since step 2 shipped, composing at the start of a new paragraph doubled its first letter (the new wrapper moved the line); fixed here with `live-composition.spec.ts`. Typing latency on 2,065 lines unchanged (67.7 ms median before and after). Specs: `live-gaps.spec.ts`, a Live/Read parity test in `lists.spec.ts`. Follow-up 2026-12-14: close at most one blank line per run (leading and extra blank lines stay open so Enter/Delete/↑/↓ work), guard hidden frontmatter + its trailing blank separator from cursor/deletion, join across closed gaps on Delete/Backspace, hide only one space after list/task markers, and add `coordsAt` on `TaskCheckboxWidget` |
| [ ] | 4. Inline marks take contract classes; remove `live-aliases.ts` and the Read-only notes it needed; guide and contract say "one structure" | Also left from steps 2-3: callouts and fenced code drawn on their wrapper rather than per line; lists in quotes, and quotes and headings in list items, still drawn as text |
