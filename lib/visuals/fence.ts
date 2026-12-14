import { codeLanguageHint } from "@/lib/code/languages";

/**
 * Fenced code Vault draws instead of showing (docs/36_RENDERED_VISUALS_PLAN.md):
 * ```` ```svg ```` always, HTML only when its author asks with
 * ```` ```html render ````, because a plain HTML fence is usually a code sample.
 */
export type VisualKind = "svg" | "html";

/** Longer sources are shown as code: they would stall the page that draws them. */
export const MAX_VISUAL_SOURCE_LENGTH = 256 * 1024;

/** What a fence's info string (the text after its opening ```` ``` ````) asks to draw. */
export function visualFenceKind(info: string): VisualKind | null {
  const language = codeLanguageHint(info);
  if (language === "svg") return "svg";
  if (language !== "html" && language !== "htm") return null;
  return info.trim().split(/\s+/).slice(1).some((word) => word.toLowerCase() === "render") ? "html" : null;
}

/** How wide and tall an SVG wants to be, read from its opening tag. */
export type VisualSize = {
  /** Width divided by height. */
  ratio: number;
  /** Its own width in CSS pixels; null when it fills the column. */
  width: number | null;
};

/**
 * The size an SVG will take, so the page can keep room for it before it is
 * drawn. An estimate: a wrong one only means the block settles when it draws.
 */
export function svgSize(source: string): VisualSize | null {
  const tag = /<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(source)?.[0];
  if (!tag) return null;
  const attribute = (name: string) =>
    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((value) => value !== undefined) ?? "";
  const pixels = (value: string) => (/^\s*\d*\.?\d+(px)?\s*$/i.test(value) ? Number.parseFloat(value) : Number.NaN);

  const width = pixels(attribute("width"));
  const height = pixels(attribute("height"));
  const box = attribute("viewBox").trim().split(/[\s,]+/).map(Number);
  const ratio =
    box.length === 4 && box[2] > 0 && box[3] > 0 ? box[2] / box[3] : width > 0 && height > 0 ? width / height : Number.NaN;

  return Number.isFinite(ratio) && ratio > 0 ? { ratio, width: width > 0 ? width : null } : null;
}
