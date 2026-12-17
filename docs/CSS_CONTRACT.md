# Document-content CSS contract

This is the **stable selector API** for rendered document content. Two audiences
depend on it:

1. **CSS snippet authors** (see `docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md`) target
   these classes to style documents.
2. **Internal code** in `components/markdown/MarkdownDocument.tsx`,
   `lib/asset-embeds.ts`, and `lib/wiki-links.ts` emits them.

Because snippets and user raw HTML depend on these names, **treat them as a
public API**: renaming or removing a contract class is a breaking change and
needs a deprecation path. Non-contract classes (below) are internal and may
change freely.

Two related mechanisms are often confused with this contract. Neither is the
same thing:

- **`lib/html-class.ts`** governs what *authors* may put in a `class` attribute
  on raw HTML, so a shared document cannot borrow app chrome to spoof the UI. It
  is much narrower than this contract — `.vault-md-p` is contract but is not in
  that allowlist. Generated classes appear there only when a transform emits
  them as an HTML *string* that flows back through the sanitizer (asset embeds,
  wiki links). Classes applied by a React component in
  `createMarkdownComponents` are added after the rehype pipeline and never need
  an allowlist entry.
- **The snippet compiler** (`lib/snippets/compile.ts`) has **no class allowlist
  at all**. `selectorIsSafe` rejects only `html`/`body`/`:root`/`:host` and
  over-deep selectors; every other selector is scope-prefixed and allowed. So
  exposing new markup to snippet authors requires stable class names and an
  entry here — not a compiler change.

## Scope

All contract classes live inside the document body container
(`.vault-markdown`, and in a later phase `.vault-document-canvas`). Snippet CSS
is rewritten to be descendant-scoped under
`[data-vault-snippet-scope="<documentId>"]`, so contract selectors only ever
match inside one document's rendered body.

In the editor's **Live** mode the scope attribute sits on CodeMirror's
`.cm-content` (never Source mode, never a wrapper around the whole editor).
Live wraps headings, paragraphs, non-callout quotes (with the paragraphs
inside them) and lists in CodeMirror block wrappers that carry the contract
classes themselves (`.vault-md-h1`…`-h6`, `.vault-md-p`,
`.vault-md-blockquote`, `.vault-md-ul`/`-ol` > `.vault-md-li`, plus
`.vault-live-block`; `components/markdown/live-block-wrappers.ts`, docs/35), so
those classes match real elements in both modes. Live's elements are `<div>`s:
style by class, never by tag. Every other top-level block has a plain
`.vault-live-block`, and the blank lines between blocks are `.vault-live-gap`
elements of no height, so `A + B` matches only where no blank line separates
the two. A Live task item carries `data-live-task` and Read's
`data-task-status`. What Live still draws as decorated lines is widened by
the served sheet (`lib/snippets/live-aliases.ts`): `.vault-md-strong` →
`-bold`, `.vault-md-em` → `-italic`, `.vault-md-code` → `-code`,
`.vault-md-link` → `-link`, `.vault-md-wiki-link` → `-wiki-link`,
`.vault-md-hr` → `-hr` (all `vault-cm-preview-*`).
Renaming one of those Live decoration classes is a contract change: update the
alias map with it.

**The root and themes (docs/34).** `:scope` at the start of a selector is the
scope element itself (canvas or `.cm-content`), limited to inheritable
typography, colour, background and variables; inside a scoped canvas
`.vault-markdown` and headings 1-5 inherit colour and font from it, and
`.vault-md-p`, `.vault-md-li` and Live lines read `--vault-doc-line-height`.
`:theme(dark|light|midnight|graphite|paper)` at the start compiles to a
condition on `<html>` (`.dark`, `data-theme`), outside the scope. Margins on
Live lines and blocks are measured since CodeMirror's gap patch
(`patches/@codemirror+view+*.patch`, docs/35), so they behave as in Read.

