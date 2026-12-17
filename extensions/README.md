# Writing a Vault extension

An extension is one folder in `extensions/`. It talks to Vault only through the
SDK in `lib/extension-api`, and Vault's core never names it. Add a folder and
the extension exists; delete it and it is gone. The design and its reasons are
in [`docs/23_EXTENSION_SDK_PLAN.md`](../docs/23_EXTENSION_SDK_PLAN.md); this page
is how to build one.

`extensions/calendar/` (a block) and `extensions/stickers/` (an overlay) are the
reference extensions. Read them alongside this guide.

## The model in one page

**Four modules, one question each.**

| File | Answers | Loaded |
|---|---|---|
| `manifest.ts` | What is this extension? Id, name, permissions, settings, which syntax it owns, command metadata. Plain data. | Everywhere, always |
| `render.tsx` | What do readers see? Block, container, inline and overlay components, link previews, a document pre-pass (`analyze`) and Live-mode drawing (`live`), all as lazy loaders. | Everywhere, statically; each piece loads when a document uses it |
| `editor.tsx` | What do authors use? Commands, toolbar buttons, dialogs, completions. | In the browser, once per session, only for users who enabled it |
| `server.ts` | What runs on the server? State schemas, actions, data a page needs before rendering. | Server only |

Only the manifest is required.

**Rendering follows content; authoring follows the user.** A document that
contains `:::calendar{id=x}` shows the calendar to every reader, including
people who never enabled the extension and anonymous readers of a published
page. Toolbar buttons, slash items and commands appear only for users who
enabled the extension and can edit the document. When deciding where something
goes, ask: is it part of the document, or a tool for writing it?

**Syntax is a directive or a fence.** A block is `:::name{attributes}` on its
own line (`syntax.blocks`), or `:::name{…}` … `:::` with a body
(`syntax.containers`, whose source stays editable in Live mode, drawn by your
`live`). A container also listed in `syntax.widgetContainers` is drawn as a
widget in Live mode instead (see "A widget container" below). An inline value is `:name[…]{…}` (`syntax.inline`). If values depend on
each other across the page, as calc's names do, `analyze` sees every occurrence
in order once and your components read its result. A diagram-style renderer claims a
fence language. Claim names in the manifest's `syntax`; never invent new
Markdown grammar. A document whose extension is gone then still reads as its
source.

## The rules

These are enforced: ESLint for imports, the contract test
(`extensions/contract.test.ts`) for the rest. `npm run lint` and `npm test` tell
you when you break one.

1. **Import only your own folder (relative paths), `@/lib/extension-api` (and
   its subpaths: `/react`, `/server`, `/testing`, `/fx`, `/markdown`, `/codemirror`),
   `@/components/ui/*` and `@/lib/utils`**, plus packages. If you need something
   from Vault that the SDK does not offer, the answer is to add it to the SDK,
   not to reach around it.
2. **Never import a component statically into `render.tsx`.** Use
   `load: () => import("./MyBlock")`. Next bundles every client component a
   server page can reach into that page's entry chunk, so one static import puts
   your extension on every page of the site.
3. **Never touch the database.** Server code gets everything through the
   context the host hands it: state, documents, assets, FX rates. Each is
   gated by the permissions your manifest declares.
4. **Namespace everything** under your id: commands, slash items, actions
   (`vault.calendar.insert`). A mismatch is a type error.
5. **Settings defaults come from the schema.** `defaults`, if you write it,
   must equal `schema.parse({})`.

## Walkthrough

### 1. Scaffold

```bash
npm run ext:new -- stopwatch            # all modules
npm run ext:new -- stopwatch --editor   # just the ones you ask for
```

This creates `extensions/stopwatch/` with working code and a test, and
regenerates the registries. It passes the type check, lint and the contract
test as generated. Replace the `TODO`s.

The registry files (`extensions/manifests.ts`, `registry.*.ts`) are
generated. Never edit them; `npm run ext:registry` (also run before `dev` and
`build`) rewrites them from the folders present.

### 2. The manifest

