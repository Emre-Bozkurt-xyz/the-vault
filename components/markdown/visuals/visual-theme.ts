/**
 * What a visual gets from the page around it: the colours, fonts and text
 * style where it stands, as a stylesheet for its frame.
 */

/** App colours a visual can use, by the same names (`--background`, …). */
export const sharedColorNames = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "primary",
  "primary-foreground",
  "border",
  "destructive",
] as const;

export type SharedColorName = (typeof sharedColorNames)[number];

const sharedVariables = [...sharedColorNames.map((name) => `--${name}`), "--radius"];

const fontVariables = {
  "--font-sans": "--font-ui",
  "--font-heading": "--font-display",
  "--font-mono": "--font-mono-src",
} as const;

/**
 * `--chart-1` to `--chart-8`: series colours, to be used in this order. The
 * app's own `--chart-*` are greys. Neighbours stay apart for colour-blind
 * readers, checked against every theme's background (the dataviz validator,
 * 2026-12-14); in the light set 2 to 5 are under 3:1, so label those directly.
 */
export const chartColors = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
} as const;

/** The frame stylesheet for a visual standing in `container`. */
export function visualTheme(container: Element): string {
  const root = getComputedStyle(document.documentElement);
  const text = getComputedStyle(container);
  const scheme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  const variables = [
    ...sharedVariables.map((name) => [name, root.getPropertyValue(name).trim()]),
    ...Object.entries(fontVariables).map(([name, source]) => [name, root.getPropertyValue(source).trim()]),
    ...chartColors[scheme].map((color, index) => [`--chart-${index + 1}`, color]),
  ].filter(([, value]) => value);

  // `color-scheme` must match the page's, or the browser paints the frame opaque.
  // Author styles come after this and win; `:where()` keeps the few element
  // rules weaker than any class.
  return `${fontFaces([text.fontFamily, ...variables.filter(([name]) => name.startsWith("--font")).map(([, value]) => value)])}
:root{color-scheme:${text.colorScheme};${variables.map(([name, value]) => `${name}:${value}`).join(";")}}
html{background:transparent;overflow-x:auto;overflow-y:hidden}
body{margin:0;display:flow-root;color:${text.color};font-family:${text.fontFamily};font-size:${text.fontSize};line-height:1.5;overflow-wrap:break-word}
:where(*,::before,::after){box-sizing:border-box}
:where(svg,img){max-width:100%}
:where(svg[viewBox],img){height:auto}
:where(svg:not([fill])){fill:currentColor}
:where(body>svg:only-child){display:block;margin-inline:auto}
:where(a){color:inherit}`;
}

let cachedFaces: { sheets: number; rules: { family: string; css: string }[] } | null = null;

/** The page's `@font-face` rules for these font stacks, with absolute URLs. */
function fontFaces(stacks: string[]) {
  if (cachedFaces?.sheets !== document.styleSheets.length) {
    const rules: { family: string; css: string }[] = [];
    for (const sheet of document.styleSheets) {
      let list: CSSRuleList;
      try {
        list = sheet.cssRules;
      } catch {
        continue; // Another origin's sheet (a browser extension's).
      }
      for (const rule of list) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        const css = rule.cssText.replace(/url\((["']?)(.*?)\1\)/g, (match, _quote, url: string) => {
          try {
            // A URL of its own: an isolated frame needs the response's CORS
            // header, and caches hold copies of the plain one without it.
            const absolute = new URL(url, sheet.href ?? document.baseURI);
            if (absolute.protocol !== "data:") absolute.searchParams.set("frame", "1");
            return `url("${absolute.href}")`;
          } catch {
            return match;
          }
        });
        rules.push({ family: unquote(rule.style.getPropertyValue("font-family")), css });
      }
    }
    cachedFaces = { sheets: document.styleSheets.length, rules };
  }

  const wanted = new Set(stacks.flatMap((stack) => stack.split(",").map(unquote)));
  return cachedFaces.rules.filter((rule) => wanted.has(rule.family)).map((rule) => rule.css).join("\n");
}

function unquote(family: string) {
  return family.trim().replace(/^["']|["']$/g, "");
}

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

/** Calls back when the page's theme changes. One observer serves every visual. */
export function onThemeChange(listener: () => void) {
  listeners.add(listener);
  if (!observer) {
    observer = new MutationObserver(() => listeners.forEach((notify) => notify()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}