## Block text

| Class | Element |
|---|---|
| `.vault-md-h1` … `.vault-md-h6` | headings (auto-assigned `id` slugs). Levels 1-3 use `--font-heading` at weight 600 with `font-synthesis-weight: none` (the default serif has no bold, so it shows regular; a snippet font with a real bold shows it); levels 4-6 use `--font-sans` (the body font) at a real 600 (2026-12-17) |
| `.vault-md-p` | paragraphs |
| `.vault-md-ul` / `.vault-md-ol` / `.vault-md-li` | lists / items |
| `.vault-md-blockquote` | blockquotes (non-callout) |
| `.vault-md-hr` | horizontal rules |
| `.vault-md-pre` / `.vault-md-code` | code block / inline & fenced code |
| `.vault-md-code-block` | wrapper around a fenced block's header + `<pre>` |
| `.vault-md-code-header` | the header strip carrying the language label and Copy |
| `.vault-code-language` | the language label (also used by the Live-mode toolbar) |

## Inline text

`.vault-md-strong`, `.vault-md-em`, `.vault-md-link`, `.vault-md-mark`,
`.vault-md-small`, `.vault-md-sub`, `.vault-md-sup`, `.vault-md-kbd`,
`.vault-md-abbr`.

Task priority badges use `.vault-md-task-priority` with `data-priority` equal to `high`, `medium`, or `low`.

Recurrence badges use `.vault-md-task-repeat`.

## Tables & definition lists

`.vault-md-table-wrap`, `.vault-md-table`, `.vault-md-th`, `.vault-md-td`,
`.vault-md-dl`, `.vault-md-dt`, `.vault-md-dd`.

## Media

`.vault-md-image-frame`, `.vault-md-img`, `.vault-md-iframe`,
`.vault-md-figure`, `.vault-md-figcaption`.

## Callouts

Container `.callout`, with a resolved-type hook
`.callout[data-callout-resolved="<type>"]` where `<type>` ∈ `note`, `abstract`,
`info`, `todo`, `tip`, `success`, `question`, `warning`, `failure`, `danger`,
`bug`, `example`, `quote`. Parts: `.callout-title`, `.callout-icon`,
`.callout-title-inner`, `.callout-content`, `.callout-summary`. The raw input
type is also exposed as `[data-callout="<input>"]`.

Callout CSS variables are part of the contract: `--callout-color` (an **RGB
triple**, consumed via `rgb()/rgba()`) and `--callout-icon` (a `lucide-<id>`
value). `--callout-icon` is resolved by the client component
`components/markdown/CalloutIcon.tsx`, which reads the computed variable and
renders the named Lucide icon via `lucide-react/dynamic`; the built-in icon is
server-rendered as the fallback. Raw `<svg>` values cannot reach this path (the
snippet compiler bans `<`/`>`), so only the `lucide-<id>` form is supported.

## Asset embeds

`.vault-asset-embed` with modifiers `--image` / `--file` / `--missing`;
`.vault-asset-embed-image`, `.vault-asset-embed-caption`, and the file-card
parts `.vault-asset-file-icon` / `-body` / `-title` / `-meta` / `-action`.
Grouped galleries: `.vault-asset-group`, `.vault-asset-group-grid`,
`.vault-asset-group-item`, `.vault-asset-group-caption`, and the layout
modifiers `.vault-asset-group-columns-N`, `-gap-*`, `-align-*`, `-width-*`.
Single-embed layout modifiers: `.vault-asset-width-*`, `.vault-asset-align-*`,
`.vault-asset-layout-*`.

## Wiki links, regions, embeds

`.vault-md-wiki-link` (+ `-ambiguous` / `-private`), `.vault-md-hidden-anchor`,
`.vault-md-region` (+ `-foldable` / `-static`), `.vault-md-document-embed`
(+ header/title/body/message parts), `.vault-region`.

## Definition links and hover cards