```ts
export default defineManifest({
  id: "vault.stopwatch",           // vault.<folder>
  name: "Stopwatch",
  version: 1,
  category: "editor",
  description: "One sentence for Settings → Extensions.",
  defaultEnabled: false,
  permissions: ["document:write-extension-state"],
  syntax: { blocks: ["stopwatch"] },
  commands: [{ id: "vault.stopwatch.insert", label: "Insert stopwatch", inserts: true }],
  slashCommands: [
    { id: "vault.stopwatch.slash", label: "stopwatch", title: "Stopwatch",
      directive: "stopwatch", run: { command: "vault.stopwatch.insert" } },
  ],
  settings: { schema: stopwatchSettings, sections: [/* fields */] },
});
```

`settings.sections` become the extension's settings page automatically.

### 3. A block

```tsx
// render.tsx
export default defineRender(manifest, {
  blocks: {
    stopwatch: { form: "leaf", live: "widget", load: () => import("./StopwatchBlock") },
  },
});
```

```tsx
// StopwatchBlock.tsx
"use client";

export default function StopwatchBlock({ ctx, attributes, links }: BlockProps) {
  const { value, set } = useExtensionState(ctx, `stopwatch:${attributes.id}`, {
    schema: stopwatchStateSchema,
  });
  // ...
}
```

The same component renders in Read mode, on public pages and as the Live-mode
widget. `ctx` tells it where:

- `ctx.surface`: `workspace`, `public`, `share`, `guide` or `embed`.
- `ctx.canEdit`: false everywhere except the Live-mode widget of an editor.
  `set` is a no-op when it is false, so call it unconditionally.
- `ctx.documentId`: null when the block renders outside its document (inside
  an embed of another document, a preview). Show a notice then, never state.
- `ctx.settings`: the viewer's settings, or schema defaults if they have not
  enabled the extension.
- `ctx.enabled`: whether the viewer enabled the extension, for authoring
  affordances inside rendered content.

Render Markdown inside a block with `ExtensionMarkdown` from
`@/lib/extension-api/react`, passing `links`. Call your own server actions with
`useExtensionAction(ctx, "vault.stopwatch.someAction")`. To open another
document from a block, link to `/docs/<id>` and call `navigateWorkspace(href)`
(same module) on a plain click: it routes without a reload, also from a
Live-mode widget, which renders outside Next's router.

The host handles lazy loading, Suspense, source reveal in Live mode, fenced-code
exclusion, and errors: a block that throws shows its source, never a broken
page.

### A widget container

