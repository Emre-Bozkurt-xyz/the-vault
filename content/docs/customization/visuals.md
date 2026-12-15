---
title: Drawings, charts and HTML
slug: visuals
category: Customization
order: 15
public: true
---

# Drawings, charts and HTML

A code block can draw a picture instead of showing its code. Use it for charts,
diagrams and small layouts that Markdown has no syntax for. Everyone who can
read the document sees the drawing, on public pages and share links too.

## Which block to use

| You write | You get |
| --- | --- |
| ` ```mermaid ` | A diagram from a few lines of text: flowcharts, sequences, timelines and more |
| ` ```svg ` | The drawing, always |
| ` ```html render ` | The page drawn, in place, interactive if it has a script |
| ` ```html ` | The code, as a sample |
| ` ```xml ` | Use this to show SVG code instead of drawing it |

For a table, a list, a callout or math, use Markdown: it stays easy to edit and
to search.

To start one, choose **Insert → SVG drawing** or **HTML block**, or type `/svg`
or `/html`: you get a small example that already follows the theme, with its
title selected so you can type over it.

## A diagram

[Mermaid](https://mermaid.js.org/intro/) turns text into a diagram, which makes
it the easiest to write and to change later:

````md
```mermaid
flowchart LR
  A[Idea] --> B{Worth it?}
  B -->|yes| C[Build it]
  B -->|no| D[Let it go]
```
````

```mermaid
flowchart LR
  A[Idea] --> B{Worth it?}
  B -->|yes| C[Build it]
  B -->|no| D[Let it go]
```

Flowcharts (`flowchart`), sequences (`sequenceDiagram`), states
(`stateDiagram-v2`), classes, entity relationships (`erDiagram`), Gantt charts,
timelines, mind maps, pies and Git graphs all work, in the reader's theme, so
there is no need to set colours. Put a label in quotes when it has brackets or
other punctuation: `A["Save (draft)"]`. A diagram that can't be read shows its
code and says which line is wrong.

Turn on **Mermaid diagrams** in Settings → Extensions to get **Diagram** in the
Insert and `/` menus. Diagrams draw for everyone whether it is on or not.

## A chart

````md
```svg
<svg viewBox="0 0 600 270">
  <title>Pages read per day</title>
  <line x1="40" x2="560" y1="230" y2="230" stroke="var(--border)"/>
  <rect x="80" y="130" width="64" height="100" rx="4" fill="var(--chart-1)"/>
  <text x="112" y="121" text-anchor="middle" font-size="16">25</text>
</svg>
```
````

With a few more bars:

```svg
<svg viewBox="0 0 600 270">
  <title>Pages read per day: Monday 25, Tuesday 42, Wednesday 18, Thursday 47</title>
  <style>.day { fill: var(--muted-foreground); font-size: 15px } .value { font-size: 16px }</style>
  <line x1="40" x2="560" y1="230" y2="230" stroke="var(--border)"/>
  <g fill="var(--chart-1)">
    <rect x="80" y="130" width="64" height="100" rx="4"/>
    <rect x="205" y="62" width="64" height="168" rx="4"/>
    <rect x="330" y="158" width="64" height="72" rx="4"/>
    <rect x="455" y="42" width="64" height="188" rx="4"/>
  </g>
  <g class="value" text-anchor="middle">
    <text x="112" y="121">25</text><text x="237" y="53">42</text>
    <text x="362" y="149">18</text><text x="487" y="33">47</text>
  </g>
  <g class="day" text-anchor="middle">
    <text x="112" y="254">Mon</text><text x="237" y="254">Tue</text>
    <text x="362" y="254">Wed</text><text x="487" y="254">Thu</text>
  </g>
</svg>
```

## A small layout

````md
```html render
<style>
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px }
  .card { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: var(--card) }
  .card b { display: block; font: 400 2rem var(--font-heading) }
  .card span { color: var(--muted-foreground) }
</style>
<div class="row">
  <div class="card"><b>132</b><span>pages this week</span></div>
  <div class="card"><b>4</b><span>days in a row</span></div>
  <div class="card"><b>2</b><span>books open</span></div>