Links pointing at a definition document, and the card shown on hover. See
`docs/20_DICTIONARY_EXTENSION_PLAN.md`.

| Class | Element |
|---|---|
| `.vault-md-definition-link` | the link in prose (weight only — no underline, no colour) |
| `.vault-md-definition-card` | the hover card popup |
| `.vault-md-definition-card-title` | the definition's title inside the card |
| `.vault-md-definition-card-body` | the rendered preview, capped and scrollable |
| `.vault-md-definition-card-footer` | the card's action row |
| `.vault-md-definition-card-action` | "Open" / "Define" in the footer |
| `.vault-md-definition-card-empty` | "Not defined yet." on an unresolved term's card (editor only) |
| `.vault-md-definition-link--quiet` | a repeat mention under the reader's "first mention" setting |

The link keeps `.vault-md-link` alongside the definition class, so existing
link styling still applies. All four are applied by `DefinitionPreviewCard`
after the rehype pipeline, so none appear in `lib/html-class.ts` and authored
raw HTML cannot mint them.

## Calc values

Inline computed values (`:calc[…]`) and `:::calc` blocks. See
`docs/19_CALC_EXTENSION_PLAN.md`.

| Class | Element |
|---|---|
| `.vault-calc` | inline value root |
| `.vault-calc-name` | the bound name, when shown |
| `.vault-calc-op` | the `=` separator |
| `.vault-calc-expr` | the source expression (`show=expr`, and error bodies) |
| `.vault-calc-value` | the formatted result |
| `.vault-calc-block` | a `:::calc` declarations block |
| `.vault-calc-block-body` / `-row` | the row grid and one declaration |
| `.vault-calc-block-summary` / `-title` / `-caret` | the `{collapsed}` fold header |

State is a data attribute rather than modifier classes, matching the callout
precedent: `.vault-calc[data-calc-state="<state>"]` where `<state>` ∈ `ok`,
`error`. The FX slice adds `converted` and `stale`; styling `[data-calc-state]`
generally is forward-compatible, so new states never need new contract classes.

`.vault-calc-block-foldable` marks a block rendered as `<details>`; use
`[open]` for the expanded state.

Every one of these is applied by calc's `CalcValue`/`CalcBlock` (`extensions/calc/`) after the rehype
pipeline, so none appear in `lib/html-class.ts` and authored raw HTML cannot
mint them.

## Tasks

Task-list items and their dates. See `docs/24_TASKS_AND_AGENDA_PLAN.md`.

| Class | Element |
|---|---|
| `.vault-md-checkbox` | a task item's checkbox (`<input type="checkbox">`) |
| `.vault-md-task-text` | the inline content of a task item, after the checkbox |
| `.vault-md-task-date` | a `:due[…]` / `:done[…]` chip (`<time datetime>`) |
| `.vault-md-task-progress` | done/total over a task's direct subtasks (`data-complete="true"` when all done) |
| `.vault-task-query` | a `:::tasks{…}` block (`data-scope="doc"` or `"all"`) |
| `.vault-task-query-title` / `-list` / `-item` / `-text` / `-meta` / `-empty` | its header, rows and empty state |

