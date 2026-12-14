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
| ` ```svg ` | The drawing, always |
| ` ```html render ` | The page drawn, in place |
| ` ```html ` | The code, as a sample |
| ` ```xml ` | Use this to show SVG code instead of drawing it |

For a table, a list, a callout or math, use Markdown: it stays easy to edit and
to search.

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
| `--font-sans`, `--font-heading`, `--font-mono` | Vault's fonts |
| `--radius` | Corner size |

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

Nothing in a drawing can run, and nothing is loaded from anywhere else. That is
why it is safe to show in a document somebody shared with you.

- **No scripts**, and no `onclick` and the like. An HTML block that has them
  shows its code instead. CSS works, with hover styles, transitions and
  animations, and so does `<details>`.
- **No outside files**: pictures, fonts and stylesheets from a web address
  don't load. Put CSS in a `<style>` inside the block. For a photo, upload it
  and embed it outside the block.
- **Links** to web addresses work, and open in a new tab.
- A block can be up to 256 KB.

Add a `<title>` as the first thing in an `<svg>` that says what it shows. Screen
readers announce it.

## Editing one

In **Live** mode a drawing is selected with a click, like an image. Double-click
it, or choose **Edit source**, to open its code; the drawing stays below and
follows your typing. A drawing inside a list item or a quote shows its code in
Live mode, and draws in **Read** mode.
