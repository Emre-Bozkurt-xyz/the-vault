# Code completion plan: autocomplete inside code blocks

> **State, 2026-12-14:** Agreed: the user said yes to the recommendations below
> and no to language servers. Progress is in "Open steps".

## Goal

While writing a code block, offer the names that fit: the language's own words,
names from the block, the standard library, and, in drawn `svg` and
`html render` blocks and in CSS snippets, the variables and classes Vault
provides. Every language gets something useful. Nothing pops up while somebody
writes prose.

Not in scope: errors and warnings while typing, go to definition, rename,
completion from packages the runner does not have, AI completion.

## Does this need an LSP?

**No for most of it. Only completion after a dot needs to know types, and the
two languages where that is affordable can do it in the browser, without an
LSP server.**

- **Keywords, names in the block, HTML tags, CSS properties and Vault's
  variables** need a syntax tree or a word list. CodeMirror already has the
  tree, and several language packages already ship completions. Vault loads
  those packages and then switches their completions off (next section).
- **`math.` or `Math.`** names a known module or class. A list generated from
  the runner's own toolchain answers it without types.
- **`xs.` where `xs` is a variable** needs the type of `xs`. That takes a real
  language service. TypeScript's costs 0.8 MB and about 50 MB of memory in a
  browser worker. Python's costs 2.7 to 4.8 MB and 140 to 530 MB.
- **Java, C, C++ and Haskell** have no browser service worth shipping today. A
  server could do it, but one idle Java server took about 800 MB here, per
  user, and all of them would be a new way in for untrusted code.

The styling half is as easy as it looks, with one catch: the variables differ
per place, so it needs two lists, not one.

## What happens today

Measured 2026-12-14 in Chromium with the repo's packages and its
`code-languages.ts`.

1. `MarkdownEditor.tsx` (about line 1857) passes `override`, and CodeMirror
   then ignores every completion a language package registers. Inside a fence
   the only code source left is `htmlCompletionSource`.
2. That source does not check the language, and CSS and HTML trees share node
   names. **In a `css` block, typing `col` offers the HTML tags `col` and
   `colgroup`, and Enter inserts one instead of starting a line; `di` becomes
   `div`.** The same happens in `<style>` and `style=""`. This is a live bug.
3. Ctrl+Space in a Haskell, C# or shell block offers `<a`, `<abbr`, ….
4. In an `svg` block, `<sv` offers HTML tags (no `svg`, `rect` or `path`),
   attributes are HTML's, and `fill="` offers nothing.
5. **Removing `override` is not the fix.** CodeMirror's Markdown package mounts
   a fence's parser but not the extension holding its completions. HTML, CSS
   and JavaScript would come back, because `html()` bundles them; Python and
   SQL would not, and Vault's own menus would need registering again.
6. `OfficialDocEditor.tsx` has only `htmlCompletionSource`. It mounts no fence
   languages, so it is out of scope until it does.
7. The snippet editor (`components/settings/SnippetCssEditor.tsx`) has no
   `override`, so it already completes CSS properties, values and the snippet's
   own variables. It knows no Vault variable, class, `:scope` or `:theme()`,
   and offers properties the compiler then drops.

## What each tier gives each language

(a) shipped by the CodeMirror package, (b) from the block itself, (c) generated
list, (d) language service in a browser worker, (e) LSP server. **Bold** is what
this plan builds.

