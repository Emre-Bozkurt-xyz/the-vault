# Rendered visuals plan: SVG, Mermaid and HTML blocks

> **State, 2026-12-14:** Steps 1-6 and the small steps 4b, 4c and 6b are
> built: SVG, Mermaid and HTML, with or without a script, draw in Read, Live
> (lists and quotes too) and on public pages, and agents hear when a diagram
> won't parse. Left: a real phone and the desktop app (6c), and step 7 only
> if needed. How it works today is in `reference/editor.md`.

## Goal

A document can show diagrams, charts and small interactive pieces, written as
fenced code by a person or by an agent over MCP. A visual is ordinary Markdown
text, so permissions, versions, search, collaboration and the existing MCP
create and edit tools apply to it unchanged.

Not in scope: a map of how notes link to each other, and rendering uploaded
`.svg` / `.html` files (they stay downloads, see `lib/asset-delivery.ts`).

## Syntax

| Fence | Draws | When |
|---|---|---|
| ` ```svg ` | The SVG | Always |
| ` ```mermaid ` | The diagram | Always |
| ` ```html render ` | The HTML | At once if it has no script; otherwise see "Scripts" |
| ` ```html ` | The source, as today | Never draws |

HTML needs the word `render` because plain HTML fences are usually code
samples. SVG and Mermaid fences are almost always meant to be seen, so they
need no word; to show SVG source, use ` ```xml `.

## Decisions

Agreed with the user, 2026-12-14:

1. SVG, Mermaid and HTML that is completely safe draw by themselves on every
   surface, public pages and shared documents included, with no click.
2. Mermaid is a new dependency.
3. **Scripts.** HTML that contains script runs by itself in documents the
   viewer owns. Anywhere else it waits for a click on "Run".

Design choices made while planning:

4. Mermaid is an extension (`extensions/mermaid/`); SVG and HTML are core,
   like code blocks. Core never names the extension.

## What "completely safe" means

Nothing can execute and nothing can load from the network. The browser
enforces this, so it does not depend on our sanitizer being perfect. Three
ways to draw:

**Static** (SVG, and HTML without script). The content is sanitized, then put
in a sandboxed iframe **without** `allow-scripts`, under a policy that blocks
all network loads (`default-src 'none'`, inline styles and `data:` images
only). A `<script>` or `onload` the sanitizer missed still cannot run. This
frame may have `allow-same-origin`, which lets Vault measure its height;
that is safe only while `allow-scripts` is absent. **Never give one frame
both.**

**Mermaid.** Mermaid turns untrusted text into SVG, and has had several
injection bugs under its default settings (e.g. CVE-2025-54881,
CVE-2026-41149). So it never runs in Vault's own page: one hidden iframe per
page with an opaque origin (`allow-scripts`, no `allow-same-origin`, no
network) loads Vault's Mermaid bundle, receives diagram source as data and
returns SVG text. That SVG is untrusted too and goes down the static path.

**Interactive** (HTML with script). An iframe with `allow-scripts` only: an
opaque origin, so no cookies, no access to the page, no Vault API as the
reader. No network, so code must be inline.

Deciding between static and interactive is a check for script, event-handler
attributes, forms and nested frames. A mistake there is a missing feature,
not a hole: the static frame cannot run anything.

Also needed:

- The static frame is `srcdoc` with a blocking CSP in a `<meta>` (the spike,
  2026-12-14: it only narrows the page's policy, and works under the strict one
  when its styles carry the page's nonce). The frames that run script need a
  small Vault route with its own CSP instead, because `srcdoc` inherits the
  page's policy and the strict one blocks inline script.
- `frame-src` moves from the report-only policy to the enforced one, with
  `'self'` added, with step 6: otherwise a script can send data out by
  navigating its own frame. Check every existing provider embed afterwards.
- That route's `frame-ancestors` must allow both Vault and, inside the
  embed editor, Den (`EMBED_FRAME_ANCESTORS`).
- Messages from a frame are checked by `event.source`, parsed with zod, and
  can only report a height, an error or Mermaid's output. Heights are capped.

Remaining risk: a script in an endless loop can freeze the tab in browsers
that do not give sandboxed frames their own process. Hence decision 3.

## Behaviour

- **Theme.** The frame gets Vault's font, colours and a chart palette as CSS
  variables, and updates when the theme changes.
- **Size.** Width of the text column; height follows the content, up to a
  cap, then scrolls. The last height is kept, so the page does not jump.
- **Loading.** Frames mount when near the viewport. Mermaid loads only on
  pages that use it.
- **Live mode.** A block widget like the others: source shows on "Edit
  source" or double-click. No margin on the widget root (invariants).
- **Errors.** A block that fails shows its source and a one-line reason.
- **Static HTML output.** Den's rendered snapshot and no-JavaScript readers
  see the source.

## Agents

No new write tool: agents write fences through the existing ones. Added:

- A user guide at `content/docs` ("Visuals"): when to use which fence, the
  variables, limits, what is blocked, examples. It is the single source.
- `get_visual_guide`, which serves that guide, like `get_snippet_guide`.
- Two lines in `lib/mcp/instructions.ts`.
- Warnings from create and edit when a block uses something that will not
  work (an external script or image, too much code).

Agents cannot see the result. That needs the screenshot service in
`34_SNIPPET_AUTHORING_PLAN.md` step 6, which is a separate decision.

A separate plugin repo (the MCP server plus skills, for all providers) is the
user's idea and is not designed here. Its skills should teach judgement and
call `get_visual_guide` for facts, so the two cannot drift.

## Open steps

| State | Step | Notes |
|---|---|---|
| [x] | 1. Spike the static frame | Done 2026-12-14 in Chromium, Firefox and WebKit, also under a strict page CSP: hostile content neither ran nor loaded, height measuring and links work. WebKit gives the page no events from inside the frame. Not tried in the desktop app |
| [x] | 2. SVG and script-free HTML, in Read and public pages | Done 2026-12-14. `frame-src` enforcement moved to step 6: a script-free frame cannot navigate itself |
| [x] | 3. The same in Live mode | Done 2026-12-14, top-level fences; the drawing stays beside its open source |
| [x] | 4. Guide, `get_visual_guide`, MCP instructions and warnings | Done 2026-12-14; not yet tried from a real chat |
| [x] | 4b. Live mode: fences inside list items and quotes | Done 2026-12-14. Callouts already drew through their own rendering; a fence on a list marker's own line stays source |
| [x] | 4c. Insert menu and slash items for a drawing | Done 2026-12-14: Insert → SVG drawing / HTML block, `/svg`, `/html`, starters in the language menu; Mermaid already had `/diagram` |
| [x] | 5. Fence rendering in the extension SDK, then the Mermaid extension | Done 2026-12-14. The ES-module build, so each diagram type loads its own chunks; colours mapped to the theme |
| [x] | 6. HTML with script | Done 2026-12-14, with `frame-src` enforced. A script can still open a Vault page in its own frame (the policy must allow this site), but as a stranger: no cookies are sent |
| [x] | 6b. Check Mermaid source for agents | Done 2026-12-14: Mermaid's parser in a worker thread, through the SDK's `checkFence`. Not yet tried from a real chat |
| [ ] | 6c. Try it all in the desktop app and on a phone | A phone-sized browser passes (`e2e/visuals.phone.spec.ts`); a real phone and the desktop app wait on the user |
| [ ] | 7. A ` ```chart ` fence (data plus a chart type) | Only if SVG charts prove not good enough |