State is carried by data attributes: `.vault-md-li[data-task-status="<status>"]`
for the two statuses GFM has no box for (`in_progress`, `cancelled`; open and
done use the checkbox's `:checked`), and `.vault-md-task-date[data-kind="due"|"done"]`.
Read-view chips show an absolute date and never a relative or overdue state,
because they also render on the server and on public pages.

## Code blocks

Fenced code. See `docs/22_CODE_BLOCKS_AND_EXECUTION_PLAN.md`.

| Class | Element |
|---|---|
| `.vault-md-code-block` | wrapper around the header and `<pre>` |
| `.vault-md-code-header` | header strip holding the label and Copy |
| `.vault-md-code-copy` | the block's copy button (hidden until hover; hydrated pages only) |
| `.vault-md-code-badge` | the spot shared by the language label and the copy button |
| `.vault-md-inline-copy` | inline code's copy button, rendered **inside** the `<code>` on hydrated pages only — static embeds render a bare `.vault-md-code` |
| `.vault-code-language` | the language label |

`.vault-md-pre` and `.vault-md-code` keep their existing meaning and still sit
inside the wrapper, so snippets written against them before 2026-09-24 continue
to work.

Syntax tokens are highlight.js classes (`.hljs-keyword`, `.hljs-string`,
`.hljs-comment`, …) on `<span>`s inside `.vault-md-code`. **They are stable
enough to style but are not Vault's to rename** — they come from the grammar
packages, and which class a given token gets is a highlight.js decision that can
change with an upgrade. Scope any rule to `.vault-md-pre` so it cannot leak.
These spans are generated *after* both sanitizer passes, so they never appear in
`lib/html-class.ts` and authored raw HTML cannot mint them; a document writing
`class="hljs-keyword"` by hand still has it stripped.

Vault's own token colors are the `--code-keyword`, `--code-string`,
`--code-number`, `--code-function`, and `--code-type` theme variables, defined
per theme in `app/styles/tokens.css`. Like all tokens they are readable but not
name-guaranteed.

The Live-mode code toolbar (`.vault-code-tools*`, `.vault-code-tooltip`) and the
editor's fence line decoration (`.vault-cm-code-line`) are editor internals, not
contract — see below.

## Author hook classes

Raw HTML in a document may use `class="snip-*"` for author-defined styling
hooks (e.g. `<div class="snip-hero">`). `snip-*` is the only free-form class
prefix content may introduce; everything else is stripped by
`lib/html-class.ts`.

## Not part of the contract (internal — do not rely on)

- App chrome / layout: `.vault-doc-*` (preview cards), workspace shell classes,
  the document outline (`.vault-outline*`, `.vault-reading-frame`,
  `.vault-reading-content`), any Tailwind utility class.
- Editor internals: `.vault-cm-*`, `.vault-markdown-editor*`, anything under
  `.cm-*`. This includes `.vault-cm-code-line`, `.vault-code-tools`,
  `.vault-code-tools-actions`, `.vault-code-tools-message`,
  `.vault-code-language-select`, `.vault-code-tools-divider`, `.vault-code-tooltip`,
  the Live-mode block edge classes `.vault-cm-code-first` / `.vault-cm-code-last`,
  the idle-block corner chrome `.vault-cm-code-label` / `.vault-cm-code-run`, the collapsed build warnings `.vault-code-run-diagnostics` / `-body`, the diagnostic colours `.vault-code-diag-*`, and the copy buttons `.vault-cm-code-header` / `.vault-cm-code-copy` / `.vault-cm-inline-copy*` — the Live-mode code
  toolbar never renders in a shared or published document, so no snippet should
  target it. The same goes for the run output panel, `.vault-code-run` and its
  `.vault-code-run-*` children, and the stdin box, `.vault-code-input` and its
  `.vault-code-input-*` children: execution input and results are private to
  the user who ran them and never appear in rendered document content at all.
- Extension widgets: `.vault-calendar*`, sticker overlay classes, and Kitchen's
  `.vault-pantry*`, `.vault-ingredients*`, `.vault-cook*`, `.vault-made*`,
  `.vault-food*` and `.vault-kitchen-*` (in `app/styles/kitchen-*.css`). The
  host's `.vault-toast` and `.vault-dock` (an extension's bar fixed to the
  bottom of the screen) are app chrome too.
- Design tokens and theme variables in `app/styles/tokens.css` are readable by
  snippets (`var(--muted-foreground)` etc.) but their names are not guaranteed.

These are excluded from the raw-HTML allowlist and cannot be targeted by content
class attributes; snippet CSS can technically write selectors against editor
classes but they are unsupported and may break.