When the body is data a person should edit through controls rather than as
text (Kitchen's `:::pantry` list), list the container in
`syntax.widgetContainers` and give it `{ form: "container", live: "widget" }`.
The component then replaces the container's lines in Live mode, like a leaf
block, and its source reveals the same way. Where the viewer can edit, it gets
`editBody`:

```tsx
editBody?.((body) => body.replace("- 2 Eggs", "- 1 Eggs"));
```

`update` receives the body as the editor holds it *now* (not the possibly
stale `body` prop) and returns the new body; the host applies only the
changed span, as one undo step, merged with collaborators. Find your item
again inside `update` rather than trusting a line number from render. The
widget keeps its React state across its own edits. `editBody` is absent in
Read mode, on public pages and for viewers, and Read mode passes every block
`canEdit: false`: render read-only then. A widget that should still work in
Read mode writes through its own UI action, which checks access on the server
(`documents.update` throws for viewers); let the server say whether the viewer
may edit before showing controls. Kitchen's pantry does this with
`widgetContext` (`self.canEdit`) and `editPantry`.

### A drawn fence

To draw a code block in place of its code, as Mermaid does, claim its language
in `syntax.fences` and give it a component:

```tsx
// render.tsx
fences: { mermaid: { load: () => import("./MermaidFence") } },
```

It receives `{ ctx, name, source, showSource }` and renders in Read mode, on
public pages and in Live mode, where it is a widget whose source opens like any
block's, with the drawing kept below. It never renders on the server: readers
without JavaScript get the source. `ctx.canEdit` is true only in Live mode,
where clicks select the block and reach nothing inside it.

`source` is untrusted: a stranger's public page runs your component on it. From
`@/lib/extension-api/react`:

- `DrawnVisual` (`kind="svg"`) shows SVG from anywhere in a frame where nothing
  runs or loads. Never put generated markup in the page yourself.
- `createSandboxTool({ code })` runs a library in one hidden, isolated frame and
  gives you `call(input)`. Use it for anything that parses text into markup. The
  library is never imported: list it in `vendor.json`, and
  `scripts/copy-extension-vendor.mjs` serves it from `/vendor/`.
- `useVisualTheme(ref)` has the page's colours (as hex), fonts, and the CSS to
  measure text under.
- `VisualSource` shows the source with the reason it isn't drawn.

### Toasts, a dock, and the keyboard

Three host parts for blocks that people act on, from `@/lib/extension-api/react`.
They work wherever the block renders (Live widget, Read mode, public pages):

```tsx
// One toast at the bottom of the screen, replacing any other: above the phone
// navigation, the keyboard and any dock, wherever the block is scrolled.
showToast({ message: "Eggs used up", undo: () => putBack() }); // also tone: "error", durationMs (5s)

// One bar fixed to the bottom of the screen while the block is on screen.
const rootRef = useRef<HTMLElement | null>(null);
return (
  <section ref={rootRef}>
    {/* … the block … */}
    <ExtensionDock ctx={ctx} anchorRef={rootRef} label="Add to Dans" className="my-dock">
      <input placeholder="Add or find…" />
    </ExtensionDock>
  </section>
);

// What covers the bottom of the screen, in px, for your own sheets.
const { keyboard, bottomChrome, visibleHeight, visibleTop } = useViewportInsets();
```

- **`showToast`** is the same toast the app uses (`lib/workspace-toast`); the
  root layout mounts it, so it works on every surface. `undo` adds an Undo
  button that runs it and closes the toast. Never draw your own toast: one
  positioned inside a block is off screen in Live mode, where `position:
  sticky` inside a widget does nothing.
- **`ExtensionDock`** renders its children in a portal on `document.body`,
  fixed above the phone navigation and the on-screen keyboard (it follows
  `visualViewport`), as wide as the `anchorRef` element, while enough of that
  element is on screen. Only one dock shows at a time: the one being typed in,
  else the block nearest the middle of the screen. Because it is outside the
  editor, typing in it never reaches the document, and its children do not
  inherit your block's CSS: style them through `className`. While any dock is
  registered the workspace pane gets room at its end, so the block's last
  rows can scroll clear of it. Outside the workspace (`ctx.surface` other than
  `workspace`) it renders its children inline where you put it, so put it
  last in the block. Kitchen's pantry bar is the example
  (`extensions/kitchen/pantry/PantryDock.tsx`).
- **`useViewportInsets`** returns `keyboard` (px the on-screen keyboard
  covers), `bottomChrome` (the phone navigation), `visibleHeight` and
  `visibleTop` (the visual viewport). Kitchen's `Sheet`
  (`extensions/kitchen/ui/Sheet.tsx`) uses it to stay above the keyboard.

### 4. An overlay

An overlay is a layer drawn over the whole document, like stickers. Declare its
id in the manifest (`overlays: [{ id: "vault.stopwatch.overlay" }]`), then give
it two components:

```tsx
// render.tsx: what every reader sees, read-only
overlays: { "vault.stopwatch.overlay": { load: () => import("./StopwatchDisplay") } },

// editor.tsx: what authors get; replaces the read-only one where they can edit
overlays: { "vault.stopwatch.overlay": StopwatchLayer },
```

Both receive `{ ctx, links }`. Position things with `OverlayItem` from
`@/lib/extension-api/react` (document-surface coordinates; pass
`interactive={false}` for display-only items so text beneath stays
selectable). The read-only overlay renders wherever the document has your
state, for readers who never enabled the extension too.

The editor and read/public pages space text differently, so a fixed `top`
lands beside different words on each. To keep an item beside its text, anchor
it with `useOverlayAnchors()`: store `anchorAt(top)` (an `OverlayAnchor`, the
line plus an offset; `overlayAnchorSchema` from `@/lib/extension-api` for your
state schema) whenever the item is placed or moved, and render at
`resolve(anchor) ?? top`. The anchor follows its line when text is added above
it. Pass `anchorAt(top, { left, width })` to anchor horizontally too (`x`, the
item's centre as a share of the column's width) and render at
`resolveLeft({ left, width, anchor })`, which also keeps the item on screen,
so one placed in a wide editor's margin tucks in on a phone (`viewportWidth`
helps scale items down there). Stickers do this (`extensions/stickers/StickerLayer.tsx`), including
anchoring items saved before anchors existed, once the editor's layout has
settled (`surface === "editor"`, `measuredAt(top)`).

