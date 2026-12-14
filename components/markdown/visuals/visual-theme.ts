import { chartColors, fontVariables, sharedColorNames } from "@/lib/visuals/variables";

/**
 * What a visual gets from the page around it: the colours, fonts and text
 * style where it stands, as a stylesheet for its frame.
 */

const sharedVariables = [...sharedColorNames.map((name) => `--${name}`), "--radius"];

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
