/**
 * Finding and rewriting this extension's containers inside a whole document,
 * for actions that hold only Markdown (another kitchen, a recipe). Fenced
 * code is skipped, so a `:::pantry` shown as an example in a code block is
 * never mistaken for a real one.
 */

export type FoundBlock = {
  /** Which occurrence of this name, in document order. */
  index: number;
  attributes: Record<string, string>;
  /** 0-based line of the opening `:::name`. */
  open: number;
  /** 0-based line of the closing `:::`. */
  close: number;
  body: string;
};

const OPEN = /^:::\s*([a-z][\w-]*)\s*(?:\{([^}\n]*)\})?\s*$/i;
const CLOSE = /^:::\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** `name="Dans' kitchen" serves=6 #id .class` → `{ name, serves }`. */
export function parseAttributes(source: string | undefined): Record<string, string> {
  const attributes: Record<string, string> = {};
  if (!source) return attributes;
  const pattern = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g;
  for (const match of source.matchAll(pattern)) {
    attributes[match[1]] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attributes;
}

export function findBlocks(markdown: string, name: string): FoundBlock[] {
  const lines = markdown.split("\n");
  const blocks: FoundBlock[] = [];
  let fence: string | null = null;
  const wanted = name.toLowerCase();

  for (let line = 0; line < lines.length; line += 1) {
    const text = lines[line];
    const fenceMatch = FENCE.exec(text);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;

    const open = OPEN.exec(text.trim());
    if (!open || open[1].toLowerCase() !== wanted) continue;
    const close = lines.findIndex((candidate, at) => at > line && CLOSE.test(candidate.trim()));
    if (close === -1) break;
    blocks.push({
      index: blocks.length,
      attributes: parseAttributes(open[2]),
      open: line,
      close,
      body: lines.slice(line + 1, close).join("\n"),
    });
    line = close;
  }

  return blocks;
}

/** `markdown` with block `index` of `name` rewritten by `update`; unchanged when absent. */
export function updateBlockBody(
  markdown: string,
  name: string,
  index: number,
  update: (body: string) => string,
): string {
  const block = findBlocks(markdown, name)[index];
  if (!block) return markdown;
  const next = update(block.body);
  if (next === block.body) return markdown;
  const lines = markdown.split("\n");
  const bodyLines = next === "" ? [] : next.split("\n");
  lines.splice(block.open + 1, block.close - block.open - 1, ...bodyLines);
  return lines.join("\n");
}

/** Attributes as an opening line writes them: `serves=6 time="45 min"`. */
export function formatAttributes(attributes: Record<string, string>): string {
  return Object.entries(attributes)
    .filter(([, value]) => value !== "")
    .map(([key, value]) => (/^[\w.:/-]+$/.test(value) ? `${key}=${value}` : `${key}="${value.replace(/"/g, "'")}"`))
    .join(" ");
}

/** `markdown` with block `index` of `name` given new attributes; unchanged when absent. */
export function updateBlockAttributes(
  markdown: string,
  name: string,
  index: number,
  update: (attributes: Record<string, string>) => Record<string, string>,
): string {
  const block = findBlocks(markdown, name)[index];
  if (!block) return markdown;
  const lines = markdown.split("\n");
  const indent = /^\s*/.exec(lines[block.open])?.[0] ?? "";
  const opening = /^\s*:::\s*([a-z][\w-]*)/i.exec(lines[block.open])?.[1] ?? name;
  const attributes = formatAttributes(update({ ...block.attributes }));
  lines[block.open] = `${indent}:::${opening}${attributes ? `{${attributes}}` : ""}`;
  return lines.join("\n");
}