</div>
```
````

draws:

```html render
<style>
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px }
  .card { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: var(--card) }
  .card b { display: block; font: 400 2rem var(--font-heading) }
  .card span { color: var(--muted-foreground) }
</style>
<div class="row">
  <div class="card"><b>132</b><span>pages this week</span></div>
  <div class="card"><b>4</b><span>days in a row</span></div>
  <div class="card"><b>2</b><span>books open</span></div>
</div>
```

## Something interactive

An `html render` block can have a script: a calculator, a chart with a slider, a
small simulation.

````md
```html render
<label>Yearly growth <input id="rate" type="range" min="1" max="15" value="7"></label>
<p id="out"></p>
<script>
  const show = () => {
    out.textContent = `At ${rate.value}%, 1,000 becomes ${Math.round(1000 * (1 + rate.value / 100) ** 10)} in ten years.`;
  };
  rate.oninput = show;
  show();
</script>
```
````

In your own documents it runs by itself. In anybody else's, and on public pages,
it waits for the reader to press **Run**. The script is on its own either way:
it can't see the page around it, your account or the internet, and it keeps
nothing between visits. Write it without libraries, because none can be loaded.

## Colours and fonts

Every reader has their own theme, light or dark. Use these variables instead of
fixed colours, and the drawing follows it.

| Variable | For |
| --- | --- |
| `--foreground`, `--muted-foreground` | Text, and quieter text |
| `--background`, `--card`, `--muted` | Page, panels, soft fills |
| `--border` | Lines, axes, outlines |
| `--chart-1` to `--chart-8` | Data series |
| `--primary`, `--accent`, `--destructive` | Emphasis, highlight, warning |
| `--card-foreground`, `--accent-foreground`, `--primary-foreground` | Text on those |
| `--font-sans`, `--font-heading`, `--font-mono` | Vault's fonts |
| `--radius` | Corner size |

The editor offers them as you type: after `var(`, or inside `fill=""` and
`stroke=""`, with the colour each one has in your theme. **Tab** picks one, and
**Ctrl+Space** opens the list anywhere.

Text takes the document's font and colour by itself. The background is the page
itself, so leave it empty.

Take chart colours in order, starting at `--chart-1`: neighbours are chosen to
stay apart for colour-blind readers. One series needs one colour. Name each
series in words too, next to its line or bar or in a legend, and keep text in
`--foreground` or `--muted-foreground`, not in a series colour.

## Size

A drawing is as wide as the text column and as tall as its content.

- Give every `<svg>` a `viewBox`. Without a `width` it fills the column; with
  one it never grows past it, and shrinks on a phone.
- A phone is about 360 pixels wide, so a 600-wide drawing shows there at a
  little over half size. Make its text 15 or larger, or use HTML, whose text
  doesn't shrink.
- In HTML, let columns wrap (`repeat(auto-fit, minmax(130px, 1fr))`) instead of
  fixing widths. Content that is too wide scrolls sideways.
- Avoid heights in `vh`: the block takes its height from its content.

## What is left out

Nothing is loaded from anywhere else, and a script runs shut off from Vault.
That is why a drawing is safe to show in a document somebody shared with you.

- **No outside files**: libraries, pictures, fonts and stylesheets from a web
  address don't load. Put CSS in a `<style>` inside the block. For a photo,
  upload it and embed it outside the block.
- **No scripts in `svg` blocks.** CSS works everywhere, with hover styles,
  transitions and animations, and so does `<details>`.
- **In a block with a script**, links, pop-ups, `alert` and saved data
  (`localStorage`) don't work, and a form sends nothing: handle its `submit`
  yourself.
- **Links** in other drawings work, and open in a new tab.
- A block can be up to 256 KB.

Add a `<title>` as the first thing in an `<svg>` that says what it shows. Screen
readers announce it.

## Editing one

In **Live** mode a drawing is selected with a click, like an image. A wide diagram
is shrunk to fit there; in **Read** mode it scrolls sideways instead of getting
too small to read. Double-click
it, or choose **Edit source**, to open its code; the drawing stays below and
follows your typing. A block with a script keeps its own clicks, so use the
button in its corner to open the code. Drawings inside list items, quotes and
callouts draw too.