| Language | (a) Shipped today | (b) From the block | (c) List | (d) Worker | (e) Server |
|---|---|---|---|---|---|
| JavaScript, JSX | **Keywords, snippets, local names by scope** | in (a) | **Globals** | **TypeScript** | not needed |
| TypeScript, TSX | **The same, plus type keywords** | in (a) | **Globals** | **TypeScript** | not needed |
| Python | **Built-ins, a few snippets, local names by scope**; no `return`, `pass`, `else` | in (a) | **Keywords, modules and their members** | ty or basedpyright, later | pyright |
| Java | nothing | **Names** | **Keywords, `java.base` classes, static members** | none found | jdtls |
| C, C++ | nothing | **Names** | **Keywords, headers, `std::` names** | clangd, 126 MB | clangd |
| C# | nothing, stream mode | **Names** | **Keywords** | none researched | not planned |
| Haskell | nothing, stream mode | **Names** | **Keywords, Prelude and common `base` modules** | none found | HLS |
| Shell | nothing, stream mode | **Names, variables** | **Keywords, built-ins** | none researched | not planned |
| HTML | **Tags, attributes, values, close tags** | **Ids and classes** | in (a) | not needed | not needed |
| SVG | HTML's, wrong here | **Ids and classes** | **Tags, attributes, values, variables** | not needed | not needed |
| CSS | **Properties, about 560 values unsorted, own variables** | in (a) | **Values per property** | not needed | not needed |
| SQL | **Keywords**; tables and columns if given a schema | **Tables from `CREATE TABLE`** | in (a) | not needed | not needed |
| JSON, YAML | nothing | **Keys already used**, on request | none | schemas, no use here | not needed |
| Markdown | HTML tags | nothing | none | not needed | not needed |

**Names from the block** for languages without a usable tree is one function:
the distinct words in `codeFenceAt().source`, leaving out comments and strings.
The stream modes still mark those, so Haskell, C# and shell work too.

**JavaScript globals**: `scopeCompletionSource(globalThis)` ships with the
package and even completes `Math.`, but it reads the browser's globals
(`document`, `alert`), which Run's Node does not have. So the list is
generated from Node, and that source can serve it.

**Other blocks in the note** are not searched for languages that run. Run
executes one block alone, so a name from an earlier block would be a suggestion
that fails. SQL is the exception (a `CREATE TABLE` above describes the query
below), and it does not run.

## Where the lists come from

Generate them from the **runner images**, so a suggestion is something Run
accepts. A script, run by hand when an image changes, writes one JSON file per
language, committed and loaded only when that language is used.