### 5. Commands and toolbar

```tsx
// editor.tsx
export default defineEditor(manifest, {
  commands: {
    "vault.stopwatch.insert": (editor) => editor.insertBlock(`:::stopwatch{id=${newId()}}`),
  },
  toolbar: [{ command: "vault.stopwatch.insert", label: "Insert stopwatch", icon: Timer }],
});
```

Every manifest command needs a handler (a type error otherwise). Commands reach
the author three ways with no extra code: the toolbar, slash items that `run`
them, and the command palette. `toolbar` items appear in the editor toolbar's
Insert menu, grouped under your extension's name, with their icon and label
(a leading "Insert" is dropped there: "Insert stopwatch" reads "Stopwatch").

Inserting belongs to the editor, so a command that puts something new into the
document (Markdown at the cursor, or an object on the page such as a sticker)
says `inserts: true` in the manifest. The palette leaves it out, so give it a
slash item or the `/` menu cannot reach it either. Commands that only act, such
as "Toggle sticker layer", leave `inserts` unset and stay in the palette.

A command gets two host services beyond the editor text:

- `await editor.pickAsset({ kinds: ["image"] })` opens the user's asset
  library and resolves to the chosen asset, or null.
- `context.emit("name", payload)` sends a **session event** to your own
  components on this document, received with
  `useSessionEvent(ctx, "name", handler)`. This is how stickers' "Add sticker"
  hands the picked image to its overlay. Events never reach another extension.

### 6. Server

```ts
// server.ts
import "server-only";

export default defineServer(manifest, {
  state: [{ version: 1, schema: stopwatchStateSchema }],
  actions: [/* agent actions; `agent: false` for UI-only ones */],
  loadRenderData: async (context) => null, // data a page must fetch first
  checkFence: async ({ name, source }) => null, // a fence you draw, written by an agent
});
```

`checkFence` is for extensions that claim `syntax.fences`: agents can't see
what they draw, so when an MCP write adds one of your fences, return a short
message if it will not draw (Mermaid returns its parse error), or null. It
runs on the server for each new fence, so keep it quick, and never let it
throw or hang (Mermaid parses in a worker thread with a time limit).

Actions are what MCP agents call, and what your own UI calls through
`useExtensionAction`: one permission-checked dispatcher for both.

Agents first see each action's `title`, then, when they ask for your extension,
every action's `description` and input as a short type. So put what a field
means in its `.describe()`, and return only what is so: a list of fifty rows
should not carry fields that are empty or false. `agentGuide` (a string beside
`actions`) comes with that list: a few lines on which action answers which
request and how they go together. Kitchen and Tasks have one.

Beyond state, the context offers, each gated by the action's permissions:

- `documents.listWithMarkdown({ folder? })` and `documents.read(id)` (with
  `document:read`): documents the user can open, with their Markdown.
- `documents.update(id, update)` (with `document:write`): read-modify-write on
  the live document; `update` gets the text collaborators see and returns the
  new text, applied as a minimal change. Throws when the user cannot edit.
- `documents.create({ title, markdown, folder?, inTemplate? })` (with
  `document:write`): a new document the user owns. `folder` is an id or a
  display path ("Food/Mains") and throws unless the user can see it and add
  to it; `inTemplate` starts from the folder template that applies, with
  `markdown` placed at its `{{cursor}}`. Returns its id and path. Kitchen's
  `saveRecipe` uses both.
