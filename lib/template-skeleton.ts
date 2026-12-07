/**
 * A template card's thumbnail is a skeleton of the template's structure, not a
 * render (docs/31_FOLDER_TEMPLATES_PLAN.md §3 "Thumbnails"). This is the pure
 * half: Markdown in, a small shape description out. The output never contains
 * any of the document's text, only kinds and coarse widths, so it is safe to
 * send to a client that may not be allowed to read the document's words.
 */

export type SkeletonWidth = 1 | 2 | 3 | 4;

export type SkeletonRow =
  | { type: "heading"; level: 1 | 2 | 3; width: SkeletonWidth }
  | { type: "checkbox" | "bullet" | "quote" | "text"; width: SkeletonWidth };

export type TemplateSkeleton =
  | { kind: "blank" }
  | { kind: "columns"; count: 2 | 3 | 4 }
  | { kind: "rows"; rows: SkeletonRow[] };

/** Rows a skeleton keeps; a thumbnail has room for about this many. */
export const MAX_SKELETON_ROWS = 5;

/** How much of a template's Markdown is ever worth reading for a skeleton. */
export const SKELETON_SOURCE_CHARS = 8000;

/** The body's lines, with a leading `---` frontmatter block split off. */
function splitFrontmatter(markdown: string): { frontmatter: string[]; body: string[] } {
  const lines = markdown.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---");
    if (end > 0) return { frontmatter: lines.slice(1, end), body: lines.slice(end + 1) };
  }
  return { frontmatter: [], body: lines };
}

const fencePattern = /^\s*(```|~~~)/;
const headingPattern = /^\s*(#{1,6})(?:\s+(.*)|$)/;
const checkboxPattern = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\](?:\s+(.*)|$)/;
const bulletPattern = /^\s*(?:[-*+]|\d+[.)])(?:\s+(.*)|$)/;
const quotePattern = /^\s*>\s?(.*)$/;

function widthOf(text: string): SkeletonWidth {
  const length = text.trim().length;
  if (length <= 12) return 1;
  if (length <= 30) return 2;
  if (length <= 60) return 3;
  return 4;
}

function classify(line: string, inFence: boolean): SkeletonRow {
  if (inFence) return { type: "text", width: widthOf(line) };

  const heading = headingPattern.exec(line);
  if (heading) {
    return { type: "heading", level: Math.min(heading[1].length, 3) as 1 | 2 | 3, width: widthOf(heading[2] ?? "") };
  }
  const checkbox = checkboxPattern.exec(line);
  if (checkbox) return { type: "checkbox", width: widthOf(checkbox[1] ?? "") };
  const bullet = bulletPattern.exec(line);
  if (bullet) return { type: "bullet", width: widthOf(bullet[1] ?? "") };
  const quote = quotePattern.exec(line);
  if (quote) return { type: "quote", width: widthOf(quote[1] ?? "") };
  return { type: "text", width: widthOf(line) };
}

function isBoard(frontmatter: string[]): boolean {
  return frontmatter.some((line) => /^view\s*:\s*["']?board["']?\s*(#.*)?$/i.test(line.trim()));
}

/** The skeleton of `markdown`: a board's columns, else its first few rows. */
export function templateSkeleton(markdown: string): TemplateSkeleton {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const rows: SkeletonRow[] = [];
  let level2Headings = 0;
  let inFence = false;

  for (const line of body) {
    if (fencePattern.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (line.trim() === "") continue;
    const row = classify(line, inFence);
    if (row.type === "heading" && row.level === 2) level2Headings += 1;
    if (rows.length < MAX_SKELETON_ROWS) rows.push(row);
  }

  if (isBoard(frontmatter)) {
    const count = level2Headings === 0 ? 3 : Math.min(4, Math.max(2, level2Headings));
    return { kind: "columns", count: count as 2 | 3 | 4 };
  }
  return rows.length === 0 ? { kind: "blank" } : { kind: "rows", rows };
}