| Language | Source | Measured size | Licence |
|---|---|---|---|
| Python 3.12 | `inspect` over about 40 modules and the basic types | 1,248 module members, 156 methods: 41 KB, 11 KB compressed | PSF; names and signatures, no docstrings |
| Java 21 | `javap -public` over 10 `java.base` packages | 628 classes, 6,328 members: 161 KB, 24 KB compressed | GPLv2 with Classpath Exception; names and parameter types, no Javadoc |
| C, C++ | [LLVM's symbol map](https://github.com/llvm/llvm-project/blob/main/clang/lib/Tooling/Inclusions/Stdlib/StdSymbolMap.inc), which also names each header | 3,976 entries for C++ | Apache-2.0 with LLVM exception; generated from cppreference |
| Haskell | `ghci :browse` in `haskell:9.6` | not measured | BSD-3-Clause |
| CSS | `css-tree`, already a dependency, whose data comes from `mdn-data` | 575 properties with their keywords: 40 KB, 6 KB compressed, SVG's included | MIT; CC0-1.0 |
| SVG | hand-written, or [svg-element-attributes](https://www.npmjs.com/package/svg-element-attributes) as a check | about 30 elements people use, of 95 | ours; MIT |

The Python and Java figures come from the laptop's CPython 3.13 and JDK 21, not
the images. Copying names without documentation text is the cautious reading of
those licences, not legal advice.

Member lists answer only when the text before the dot is certain: an imported
module (`math.`, `import numpy as np` does not count), or a class name
(`Math.`). For `xs.` they stay quiet rather than offer 6,000 guesses.

## Language services in a browser worker

Measured on the laptop in Chromium: compressed download (Brotli), time from
starting the worker to the first answer, later answers, and growth of the tab's
memory.

| Service | Download | First answer | Later | Memory | Licence and state |
|---|---|---|---|---|---|
| TypeScript 6.0.3, ES2023 library | 0.80 + 0.04 MB | 0.37 s | 3-9 ms | +52 MB | Apache-2.0. Last JavaScript version |
| The same with the DOM library | 0.80 + 0.29 MB | 0.51 s | 5-6 ms | +105 MB | |
| [basedpyright](https://www.npmjs.com/package/browser-basedpyright) 1.40.2 | 2.7 MB | 1.4 s | 3-400 ms | +528 MB, two workers | MIT, active |
| [ty](https://github.com/astral-sh/ty), WASM build | 4.8 MB | 0.35 s | 4-160 ms | +143 MB | MIT, [1.0 on 2026-12-01](https://newreleases.io/project/pypi/ty/release/1.0.0) |
| [clangd](https://github.com/guyutongxue/clangd-in-browser) | 25.9 MB (126 MB unpacked) | not run | | not measured | MIT port, by one person |
| [vscode-css-languageservice](https://www.npmjs.com/package/vscode-css-languageservice) 6.3 | 0.13 MB | 6 ms, no worker | 1-3 ms | not measured | MIT, active |
| [vscode-html-languageservice](https://www.npmjs.com/package/vscode-html-languageservice) 5.6 | 0.09 MB | not run | | not measured | MIT, active |

- **TypeScript** is the one clear win. It also serves plain JavaScript. The
  catch is its future: [TypeScript 7](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)
  is native code and "does not ship with an API"; the
  [7.1 WebAssembly package](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-rc/)
  is experimental and its `tsc.wasm` is 52.6 MB (10.9 MB compressed). So the
  worker stays on 5.9 or 6.0. For completion that is fine for years.
- **Python**: ty is the better fit, with a direct
  `workspace.completions(file, position)` call and a quarter of basedpyright's
  memory. But Astral publishes no npm package. The one named `ty_wasm` was
  uploaded once, in May 2026, by an account I could not tie to Astral. I used it
  to measure; **do not depend on it**. The safe route is building it from
  [Astral's source](https://github.com/astral-sh/ruff/tree/main/playground),
  which puts a Rust build in our hands.
- **clangd** also needs `SharedArrayBuffer`, so cross-origin isolation for the
  whole page, which is likely to break the YouTube and Spotify embeds (not
  tested). No.
- **CSS and HTML services** are small and good, but `css-tree` gives the same
  values in 6 KB, and neither knows Vault's variables or the snippet
  compiler's rules. Not needed.
- **JSON and YAML services** complete from a schema. A note has none.

**Content policy.** Vault's enforced policy has no `script-src`, so nothing is
blocked today. Under the strict one (tested in Chromium with a nonce and
`strict-dynamic`): a worker from our own origin starts without a `worker-src`,
and runs WebAssembly even though the page itself may not, because a worker
follows the headers of its own file. So `wasm-unsafe-eval` never has to reach
the page. If the strict policy is ever sent on `/_next/static` too, that
response needs it. Add `worker-src 'self'` for clarity. TypeScript needs none of
this. Firefox and WebKit were not tested.

**Next 16 and Turbopack.** `lib/code/format-client.ts` already runs Prettier in
a module worker, so the shape works. TypeScript's bundle was measured with
esbuild; under Turbopack it is untested, and is the first thing that slice
checks.

**Phones** never start a service. The worker starts on the first dot in a
JavaScript or TypeScript block, only with a fine pointer and without "save
data", and stops after two idle minutes.

**A fence as a file.** One virtual file holds the body of the block the caret is
in, with list or quote prefixes removed, as `codeFenceAt` gives it. A small
helper maps offsets both ways, line by line. The document around it never
reaches the service. A result counts only if the block's text has not changed
since the request. [`@codemirror/lsp-client`](https://codemirror.net/docs/ref/#lsp-client)
(84 KB) is not used: it converts positions from the editor's own lines, so it
assumes the whole editor is the file.

## LSP servers on the mini-PC

One server each, one small file, measured on the laptop (Windows, not under
gVisor). The mini-PC (Intel N150, 16 GB, about 13 GB free when measured in
`22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` §6.1) is slower.

| Server | First answer | Memory after answering | After 15 s idle | Notes |
|---|---|---|---|---|
| pyright 1.1.414 | 0.8 s | 113 MB | 82 MB | Smaller than expected |
| clangd 23.1 | 0.3 s | 70 MB | 60 MB | A floor: it found no C++ headers here |
| jdtls 1.50 | 5.6 s, 22 s of CPU | 388 MB | **810 MB** | [Example command](https://github.com/eclipse-jdtls/eclipse.jdt.ls) sets `-Xmx1G`; current versions need Java 25 |
| HLS 2.15 | not run | not measured | | The [Linux download](https://github.com/haskell/haskell-language-server/releases) is 267 MB. Published figures are for huge projects ([3.5 to 12 GB](https://well-typed.com/blog/2023/09/hls-work)) |

- **Cost.** A server holds one user's files, so this is per user and language.
  A Java server alone needs about the 1 GB a whole Java run is allowed,
  and keeps it while the note is open.
- **Sessions.** The runner is a job queue: claim, run, destroy. A language
  server lives for minutes with state. It would need a WebSocket route with its
  own sign-in check, a session table, limits, an idle timeout (say two minutes,
  so the 5.6 s start comes back often) and a proxy route. Little of the job
  queue is reusable, beyond the images and the sandbox flags.
- **Isolation.** These tools are built for code you trust. clangd opens any file
  an `#include` names. Template Haskell can run
  [any IO while compiling](https://hackage.haskell.org/package/template-haskell-2.20.0.0/docs/Language-Haskell-TH-Syntax.html#v:runIO),
  and a checker that loads such a module does it on opening. Each session would
  need its own network-less gVisor sandbox, as jobs have, on the host that also
  runs Postgres.
- **Who.** Anyone can sign up, so it could only be for accounts an admin granted
  code execution: a lot of machinery for very few people.

A cheaper half-step, sending one completion as a runner job, fails on speed: a
warm job takes 254 ms for Python and 2.7 s for Java before the server starts.

**Recommendation: no.** Revisit only if Java or C++ notes become daily work, and
then for one language.

## Vault's variables and classes

### One index per surface

`--chart-1` is a blue in a drawing and a grey in a snippet, so a shared list
would lie. Two indexes, each derived from what really applies:

| Surface | Offers | Source of truth | Test that keeps it true |
|---|---|---|---|
| `svg` and `html render` blocks: `<style>`, `style=""`, SVG `fill`, `stroke`, … | `--foreground` and the other shared colours, `--radius`, `--font-*`, `--chart-1` to `--chart-8`, the block's own | New `lib/visuals/variables.ts` (name, one-line use, group). `visualTheme()` builds the frame's `:root` **from it** | Unit: every app variable named exists in `tokens.css`; the guide's table lists exactly the index. Playwright: a drawn frame defines every name, in light and dark |
| CSS snippets | The guide's tokens first, then the rest; `--callout-color`, `--callout-icon`, `--vault-doc-line-height`, the snippet's own `--snip-*` | `lib/snippets/variables.ts`, given descriptions | `variables.test.ts` already compares it with `tokens.css`. Add: each `--callout-*` and `--vault-doc-*` offered appears in `app/styles` |
| Plain `css` and `html` blocks | Only the block's own variables | none | They are code samples; nothing of Vault's applies |

`lib/snippets/variables.ts` accepts any name starting `--callout-` or
`--vault-doc-`. Completion needs real names, so the index lists them and the
prefix rule stays for the compiler.

The snippet editor also gets, each from the code that decides it:

- **Classes** after a dot: a new `lib/snippets/classes.ts`, tested against the
  tables in `CSS_CONTRACT.md` and the snippet guide, so a class in only one of
  the three fails.
- **`:scope` and `:theme(…)`**: `snippetThemeConditions`, already exported.
- **Properties**: only those the compiler keeps, and inside `:scope` only the
  root's list. Both sets move from `compile.ts`, which is server-only, to a
  small shared module.
- **Callout types** in `[data-callout-resolved="…"]`.

### Where it opens

- `var(` opens the list at once. CodeMirror's CSS source waits for `--`.
- `fill="`, `stroke="`, `stop-color="`, `color="` offer `var(--chart-1)`, …,
  `currentColor` and `none`. The tree sees a plain string here, so this is a
  small source of our own.
- `display: ` offers that property's values, not all 560.
- `<rect ` offers SVG's attributes, with presentation attributes last.
- `href="#` and `class="` offer ids and classes from the same block.

### Swatch

Worth it: CodeMirror's `addToOptions` draws a 12 px square before a colour. The
value is read when the menu opens: for a snippet from the page's computed style,
for a drawing from the function that builds its theme, so the two surfaces show
different squares for `--chart-1`. `--callout-color` is three numbers and shows
as `rgb(…)`. Fonts and sizes show their value as text.

### For agents

Completion itself is for people. The index helps agents in two places:

- **A wrong variable is reported.** `visualWarnings` (`lib/visuals/check.ts`)
  can say "`--chart-9` is not a variable here" when a block reads a name that is
  neither in the index nor defined in it. Snippets already do this; drawings
  fail silently today. This is the real gain.
- **The guide cannot go stale.** `get_visual_guide` serves the page people read.
  Keep that table as text and test it against the index; generating it would
  make the page harder to edit for nothing.

## How it behaves

- **One entry point.** A single `fenceCompletionSource` in `override` finds the
  language under the caret (the innermost one, so CSS inside an SVG is CSS) and
  calls that language's sources, imported directly. `htmlCompletionSource`
  moves behind it, and still serves raw HTML in prose. Prose menus stay shut
  inside code through `isInsideCode`, as the invariant requires.
- **Opens by itself** after two letters of a name, and at once after `var(`,
  `--`, `<`, a dot that has an answer, or an opening quote in a known attribute.
  Never in a comment or string, or when the only match is what is already typed.
- **Only on Ctrl+Space** in JSON, YAML, Markdown, shell and plain text, and on an
  empty line anywhere.
- **Tab accepts.** With no menu it indents, as now.
- **Enter starts a new line**, unless the arrow keys moved through the menu. In
  a test with Python's shipped source, typing `t` and Enter replaced the letter
  with `total`. Outside code, Enter accepts as today. This needs
  `defaultKeymap: false`, `completionKeymap: false` in `basicSetup`, and the
  other default keys bound again, because CodeMirror's Enter has the highest
  precedence.
- **Escape** closes the menu until the next word.
- **Source and Live** behave the same; the block's text is ordinary text in
  both. A drawing redraws 250 ms after typing stops, so an accepted colour shows
  by itself. The menu must not cover the block's toolbar.
- **Phones**: the same menu, by tap, at most five rows so the keyboard and caret
  stay visible. Accepting must not interrupt composition
  (`e2e/live-composition.spec.ts`).
- **Collaboration**: the menu is local, and accepting is one normal edit. Remote
  edits elsewhere leave it open; CodeMirror closes it when one touches the word.
- **Speed**: in a 205 KB note with a 34 KB Python block, local names took 1.4 ms
  the first time and nothing measurable after (cached per syntax node); reading
  every word took 0.4 ms. Blocks over 128 KB get shipped sources only. The
  source must be created once, outside render, so the editor's extensions keep
  their identity.
- **Off switch**: one setting, "Suggest while typing in code". Ctrl+Space always
  works.

## Recommendation

**Build first (steps 1-3).** They fix a live bug, need no dependency, and
deliver the half the user called easy, for people and for agents' warnings.

**Then (steps 4-5)**, so every runnable language has something.

**Later, with a yes (step 6).** TypeScript in a worker, for real completion after
a dot. Wait with Python until lists prove too weak; then build ty ourselves, or
use Astral's package if one exists by then.

**Say no to:**

- LSP servers on the mini-PC: too much memory and attack surface for one or two
  users.
- clangd in the browser: 26 MB, and it puts the embeds at risk.
- basedpyright in the browser: half a gigabyte for one note.
- Pyodide for completion: a whole Python runtime, where ty needs none.
- The CSS, HTML, JSON and YAML services: our lists do the same or better here.
- Names from other blocks, except SQL: they would suggest code that fails.

## Decisions for the user

| # | Question | Recommendation |
|---|---|---|
| 1 | Enter inside code starts a new line unless the arrows were used; Tab accepts. Outside code nothing changes | Yes |
| 2 | Open by itself in code, with a setting to turn that off | Yes, on by default |
| 3 | TypeScript as a **runtime dependency**, loaded on demand (0.84 MB, about 50 MB of memory, not on phones). It is a dev dependency today (5.9.3), held below 7 | Yes, after steps 1-5 |
| 4 | Commit generated standard-library lists (names and signatures, no documentation text) | Yes |
| 5 | Python types in the browser: ty, built by us from Astral's source (4.8 MB, +143 MB) | Not now |
| 6 | LSP servers on the mini-PC, a **new service** | No |

Steps 1 to 3 need only decisions 1 and 2.

## Open steps

Each ships alone. All also run types, lint, unit tests and a build.

| State | Step | How it is verified |
|---|---|---|
| [ ] | 1. `fenceCompletionSource`: route by the language under the caret; turn on the shipped HTML, CSS, JS, TS, Python and SQL sources; fix tags offered in CSS and `<a` in other languages; Enter and Tab rules; the setting | Unit table: language, text with a caret, expected first suggestions, including `col` in CSS, `pr` in Python and nothing in comments. Playwright, Live and Source: Enter after `t` makes a line, Tab accepts, `/`, `[[`, `:::` and calc menus unchanged; composition and click specs pass |
| [ ] | 2. `lib/visuals/variables.ts` as the one list behind the frame and completion; `var(`, `fill="` and the like in drawn blocks; swatches; unknown-variable warning for agents. Start after the current work on `visual-theme.ts` lands (it now exports `sharedColorNames`) | The tests in "One index per surface". Playwright: `fill="` then Tab draws the bar in that colour; `--chart-1` swatch differs from the snippet editor's. Unit: `--chart-9` warns, a variable defined in the block does not |
| [ ] | 3. Snippet editor: variables, classes, `:scope`, `:theme()`, allowed properties. Values per property from `css-tree`, for snippets and blocks; SVG tags and attributes | Unit: every offered property and class survives `compileSnippet`; the generated value file matches a fresh run; every SVG tag offered survives `parseVisual` (browser test). Size check: value file under 10 KB compressed |
| [ ] | 4. Names from the block, and keywords, for Java, C, C++, C#, Haskell, shell; missing Python keywords; SQL tables from `CREATE TABLE` | Unit per language, with names in comments and strings left out, and blocks inside lists and quotes. Time on a 128 KB block under 5 ms |
| [ ] | 5. Standard-library lists from the runner images, loaded per language | The script's output matches the committed files. One generated program per language uses a sample of the names and runs. No list in the first load (bundle check) |
| [ ] | 6. TypeScript in a worker for JS, JSX, TS, TSX (decision 3). First: does it bundle under Turbopack, and how small is a Node library with `console`, timers and `fetch` | Unit: offset mapping in lists and quotes, stale answers dropped. Playwright: `xs.` offers `map`; no worker on the phone project; worker gone after idle. Memory and download measured again in a production build |
| [ ] | 7. Review: is Python completion after a dot missed? Is there an official ty package? | Use it for some weeks first |

Docs to update as steps ship: `reference/editor.md`, `reference/testing.md`, the
guides `visuals.md` and `css-snippets.md` (one line each on Ctrl+Space), and
`CSS_CONTRACT.md` (the class list is now tested).

## Not verified

- HLS was not run, so its cost for one small file is unknown. clangd in the
  browser was not run either.
- Server figures are from Windows without a sandbox. gVisor and the N150 will be
  slower, by an unknown amount.
- TypeScript under Turbopack, and any of this on a real phone, in Firefox, in
  Safari or in the desktop app.
- Whether a raw `<div style="…">` in prose has the same wrong-tags bug: likely,
  untested. Step 1 should cover it; its properties are the short list in
  `lib/html-style.ts`.
- Memory is the growth of the browser tab's process, so a few MB either way.