- `updateSettings(patch)` (mutating actions of an extension with settings):
  merges into the acting user's own settings for this extension, validated by
  the manifest schema, and tells their open tabs. For a choice made in the
  extension's UI or through an agent ("I'm cooking at …").

Dates for extensions are in `@/lib/extension-api/dates`: day keys and the
natural date grammar Tasks uses (`parseNaturalDate(text, today, { direction:
"past" })` reads "yesterday", "3 days ago", "last fri").

**State that refers to the user's files.** If a state stores asset ids (a
sticker's image, a background photo), say how to find them, so Vault can warn
before someone bins or deletes a file your extension still uses and list the
document as "Title · Your extension":

```ts
state: [
  defineState({
    key: "layout",
    version: 1,
    schema: stickersStateSchema,
    assetIds: (state) =>
      Object.entries(state.items).map(([id, item]) => ({ assetId: item.assetId, locator: id })),
  }),
],
```

Return bare ids, or `{ assetId, locator }` to make the warning's link show the
item: `locator` is your own handle for it (Stickers uses the sticker id). When
someone follows the link, your layer receives it once it is ready:

```ts
useRevealRequest(ctx, (stickerId) => revealSticker(stickerId), status !== "loading");
```

Scroll the item into view and make it noticeable (`extensions/stickers/reveal.ts`
keeps re-checking for a few seconds, since the document text that gives the page
its height can load after your state).

`defineState` only types `assetIds` with your schema; a plain object works too.
An extension with the `asset:read` permission must give every state either
`assetIds` or `noAssetIds: true` (the contract test fails otherwise). Vault
finds candidate rows with a text match, then runs your schema and `assetIds`
on them; a throw is treated as "uses none".

An extension with `document:read` may also define `loadWorkspaceAgendaEvents`
in `server.ts`. The host passes that extension's state rows from documents the
viewer owns, a day range, the viewer's settings for the extension, and
`documents.listWithMarkdown` (read-only, the viewer's own reach) for dates
written in document text. Return dated, read-only items for the Tasks agenda,
synchronously or as a promise; a throw drops only your items. Calendar's
implementation reads state; Kitchen's reads its pantries' text.

## Testing

- **Unit tests** live next to the code. `runCommand(editor, commandId, "text|")`
  from `@/lib/extension-api/testing` runs a command against a bare editor state
  and returns the Markdown and the session events it emitted; `|` marks the
  cursor, and a `pickAsset` option answers the asset picker.
  `createTestContext(manifest)` builds a render context. Components that use the
  SDK hooks import fine in tests: the server actions behind them are stubbed.
- **The contract test** checks every extension automatically: manifest
  invariants, unique syntax claims, no static client imports in render modules,
  every claimed block rendered, every command handled, fixture state valid.
- **Fixtures** are sample documents in `fixtures/<name>.md`, with optional
  state in `fixtures/<name>.state.json` and optional render data (what your
  `loadRenderData` returns on a real page) in `fixtures/<name>.data.json`:

  ```json
  { "stopwatch:a": { "visibility": "public", "state": { "startedAt": "@today" } } }
  ```

  `"@today"`, `"@today+N"` and `"@today-N"` become day keys relative to now.

- **The playground** at `/dev/extensions` (development only) renders every
  fixture four ways from in-memory state: Live, Read, Public (public state only)
  and with the extension disabled. It has a settings panel generated from your
  manifest and buttons for your commands. Use it to check the
  render/authoring split and visibility rules without two accounts and a
  published page.

## Not supported yet

The SDK grows with each extension moved behind it (plan §14):

- **Styles** live in `app/styles/`, following
  [`docs/CSS_CONTRACT.md`](../docs/CSS_CONTRACT.md): in `components.css`, or,
  for a large extension, in its own files imported by `app/globals.css` right
  after it in the same `components` layer (Kitchen's `kitchen-*.css`).
  Extensions do not ship their own stylesheet yet.

If your extension needs one of these, build it into the host first, generally,
for every extension. Never special-case your extension in core.
