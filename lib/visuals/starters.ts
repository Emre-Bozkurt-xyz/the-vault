/**
 * What the Insert menu, `/svg` and `/html` put in a document: a small drawing
 * that already follows the theme (`content/docs/customization/visuals.md`), to
 * edit rather than start from nothing. `select` is the text left selected, so
 * the first keystroke renames it.
 */
export type VisualStarter = { fence: string; select: string };

const SVG = `\`\`\`svg
<svg viewBox="0 0 600 270">
  <title>Title</title>
  <line x1="40" x2="560" y1="230" y2="230" stroke="var(--border)"/>
  <g fill="var(--chart-1)">
    <rect x="100" y="130" width="80" height="100" rx="4"/>
    <rect x="260" y="60" width="80" height="170" rx="4"/>
    <rect x="420" y="160" width="80" height="70" rx="4"/>
  </g>
</svg>
\`\`\``;

const HTML = `\`\`\`html render
<style>
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px }
  .card { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: var(--card) }
  .card b { display: block; font: 400 2rem var(--font-heading) }
  .card span { color: var(--muted-foreground) }
</style>
<div class="row">
  <div class="card"><b>12</b><span>Title</span></div>
  <div class="card"><b>3</b><span>Another</span></div>
</div>
\`\`\``;

export const visualStarters = {
  svg: { fence: SVG, select: "Title" },
  html: { fence: HTML, select: "Title" },
} as const satisfies Record<string, VisualStarter>;

/** The starter's body alone, for a fence that already exists (the language menu). */
export function visualStarterBody(starter: VisualStarter): string {
  return starter.fence.split("\n").slice(1, -1).join("\n");
}
